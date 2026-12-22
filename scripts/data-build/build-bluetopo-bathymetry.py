#!/usr/bin/env python3
"""Build a coastal depth archive from NOAA BlueTopo tiles (docs/ocean-bathymetry.md).

BlueTopo is NOAA's compilation of surveyed bathymetry for US coasts, on 2-16 m
grids in NAVD88. This builder averages the water cells of one region onto a
z8-12 PMTiles pyramid of depths below datum, rounded to decimetres. Land, dry
cells, NOAA's interpolated fill, and cells from a source without an open licence
are transparent, so the GEBCO grid or the base terrain keeps them.

NOAA replaces tiles and the tile scheme in place. `--pin` records today's
scheme and every tile's SHA-256 in scripts/data/bluetopo-sources.json; a build
reads only files that match those pins. Keep the cache: it is the only way to
rebuild an archive once NOAA has redelivered a tile.

  uv run --no-project --python 3.13 --with-requirements scripts/data-build/requirements.txt \\
    python scripts/data-build/build-bluetopo-bathymetry.py \\
      --cache .topostack/bluetopo/cache --out-dir .topostack/bluetopo/build-1 [--pin] [--register]
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import platform
import re
import time
import urllib.request

import numpy as np
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling, transform_bounds

import nbs_inventory as nbs
import tile_writer
from ocean_tiles import TILE, VALUE_RANGE, blocks, geo_bounds, pyramid, round_depths, tile_bounds
from pinned import download, file_sha256
from terrain_release import atomic_write, canonical, register, validate_candidate, validate_receipt

ROOT = Path(__file__).parent.parent
SOURCES = ROOT / 'data/bluetopo-sources.json'
PER_METRE = 10
# NOAA's interpolated fill ("generalization") runs a rim of false water along the shore, so only measured cells count.
USABLE_KINDS = ('survey', 'chart')
PIN_TILE_FIELDS = ('tile', 'url', 'sha256', 'ratUrl', 'ratSha256', 'resolution', 'delivered', 'bounds')


def metres(resolution):
    return float(re.fullmatch(r'(\d+(?:\.\d+)?)\s*m', resolution)[1])


def overlaps(a, b):
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def tiles_digest(tiles):
    """One hash standing for every tile file a build reads."""
    return hashlib.sha256(canonical(tiles)).hexdigest()


def select_tiles(tiles, bounds):
    """Tiles touching the region, finest first: earlier tiles win where grids overlap."""
    chosen = [{key: tile[key] for key in PIN_TILE_FIELDS} for tile in tiles if overlaps(tile['bounds'], bounds)]
    return sorted(chosen, key=lambda tile: (metres(tile['resolution']), tile['tile']))


def make_pin(source, cache):
    """Pin the current tile scheme and the tiles covering the source's bounds."""
    scheme, path = nbs.fetch_scheme(cache, 'bluetopo')
    url = f"{nbs.BUCKET}/{scheme['key']}"
    with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=60) as response:
        etag = response.headers['ETag']
    tiles = select_tiles(nbs.read_scheme(path), source['bounds'])
    pin = {'url': url, 'item': source['url'], 'etag': etag, 'bytes': path.stat().st_size,
           'sourceResolutionM': source['nativeResolutionM'], 'verticalDatum': source['verticalDatum'],
           'snapshotSha256': scheme['sha256'], 'samplesSha256': tiles_digest(tiles)}
    return pin, tiles


def fetch_file(url, sha256, path):
    if not path.exists():
        download(url, path, retries=3)
    if file_sha256(path) != sha256:
        raise ValueError(f'{path.name} does not match its pin; NOAA may have replaced it')
    return path


def fetch_tiles(tiles, cache, workers=8):
    """Verified local copies as (path, usable contributor values, bounds), in the pinned order."""
    def one(tile):
        path = fetch_file(tile['url'], tile['sha256'], cache / f"{tile['tile']}-{tile['sha256'][:12]}.tiff")
        rat = fetch_file(tile['ratUrl'], tile['ratSha256'], cache / f"{tile['tile']}-{tile['ratSha256'][:12]}.aux.xml")
        usable = [row['value'] for row in nbs.parse_rat(rat.read_text()) if row['kind'] in USABLE_KINDS]
        return str(path), usable, tile['bounds']
    with ThreadPoolExecutor(workers) as pool:
        return list(pool.map(one, tiles))


def water_cells(elevation, contributor, usable, nodata=None):
    """Elevations below datum from usable sources; everything else is NaN."""
    keep = np.isfinite(elevation) & (elevation < 0) & (elevation >= VALUE_RANGE[0]) & np.isin(contributor, usable)
    if nodata is not None and np.isfinite(nodata):
        keep &= elevation != nodata
    return np.where(keep, elevation, np.nan).astype(np.float32)


