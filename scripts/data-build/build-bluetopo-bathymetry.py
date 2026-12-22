#!/usr/bin/env python3
"""Build a coastal depth archive from NOAA BlueTopo tiles (docs/ocean-bathymetry.md).

BlueTopo is NOAA's compilation of surveyed bathymetry for US coasts, on 2-16 m
grids above NAVD88 (mean sea level in Puerto Rico and the Virgin Islands). This
builder averages the water cells of every sea tile onto a z8-12 PMTiles pyramid
of depths below datum, in decimetres to 100 m deep and whole metres below. Land,
dry cells, NOAA's interpolated fill, and cells from a source without an open
licence are transparent, so the GEBCO grid or the base terrain keeps them.

The full set is over 100 GB, so tiles are streamed: each is downloaded, checked
against its SHA-256, reduced to its z12 water cells in the cache, and deleted.
An interrupted run continues with the tiles it has not reduced yet.

NOAA replaces tiles and the tile scheme in place. `--pin` lists today's tiles in
the cache and records the list's digest in scripts/data/bluetopo-sources.json.
Keep the cache: its reduced tiles are the only way to rebuild an archive once
NOAA has redelivered a tile.

  uv run --no-project --python 3.13 --with-requirements scripts/data-build/requirements.txt \\
    python scripts/data-build/build-bluetopo-bathymetry.py \\
      --cache .topostack/bluetopo/cache --out-dir .topostack/bluetopo/build-1 [--pin] [--register]
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import json
import math
from pathlib import Path
import platform
import re
import time
import urllib.request

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling, transform_bounds

import nbs_inventory as nbs
import tile_writer
from ocean_tiles import TILE, VALUE_RANGE, WORLD, blocks, pyramid, round_depths
from pinned import download, file_sha256
from terrain_release import atomic_write, canonical, register, validate_candidate, validate_receipt

ROOT = Path(__file__).parent.parent
SOURCES = ROOT / 'data/bluetopo-sources.json'
PER_METRE = 10
# Decimetres matter in a bay; in deep water they are survey noise that would multiply the archive's size.
WHOLE_METRES_BELOW = -100
# NOAA's interpolated fill ("generalization") runs a rim of false water along the shore, so only measured cells count.
USABLE_KINDS = ('survey', 'chart')
# Bump when the reduction below changes, so parts made by older code are not reused.
REDUCTION = 1
PIN_TILE_FIELDS = ('tile', 'url', 'sha256', 'ratUrl', 'ratSha256', 'resolution', 'delivered', 'bounds')


def metres(resolution):
    return float(re.fullmatch(r'(\d+(?:\.\d+)?)\s*m', resolution)[1])


def overlaps(a, b):
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def tiles_digest(tiles):
    """One hash standing for every tile file a build reads."""
    return hashlib.sha256(canonical(tiles)).hexdigest()


def select_tiles(tiles, bounds, exclude=()):
    """Tiles touching the region and no excluded box, finest first: earlier tiles win where grids overlap."""
    chosen = [{key: tile[key] for key in PIN_TILE_FIELDS} for tile in tiles
              if overlaps(tile['bounds'], bounds) and not any(overlaps(tile['bounds'], box) for box in exclude)]
    return sorted(chosen, key=lambda tile: (metres(tile['resolution']), tile['tile']))


def current_files(tiles, keys):
    """Point tiles whose listed file is gone at the newest delivery; its digest is then unknown (None)."""
    present, by_tile, out = set(keys), {}, []
    for key in keys:
        if key.endswith('.tiff') and key + '.aux.xml' in present:
            by_tile.setdefault(key.split('/')[1], []).append(key)
    for tile in tiles:
        listed = [tile[field].removeprefix(nbs.BUCKET + '/') for field in ('url', 'ratUrl')]
        if not present.issuperset(listed):
            if tile['tile'] not in by_tile:
                continue
            url = f"{nbs.BUCKET}/{max(by_tile[tile['tile']])}"
            tile = {**tile, 'url': url, 'sha256': None, 'ratUrl': url + '.aux.xml', 'ratSha256': None}
        out.append(tile)
    return out


def make_pin(source, exclude, cache):
    """Pin the current tile scheme and the tiles it lists for the source's bounds."""
    scheme, path = nbs.fetch_scheme(cache, 'bluetopo')
    url = f"{nbs.BUCKET}/{scheme['key']}"
    with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=60) as response:
        etag = response.headers['ETag']
    listed = select_tiles(nbs.read_scheme(path), source['bounds'], exclude)
    tiles = current_files(listed, [key for key, _ in nbs.list_keys('BlueTopo/')])
    replaced = [tile for tile in tiles if tile['sha256'] is None]
    for tile in replaced:
        for link, digest in (('url', 'sha256'), ('ratUrl', 'ratSha256')):
            path_part = cache / f"unlisted-{tile['tile']}"
            download(tile[link], path_part, retries=3)
            tile[digest] = file_sha256(path_part)
            path_part.unlink()
    print(f'{len(tiles)} tiles pinned; {len(replaced)} newer than the scheme, {len(listed) - len(tiles)} withdrawn', flush=True)
    pin = {'url': url, 'item': source['url'], 'etag': etag, 'bytes': path.stat().st_size,
           'sourceResolutionM': source['nativeResolutionM'], 'verticalDatum': source['verticalDatum'],
           'snapshotSha256': scheme['sha256'], 'samplesSha256': tiles_digest(tiles)}
    atomic_write(tile_list(cache, pin), canonical(tiles))
    return pin


