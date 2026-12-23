"""Reduce surveyed coastal grids to water depths and write them as a PMTiles pyramid.

Shared by the coastal depth builders. Each source tile is averaged onto world
pixels at the archive's finest zoom and cached as a part; the parts are then
joined, rounded and written as Terrarium tiles with a build receipt. Depths are
in decimetres to 100 m deep and whole metres below.
"""
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import math
import platform
import time

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling, transform_bounds

import tile_writer
from ocean_tiles import TILE, WORLD, blocks, pyramid, round_depths
from pinned import download, file_sha256
from terrain_release import canonical, validate_candidate, validate_receipt

PER_METRE = 10
# Decimetres matter in a bay; in deep water they are survey noise that would multiply the archive's size.
WHOLE_METRES_BELOW = -100


def tiles_digest(tiles):
    """One hash standing for every tile file a build reads."""
    return hashlib.sha256(canonical(tiles)).hexdigest()


def fetch_file(url, sha256, path):
    if not path.exists():
        download(url, path, retries=3)
    if file_sha256(path) != sha256:
        path.unlink()
        raise ValueError(f'{path.name} does not match its pin; NOAA may have replaced it')
    return path


def pixel_size(zoom):
    return 2 * WORLD / (TILE * 2 ** zoom)


def reduce_cells(values, transform, crs, bounds, zoom):
    """Mean of the finite cells per world pixel at `zoom`, with the row and column of its first pixel."""
    pixel = pixel_size(zoom)
    left, bottom, right, top = transform_bounds(crs, 'EPSG:3857', *bounds)
    c0, c1 = math.floor((left + WORLD) / pixel) - 1, math.ceil((right + WORLD) / pixel) + 1
    r0, r1 = math.floor((WORLD - top) / pixel) - 1, math.ceil((WORLD - bottom) / pixel) + 1
    part = np.full((r1 - r0, c1 - c0), np.nan, dtype=np.float32)
    reproject(values, part, src_transform=transform, src_crs=crs, src_nodata=np.nan,
              dst_transform=from_origin(c0 * pixel - WORLD, WORLD - r0 * pixel, pixel, pixel), dst_crs='EPSG:3857',
              dst_nodata=np.nan, resampling=Resampling.average, num_threads=1)
    return part, r0, c0


def save_part(output, part, row, column):
    partial = output.with_suffix('.part')
    with partial.open('wb') as out:
        np.savez_compressed(out, values=part, origin=np.array([row, column]))
    partial.replace(output)


def load_part(output):
    """A saved part as (path, row, column, height, width)."""
    with np.load(output) as part:
        return str(output), *(int(value) for value in part['origin']), *part['values'].shape


def reduce_all(reduce, try_reduce, tiles, cache, zoom, workers):
    """Reduced parts in the pinned order. Failed tiles are reported together, after the rest are saved."""
    tasks = [(tile, cache, zoom) for tile in tiles]
    if workers <= 1:
        return [reduce(task) for task in tasks]
    parts, failures, started = [None] * len(tasks), [], time.monotonic()
    with ProcessPoolExecutor(workers) as pool:
        # By name, not in pinned order, which would load all the largest grids at once.
        order = sorted(range(len(tasks)), key=lambda index: tiles[index]['tile'])
        futures = {pool.submit(try_reduce, tasks[index]): index for index in order}
        for done, future in enumerate(as_completed(futures), 1):
            parts[futures[future]], failure = future.result()
            if failure:
                failures.append(failure)
            if done % 250 == 0:
                print(f'{done}/{len(tasks)} tiles reduced, {len(failures)} failed, {time.monotonic() - started:.0f} s', flush=True)
    if failures:
        raise ValueError(f'{len(failures)} tiles failed; run again to retry them, or --pin again if NOAA replaced them:\n' + '\n'.join(failures[:20]))
    return parts


def touching(parts, z, x, y, max_zoom):
    size = TILE * 2 ** (max_zoom - z)
    return [part for part in parts if part[1] < (y + 1) * size and part[1] + part[3] > y * size
            and part[2] < (x + 1) * size and part[2] + part[4] > x * size]