def read_block(files, z, x, y, max_zoom):
    """Mean water depth per pixel for one block at max_zoom resolution, before rounding."""
    size = TILE * 2 ** (max_zoom - z)
    target = tile_bounds(z, x, y)
    transform = from_bounds(*target, size, size)
    out = np.full((size, size), np.nan, dtype=np.float32)
    for path, usable, _ in files:
        with rasterio.open(path) as src:
            # Warp only the pixels this tile covers; a z8 block holds many tiles.
            left, bottom, right, top = transform_bounds(src.crs, 'EPSG:3857', *src.bounds)
            pixel = (target[2] - target[0]) / size
            c0, c1 = max(0, int((left - target[0]) // pixel) - 1), min(size, int((right - target[0]) // pixel) + 2)
            r0, r1 = max(0, int((target[3] - top) // pixel) - 1), min(size, int((target[3] - bottom) // pixel) + 2)
            if c0 >= c1 or r0 >= r1:
                continue
            values = water_cells(src.read(1), src.read(3), usable, src.nodata)
            part = np.full((r1 - r0, c1 - c0), np.nan, dtype=np.float32)
            reproject(values, part, src_transform=src.transform, src_crs=src.crs, src_nodata=np.nan,
                      dst_transform=transform * transform.translation(c0, r0), dst_crs='EPSG:3857', dst_nodata=np.nan,
                      resampling=Resampling.average, num_threads=1)
            view = out[r0:r1, c0:c1]
            fill = np.isnan(view) & np.isfinite(part)
            view[fill] = part[fill]
    return out


def build_block(task):
    files, z, x, y, max_zoom = task
    # Rounding can lift a film of water to exactly 0, which is no longer below datum.
    values = round_depths(read_block(files, z, x, y, max_zoom), PER_METRE).astype(np.float32)
    values[values >= 0] = np.nan
    valid = int(np.isfinite(values).sum())
    tiles = pyramid(values, z, x, y, z, PER_METRE)[0] if valid else []
    return tiles, valid, values.size


def build(source, pin, tiles, cache, out_dir, *, workers=6):
    validate_candidate(source, pin)
    if tiles_digest(tiles) != pin['samplesSha256']:
        raise ValueError('The tile list does not match its pin')
    started = time.monotonic()
    files = fetch_tiles(tiles, cache)
    fetched = time.monotonic()
    out_dir.mkdir(parents=True, exist_ok=True)
    output = out_dir / f"{source['id']}.pmtiles"
    writer = tile_writer.TileWriter(output, source)
    writer.db.executemany('INSERT INTO metadata VALUES (?,?)', [
        ('topostack_vertical_datum', source['verticalDatum']),
        ('topostack_source_item', pin['item']),
        ('topostack_source_etag', pin['etag']),
    ])
    zoom = source['minZoom']
    tasks = [([file for file in files if overlaps(file[2], geo_bounds(zoom, x, y))], zoom, x, y, source['maxZoom'])
             for x, y in blocks(source['bounds'], zoom)]
    valid_samples = total_samples = 0
    pool = ProcessPoolExecutor(min(workers, len(tasks))) if workers > 1 else None
    try:
        for encoded, valid, total in (pool.map if pool else map)(build_block, tasks):
            writer.db.executemany('INSERT INTO tiles VALUES(?,?,?,?)', [(z, x, 2**z - 1 - y, data) for z, x, y, data in encoded])
            valid_samples += valid
            total_samples += total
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
                                      'rounding': '0.1 m', 'verticalTransform': 'none; NAVD88 metres'},
                       tools={'python': platform.python_version(), 'rasterio': rasterio.__version__,
                              'gdal': rasterio.__gdal_version__, 'numpy': np.__version__})
        validate_receipt(source, pin, receipt)

    writer.finish([pin], complete_receipt)
    print(f'{len(files)} tiles read; fetch {fetched - started:.0f} s, build {time.monotonic() - fetched:.0f} s', flush=True)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cache', type=Path, required=True, help='Directory for the tile scheme and verified tiles')
    parser.add_argument('--out-dir', type=Path, required=True)
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--pin', action='store_true', help='Pin the current NOAA tile scheme before building')
    parser.add_argument('--register', action='store_true', help='Register the finished archive locally; does not upload')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    registration = json.loads(SOURCES.read_text())
    source = registration['source']
    if args.pin:
        registration['pin'], registration['tiles'] = make_pin(source, args.cache)
        atomic_write(SOURCES, (json.dumps(registration, indent=2) + '\n').encode())
    pin = registration['pin']
    output = build(source, pin, registration['tiles'], args.cache, args.out_dir, workers=args.workers)
    if args.register:
        receipt = json.loads(output.with_suffix('.sources.json').read_text())
        register([{'source': source, 'pin': pin, 'receipt': receipt}], ROOT / 'data/terrain-sources.json', ROOT / 'data/hrdem-sources.json')
    print(json.dumps({'archive': str(output), 'registered': args.register}), flush=True)


if __name__ == '__main__':
    main()