def tile_list(cache, pin):
    return cache / f"tiles-{pin['samplesSha256'][:12]}.json"


def fetch_file(url, sha256, path):
    if not path.exists():
        download(url, path, retries=3)
    if file_sha256(path) != sha256:
        path.unlink()
        raise ValueError(f'{path.name} does not match its pin; NOAA may have replaced it')
    return path


def water_cells(elevation, contributor, usable, nodata=None):
    """Elevations below datum from usable sources; everything else is NaN."""
    keep = np.isfinite(elevation) & (elevation < 0) & (elevation >= VALUE_RANGE[0]) & np.isin(contributor, usable)
    if nodata is not None and np.isfinite(nodata):
        keep &= elevation != nodata
    return np.where(keep, elevation, np.nan).astype(np.float32)


def pixel_size(zoom):
    return 2 * WORLD / (TILE * 2 ** zoom)


def reduce_raster(path, usable, zoom):
    """Mean water depth per world pixel at `zoom`, with the row and column of its first pixel."""
    pixel = pixel_size(zoom)
    with rasterio.open(path) as src:
        left, bottom, right, top = transform_bounds(src.crs, 'EPSG:3857', *src.bounds)
        c0, c1 = math.floor((left + WORLD) / pixel) - 1, math.ceil((right + WORLD) / pixel) + 1
        r0, r1 = math.floor((WORLD - top) / pixel) - 1, math.ceil((WORLD - bottom) / pixel) + 1
        values = water_cells(src.read(1), src.read(3), usable, src.nodata)
        part = np.full((r1 - r0, c1 - c0), np.nan, dtype=np.float32)
        reproject(values, part, src_transform=src.transform, src_crs=src.crs, src_nodata=np.nan,
                  dst_transform=from_origin(c0 * pixel - WORLD, WORLD - r0 * pixel, pixel, pixel), dst_crs='EPSG:3857',
                  dst_nodata=np.nan, resampling=Resampling.average, num_threads=1)
    return part, r0, c0


