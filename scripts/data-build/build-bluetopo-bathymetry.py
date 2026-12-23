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
import json
from pathlib import Path
import re
import urllib.request

import numpy as np
import rasterio

import nbs_inventory as nbs
from coastal_tiles import build_archive, fetch_file, load_part, reduce_all, reduce_cells, save_part, tiles_digest
from ocean_tiles import VALUE_RANGE
from pinned import download, file_sha256
from terrain_release import atomic_write, canonical, register

ROOT = Path(__file__).parent.parent
SOURCES = ROOT / 'data/bluetopo-sources.json'
# NOAA's interpolated fill ("generalization") runs a rim of false water along the shore, so only measured cells count.
USABLE_KINDS = ('survey', 'chart')
# Bump when the reduction below changes, so parts made by older code are not reused.
REDUCTION = 1
PIN_TILE_FIELDS = ('tile', 'url', 'sha256', 'ratUrl', 'ratSha256', 'resolution', 'delivered', 'bounds')


def metres(resolution):
    return float(re.fullmatch(r'(\d+(?:\.\d+)?)\s*m', resolution)[1])


def overlaps(a, b):
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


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


def water_cells(elevation, contributor, usable, nodata=None):
    """Elevations below datum from usable sources; everything else is NaN."""
    keep = np.isfinite(elevation) & (elevation < 0) & (elevation >= VALUE_RANGE[0]) & np.isin(contributor, usable)
    if nodata is not None and np.isfinite(nodata):
        keep &= elevation != nodata
    return np.where(keep, elevation, np.nan).astype(np.float32)


def reduce_raster(path, usable, zoom):
    """Mean water depth per world pixel at `zoom`, with the row and column of its first pixel."""
    with rasterio.open(path) as src:
        values = water_cells(src.read(1), src.read(3), usable, src.nodata)
        return reduce_cells(values, src.transform, src.crs, src.bounds, zoom)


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
            save_part(output, values, row, column)
        finally:
            raw.unlink(missing_ok=True)
            table.unlink(missing_ok=True)
    return load_part(output)


def try_reduce_tile(task):
    """reduce_tile, with a failure as text: an HTTPError cannot travel back from a worker process."""
    try:
        return reduce_tile(task), None
    except (OSError, ValueError, rasterio.errors.RasterioError) as error:
        return None, f"{task[0]['tile']}: {error}"


def reduce_tiles(tiles, cache, zoom, workers):
    return reduce_all(reduce_tile, try_reduce_tile, tiles, cache, zoom, workers)


def build(source, pin, tiles, cache, out_dir, *, workers=6):
    return build_archive(source, pin, tiles, lambda pinned: reduce_tiles(pinned, cache, source['maxZoom'], workers), out_dir, workers=workers, normalization={
        'mask': 'depth >= 0 m, interpolated fill and sources without an open licence are transparent',
        'verticalTransform': 'none; NAVD88 metres, MSL in Puerto Rico and the US Virgin Islands'})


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