def read_block(parts, z, x, y, max_zoom):
    """Mean water depth per pixel for one block at max_zoom resolution, before rounding."""
    size = TILE * 2 ** (max_zoom - z)
    out = np.full((size, size), np.nan, dtype=np.float32)
    for path, row, column, height, width in parts:
        row, column = row - y * size, column - x * size
        r0, r1, c0, c1 = max(0, row), min(size, row + height), max(0, column), min(size, column + width)
        with np.load(path) as stored:
            part = stored['values'][r0 - row:r1 - row, c0 - column:c1 - column]
        view = out[r0:r1, c0:c1]
        fill = np.isnan(view) & np.isfinite(part)
        view[fill] = part[fill]
    return out


def build_block(task):
    parts, z, x, y, max_zoom = task
    # Rounding can lift a film of water to exactly 0, which is no longer below datum.
    values = round_depths(read_block(parts, z, x, y, max_zoom), PER_METRE, WHOLE_METRES_BELOW).astype(np.float32)
    values[values >= 0] = np.nan
    valid = int(np.isfinite(values).sum())
    tiles = pyramid(values, z, x, y, z, PER_METRE, WHOLE_METRES_BELOW)[0] if valid else []
    return tiles, valid


def build_archive(source, pin, tiles, reduce, out_dir, *, normalization, workers=6):
    """Write the archive and its receipt from the parts `reduce(tiles)` returns, in order of preference."""
    validate_candidate(source, pin)
    if tiles_digest(tiles) != pin['samplesSha256']:
        raise ValueError('The tile list does not match its pin')
    started = time.monotonic()
    parts = reduce(tiles)
    reduced = time.monotonic()
    out_dir.mkdir(parents=True, exist_ok=True)
    output = out_dir / f"{source['id']}.pmtiles"
    writer = tile_writer.TileWriter(output, source)
    writer.db.executemany('INSERT INTO metadata VALUES (?,?)', [
        ('topostack_vertical_datum', source['verticalDatum']),
        ('topostack_source_item', pin['item']),
        ('topostack_source_etag', pin['etag']),
    ])
    zoom = source['minZoom']
    blocks_covered = [(touching(parts, zoom, x, y, source['maxZoom']), zoom, x, y, source['maxZoom']) for x, y in blocks(source['bounds'], zoom)]
    tasks = [task for task in blocks_covered if task[0]]
    valid_samples, total_samples = 0, len(blocks_covered) * (TILE * 2 ** (source['maxZoom'] - zoom)) ** 2
    pool = ProcessPoolExecutor(min(workers, len(tasks))) if workers > 1 else None
    try:
        for encoded, valid in (pool.map if pool else map)(build_block, tasks):
            writer.db.executemany('INSERT INTO tiles VALUES(?,?,?,?)', [(z, x, 2**z - 1 - y, data) for z, x, y, data in encoded])
            valid_samples += valid
    finally:
        if pool:
            pool.shutdown()
    writer.db.commit()
    writer.grids.append({'name': pin['item'], 'bounds': source['bounds'],
                         'tilesWritten': writer.db.execute('SELECT count(*) FROM tiles').fetchone()[0]})

    def complete_receipt(receipt):
        receipt.update(schemaVersion=1, encoding=source['encoding'], verticalDatum=source['verticalDatum'], verticalUnits='metre',
                       coverage={'validSamples': valid_samples, 'totalSamples': total_samples, 'zoom': source['maxZoom']},
                       normalization={'horizontalCrs': 'EPSG:3857',
                                      'resampling': f"mean of water cells at z{source['maxZoom']}; 2x2 mean of valid samples below it",
                                      'rounding': '0.1 m to 100 m depth, 1 m below', **normalization},
                       tools={'python': platform.python_version(), 'rasterio': rasterio.__version__,
                              'gdal': rasterio.__gdal_version__, 'numpy': np.__version__})
        validate_receipt(source, pin, receipt)

    writer.finish([pin], complete_receipt)
    print(f'{len(parts)} tiles read; fetch and reduce {reduced - started:.0f} s, build {time.monotonic() - reduced:.0f} s', flush=True)
    return output