def reduce_tile(task):
    """Reduced water cells of one pinned tile as (path, row, column, height, width), fetching it only when needed."""
    tile, cache, zoom = task
    directory = cache / f'parts-z{zoom}-r{REDUCTION}'
    output = directory / f"{tile['tile']}-{tile['sha256'][:12]}-{tile['ratSha256'][:12]}.npz"
    if not output.exists():
        directory.mkdir(exist_ok=True)
        raw = cache / f"{tile['tile']}-{tile['sha256'][:12]}.tiff"
        table = cache / f"{tile['tile']}-{tile['ratSha256'][:12]}.aux.xml"
        try:
            fetch_file(tile['url'], tile['sha256'], raw)
            fetch_file(tile['ratUrl'], tile['ratSha256'], table)
            usable = [row['value'] for row in nbs.parse_rat(table.read_text()) if row['kind'] in USABLE_KINDS]
            values, row, column = reduce_raster(raw, usable, zoom)
            partial = output.with_suffix('.part')
            with partial.open('wb') as out:
                np.savez_compressed(out, values=values, origin=np.array([row, column]))
            partial.replace(output)
        finally:
            raw.unlink(missing_ok=True)
            table.unlink(missing_ok=True)
    with np.load(output) as part:
        return str(output), *(int(value) for value in part['origin']), *part['values'].shape


def try_reduce_tile(task):
    """reduce_tile, with a failure as text: an HTTPError cannot travel back from a worker process."""
    try:
        return reduce_tile(task), None
    except (OSError, ValueError, rasterio.errors.RasterioError) as error:
        return None, f"{task[0]['tile']}: {error}"


def reduce_tiles(tiles, cache, zoom, workers):
    """Reduced parts in the pinned order. Failed tiles are reported together, after the rest are saved."""
    tasks = [(tile, cache, zoom) for tile in tiles]
    if workers <= 1:
        return [reduce_tile(task) for task in tasks]
    parts, failures, started = [None] * len(tasks), [], time.monotonic()
    with ProcessPoolExecutor(workers) as pool:
        # By name, not in pinned order, which would load all the largest grids at once.
        order = sorted(range(len(tasks)), key=lambda index: tiles[index]['tile'])
        futures = {pool.submit(try_reduce_tile, tasks[index]): index for index in order}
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


def build(source, pin, tiles, cache, out_dir, *, workers=6):
    validate_candidate(source, pin)
    if tiles_digest(tiles) != pin['samplesSha256']:
        raise ValueError('The tile list does not match its pin')
    started = time.monotonic()
    parts = reduce_tiles(tiles, cache, source['maxZoom'], workers)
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
                                      'mask': 'depth >= 0 m, interpolated fill and sources without an open licence are transparent',
                                      'rounding': '0.1 m to 100 m depth, 1 m below', 'verticalTransform': 'none; NAVD88 metres, MSL in Puerto Rico and the US Virgin Islands'},
                       tools={'python': platform.python_version(), 'rasterio': rasterio.__version__,
                              'gdal': rasterio.__gdal_version__, 'numpy': np.__version__})
        validate_receipt(source, pin, receipt)

    writer.finish([pin], complete_receipt)
    print(f'{len(parts)} tiles read; fetch and reduce {reduced - started:.0f} s, build {time.monotonic() - reduced:.0f} s', flush=True)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cache', type=Path, required=True, help='Directory for the tile scheme, tile list and reduced tiles')
    parser.add_argument('--out-dir', type=Path, required=True)
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--pin', action='store_true', help='Pin the current NOAA tile scheme before building')
    parser.add_argument('--register', action='store_true', help='Register the finished archive locally; does not upload')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    registration = json.loads(SOURCES.read_text())
    source = registration['source']
    if args.pin:
        registration['pin'] = make_pin(source, registration['exclude'], args.cache)
        atomic_write(SOURCES, (json.dumps(registration, indent=2) + '\n').encode())
    pin = registration['pin']
    tiles = json.loads(tile_list(args.cache, pin).read_text())
    output = build(source, pin, tiles, args.cache, args.out_dir, workers=args.workers)
    if args.register:
        receipt = json.loads(output.with_suffix('.sources.json').read_text())
        register([{'source': source, 'pin': pin, 'receipt': receipt}], ROOT / 'data/terrain-sources.json', ROOT / 'data/hrdem-sources.json')
    print(json.dumps({'archive': str(output), 'registered': args.register}), flush=True)


if __name__ == '__main__':
    main()
