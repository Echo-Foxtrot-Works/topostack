#!/usr/bin/env python3
"""Build the golf PMTiles archive from a pinned OpenStreetMap extract.

The extract is pinned by URL, size and MD5 in scripts/data/golf-sources.json.
Every element tagged `golf=*` or `leisure=golf_course` that belongs to a kind
in packages/data-contracts/src/golf-tiles.ts is kept:

- Areas (fairways, greens, tees, bunkers, rough, water hazards, driving
  ranges, course outlines) are assembled from closed ways and multipolygon
  relations. Lateral water hazards are water hazards.
- Play lines (`golf=hole`) and cart paths (`golf=cartpath`, `golf=path`) are
  lines. Pins are points.
- Each play line with a hole number also yields a `hole-number` point at its
  tee with the bearing of play, so the studio can print the number behind the
  tee even when the line crosses a tile edge.

Every feature carries its OSM element (`osm`), which joins an area's pieces
across tiles, and is checked against the contract in Node before tiling.
Measurements are in docs/reports/golf-spike-2026-12-05.md.

Usage:
  uv run --no-project --python 3.13 --with-requirements scripts/data-build/requirements.txt \\
    python scripts/data-build/build-golf.py --output .topostack/golf/golf.pmtiles
Needs tippecanoe and pmtiles on PATH.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import subprocess
import tempfile

from pinned import download, file_sha256

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / 'scripts/data/golf-sources.json'
# About 0.1 m, far below tile resolution, so rebuilds write identical input.
COORDINATE_DECIMALS = 6
AREA_KINDS = {'fairway': 'fairway', 'green': 'green', 'tee': 'tee', 'bunker': 'bunker', 'rough': 'rough',
              'water_hazard': 'water_hazard', 'lateral_water_hazard': 'water_hazard', 'driving_range': 'driving_range'}
LINE_KINDS = {'hole': 'hole', 'cartpath': 'cartpath', 'path': 'cartpath'}


def hole_ref(value):
    """The hole number as printed, or None for anything that is not 1-36 in ASCII digits."""
    value = (value or '').strip()
    # str.isdigit() also accepts full-width and superscript digits, which int() rejects or the contract refuses.
    return value if value.isascii() and value.isdigit() and 1 <= int(value) <= 36 and not value.startswith('0') else None


def bearing(start, end):
    """Degrees clockwise from north from one (lon, lat) to the next, on a local flat projection."""
    dx = (end[0] - start[0]) * math.cos(math.radians((start[1] + end[1]) / 2))
    dy = end[1] - start[1]
    if dx == 0 and dy == 0:
        return None
    return round(math.degrees(math.atan2(dx, dy)) % 360, 1) % 360


def rounded(coordinates):
    if isinstance(coordinates[0], (int, float)):
        return [round(coordinates[0], COORDINATE_DECIMALS), round(coordinates[1], COORDINATE_DECIMALS)]
    return [rounded(part) for part in coordinates]


def feature(geometry, properties):
    geometry = {**geometry, 'coordinates': rounded(geometry['coordinates'])}
    return {'type': 'Feature', 'geometry': geometry, 'properties': properties}


def area_properties(tags, osm):
    """Properties for an assembled area, or None when it is not a golf area."""
    if tags.get('leisure') == 'golf_course':
        name = (tags.get('name') or '').strip()
        return {'kind': 'course', 'osm': osm, **({'name': name} if name and len(name) <= 160 else {})}
    kind = AREA_KINDS.get(tags.get('golf'))
    return {'kind': kind, 'osm': osm} if kind else None


def line_features(tags, osm, coordinates):
    """The line for a play line or cart path, plus a hole-number point at a numbered tee."""
    kind = LINE_KINDS.get(tags.get('golf'))
    if not kind or len(coordinates) < 2:
        return []
    features = [feature({'type': 'LineString', 'coordinates': coordinates}, {'kind': kind, 'osm': osm})]
    ref = hole_ref(tags.get('ref')) if kind == 'hole' else None
    direction = bearing(coordinates[0], coordinates[1]) if ref else None
    if ref and direction is not None:
        features.append(feature({'type': 'Point', 'coordinates': coordinates[0]}, {'kind': 'hole-number', 'osm': osm, 'ref': ref, 'bearing': direction}))
    return features


def extract(pbf, out):
    """Write golf.geojsonl from the extract; returns the count per kind."""
    import osmium
    counts = Counter()
    factory = osmium.geom.GeoJSONFactory()
    golf_filter = osmium.filter.KeyFilter('golf', 'leisure')
    with out.open('w') as sink:
        def write(item):
            sink.write(json.dumps(item, separators=(',', ':')) + '\n')
            counts[item['properties']['kind']] += 1

        for obj in osmium.FileProcessor(str(pbf)).with_locations().with_areas(golf_filter).with_filter(golf_filter):
            tags = dict(obj.tags)
            try:
                if obj.is_area():
                    properties = area_properties(tags, f"{'w' if obj.from_way() else 'r'}{obj.orig_id()}")
                    if properties:
                        write(feature(json.loads(factory.create_multipolygon(obj)), properties))
                elif obj.is_way():
                    coordinates = json.loads(factory.create_linestring(obj))['coordinates'] if tags.get('golf') in LINE_KINDS else []
                    for item in line_features(tags, f'w{obj.id}', coordinates):
                        write(item)
                elif obj.is_node() and tags.get('golf') == 'pin':
                    write(feature(json.loads(factory.create_point(obj)), {'kind': 'pin', 'osm': f'n{obj.id}'}))
            except (osmium.InvalidLocationError, RuntimeError):
                counts['invalid'] += 1
    return counts


def file_md5(path):
    with open(path, 'rb') as file:
        return hashlib.file_digest(file, 'md5').hexdigest()


def build(output, cache, sources_path):
    pins = json.loads(sources_path.read_text())
    pinned = pins['extract']
    cache.mkdir(parents=True, exist_ok=True)
    pbf = cache / pinned['file']
    if not pbf.exists():
        download(pinned['url'], pbf)
    if pbf.stat().st_size != pinned['bytes'] or file_md5(pbf) != pinned['md5']:
        raise SystemExit(f'{pbf} does not match the pinned size and MD5 in {sources_path}.')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        work = Path(temporary)
        features = work / 'golf.geojsonl'
        counts = extract(pbf, features)
        subprocess.run(['node', str(ROOT / 'scripts/data-build/check-golf-features.mjs'), str(features)], check=True)
        mbtiles = work / 'golf.mbtiles'
        # Every feature is kept at every zoom: a bunker or a pin must not vanish into its neighbours.
        subprocess.run(['tippecanoe', '--force', f'--output={mbtiles}', f'--minimum-zoom={pins["minZoom"]}', f'--maximum-zoom={pins["maxZoom"]}',
                        '--layer=golf', '--drop-rate=1', '--no-feature-limit', '--no-tile-size-limit', '--no-tiny-polygon-reduction',
                        '--quiet', str(features)], check=True)
        metadata = {'name': pins['dataset'], 'topostack_dataset': pins['dataset'], 'osm_date': pins['osmDate'],
                    'attribution': pins['license'], 'description': pins['name']}
        with sqlite3.connect(mbtiles) as db:
            # tippecanoe records temporary paths in name and generator_options; replace them so rebuilds are byte-identical.
            db.executemany('DELETE FROM metadata WHERE name = ?', [(key,) for key in [*metadata, 'generator_options']])
            db.executemany('INSERT INTO metadata VALUES (?, ?)', metadata.items())
        partial = output.with_suffix('.partial.pmtiles')
        subprocess.run(['pmtiles', 'convert', str(mbtiles), str(partial)], check=True)
        subprocess.run(['pmtiles', 'verify', str(partial)], check=True)
        partial.rename(output)
    receipt = {'dataset': pins['dataset'], 'sha256': file_sha256(output), 'bytes': output.stat().st_size,
               'features': dict(sorted(counts.items())), 'extract': {'file': pinned['file'], 'md5': pinned['md5']}}
    output.with_suffix('.sources.json').write_text(json.dumps(receipt, indent=2) + '\n')
    print(f"Built {pins['dataset']}: {receipt['features']}; SHA256 {receipt['sha256']}", flush=True)
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--cache', type=Path, default=ROOT / '.topostack/golf')
    parser.add_argument('--sources', type=Path, default=SOURCES, help='Pinned source registration (use a new dataset version for candidate rebuilds)')
    args = parser.parse_args()
    build(args.output.resolve(), args.cache.resolve(), args.sources.resolve())


if __name__ == '__main__':
    main()
