#!/usr/bin/env python3
"""Build a coastal depth archive from NOAA CUDEM tiles (docs/ocean-bathymetry.md).

BlueTopo has nothing for Hawaii, Guam, the Northern Mariana Islands or American
Samoa. NOAA's NCEI publishes seamless land and sea grids there instead: 1/9
arc-second (about 3 m) along the coasts and 1/3 arc-second (about 10 m)
offshore, all above local mean sea level. This builder averages their cells
below sea level onto the same z8-12 pyramid of depths as the BlueTopo archive.
Land and dry cells are transparent.

Alaska's tiles are above NAVD88, whose zero is 0.8 to 1.5 m below sea level
there. Its registration lists `areas` with the height of mean sea level above
NAVD88 in each, which is subtracted from the tiles inside; NOAA's tiles outside
every area are left out, because BlueTopo already covers them.

Each region has a registration, scripts/data/cudem-<region>-sources.json. The
source is about 10 GB for Hawaii, 4 GB for Alaska, 1.6 GB for the Marianas and
1.2 GB for American Samoa. `--pin` lists and downloads every tile and records its size and
SHA-256 in the registration. The build reduces each tile once, keeps the result
in the cache and deletes the download; a tile missing from the cache is fetched
again and must match its pin.

  uv run --no-project --python 3.13 --with-requirements scripts/data-build/requirements.txt \\
    python scripts/data-build/build-cudem-bathymetry.py --region hawaii \\
      --cache .topostack/cudem/cache --out-dir .topostack/cudem/hawaii-1 [--pin] [--register]
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import urllib.request

import numpy as np
import rasterio

from coastal_tiles import build_archive, fetch_file, load_part, reduce_all, reduce_cells, save_part, tiles_digest
from ocean_tiles import VALUE_RANGE
from pinned import download, file_sha256
from terrain_release import atomic_write, register

ROOT = Path(__file__).parent.parent
REGIONS = ('alaska', 'american-samoa', 'hawaii', 'mariana')
# Bump when the reduction below changes, so parts made by older code are not reused.
REDUCTION = 1
TILE_NAME = re.compile(r'(ncei(?:19|13)_([ns])(\d+[xX]\d+)_([ew])(\d+[xX]\d+)_\d{4}v\d+)\.tif')
TILE_DEGREES = 0.25


def sources_path(region):
    return ROOT / f'data/cudem-{region}-sources.json'


def tile_bounds(url):
    """Nominal west, south, east and north of a CUDEM tile, whose name gives its north-west corner."""
    match = TILE_NAME.fullmatch(url.rsplit('/', 1)[1])
    if not match:
        raise ValueError(f'Not a CUDEM tile: {url}')
    north, west = (float(match[group].lower().replace('x', '.')) for group in (3, 5))
    north, west = -north if match[2] == 's' else north, -west if match[4] == 'w' else west
    return [west, north - TILE_DEGREES, west + TILE_DEGREES, north]


def tile_name(url):
    return TILE_NAME.fullmatch(url.rsplit('/', 1)[1])[1]


def tile_urls(listings):
    """GeoTIFF links from NOAA's URL lists, finest grid first: earlier tiles win where grids overlap."""
    urls = {line.strip() for text in listings for line in text.splitlines() if line.strip().endswith('.tif')}
    return sorted(urls, key=lambda url: (not tile_name(url).startswith('ncei19'), tile_name(url)))


def tile_area(url, areas):
    """The registered area holding a tile, or None."""
    west, south, east, north = tile_bounds(url)
    for area in areas:
        w, s, e, n = area['bounds']
        if w <= west and s <= south and east <= e and north <= n:
            return area
    return None


def raw_path(tile, cache):
    return cache / f"{tile['tile']}.tif"


def pin_tile(url, cache, area=None):
    path = cache / f'{tile_name(url)}.tif'
    if not path.exists():
        download(url, path, retries=3)
    return {'tile': tile_name(url), 'url': url, 'bytes': path.stat().st_size, 'sha256': file_sha256(path),
            **({'seaLevelM': area['seaLevelM']} if area else {})}


def make_pin(registration, cache):
    """Download and hash every tile NOAA lists now; returns the pin and its tiles."""
    source, listings = registration['source'], []
    for url in registration['listings']:
        with urllib.request.urlopen(url, timeout=60) as response:
            listings.append(response.read())
            etag = response.headers['ETag']
    urls, areas = tile_urls([text.decode() for text in listings]), registration.get('areas')
    if areas:
        urls = [url for url in urls if tile_area(url, areas)]
    with ThreadPoolExecutor(4) as pool:
        tiles = list(pool.map(lambda url: pin_tile(url, cache, tile_area(url, areas or [])), urls))
    # The registry pins one upstream object. The last list stands for both; snapshotSha256 covers them together.
    pin = {'url': registration['listings'][-1], 'item': source['url'], 'etag': etag, 'bytes': len(listings[-1]),
           'sourceResolutionM': source['nativeResolutionM'], 'verticalDatum': source['verticalDatum'],
           'snapshotSha256': hashlib.sha256(b'\n'.join(listings)).hexdigest(), 'samplesSha256': tiles_digest(tiles)}
    return pin, tiles


def water_cells(elevation, nodata=None, sea_level=0):
    """Elevations above mean sea level of the cells below it; everything else is NaN.

    `sea_level` is the height of mean sea level in the tile's own datum.
    """
    keep = np.isfinite(elevation) & (elevation < sea_level) & (elevation - sea_level >= VALUE_RANGE[0])
    if nodata is not None:
        keep &= elevation != nodata
    return np.where(keep, elevation - sea_level, np.nan).astype(np.float32)


def reduce_tile(task):
    """Reduced water cells of one pinned tile, fetching it only when needed."""
    tile, cache, zoom = task
    directory = cache / f'parts-z{zoom}-r{REDUCTION}'
    sea_level = tile.get('seaLevelM', 0)
    output = directory / f"{tile['tile']}-{tile['sha256'][:12]}{f'-sea{sea_level}' if sea_level else ''}.npz"
    if not output.exists():
        directory.mkdir(exist_ok=True)
        raw = fetch_file(tile['url'], tile['sha256'], raw_path(tile, cache))
        with rasterio.open(raw) as src:
            # The files name a compound system with a height; only its horizontal part applies here.
            save_part(output, *reduce_cells(water_cells(src.read(1), src.nodata, sea_level), src.transform, 'EPSG:4326', src.bounds, zoom))
        raw.unlink()
    return load_part(output)


def try_reduce_tile(task):
    """reduce_tile, with a failure as text: an HTTPError cannot travel back from a worker process."""
    try:
        return reduce_tile(task), None
    except (OSError, ValueError, rasterio.errors.RasterioError) as error:
        return None, f"{task[0]['tile']}: {error}"


def vertical_transform(tiles):
    levels = sorted({tile['seaLevelM'] for tile in tiles if 'seaLevelM' in tile})
    if not levels:
        return 'none; metres above local mean sea level'
    return f"NAVD88 metres less mean sea level's height above NAVD88, {levels[0]} to {levels[-1]} m by area"


def build(source, pin, tiles, cache, out_dir, *, workers=4):
    return build_archive(source, pin, tiles, lambda pinned: reduce_all(reduce_tile, try_reduce_tile, pinned, cache, source['maxZoom'], workers),
                         out_dir, workers=workers, normalization={
                             'mask': 'elevation >= 0 m is transparent; NOAA does not mark interpolated cells, so they are kept',
                             'verticalTransform': vertical_transform(tiles)})


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--region', choices=REGIONS, required=True)
    parser.add_argument('--cache', type=Path, required=True, help='Directory for downloads and reduced tiles')
    parser.add_argument('--out-dir', type=Path, required=True)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--pin', action='store_true', help='Pin the tiles NOAA lists now before building')
    parser.add_argument('--register', action='store_true', help='Register the finished archive locally; does not upload')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    sources = sources_path(args.region)
    registration = json.loads(sources.read_text())
    source = registration['source']
    if args.pin:
        registration['pin'], registration['tiles'] = make_pin(registration, args.cache)
        atomic_write(sources, (json.dumps(registration, indent=2) + '\n').encode())
    pin = registration['pin']
    output = build(source, pin, registration['tiles'], args.cache, args.out_dir, workers=args.workers)
    if args.register:
        receipt = json.loads(output.with_suffix('.sources.json').read_text())
        register([{'source': source, 'pin': pin, 'receipt': receipt}], ROOT / 'data/terrain-sources.json', ROOT / 'data/hrdem-sources.json')
    print(json.dumps({'archive': str(output), 'registered': args.register}), flush=True)


if __name__ == '__main__':
    main()
