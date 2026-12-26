import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import rasterio
from rasterio.transform import from_origin

import coastal_tiles

spec = importlib.util.spec_from_file_location('cudem', Path(__file__).with_name('build-cudem-bathymetry.py'))
cudem = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cudem)

BASE = 'https://example.com/tiles/'


class CudemBathymetryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.cache = Path(self.temp.name) / 'cache'
        self.cache.mkdir()
        self.registration = json.loads(cudem.sources_path('hawaii').read_text())
        self.source = {**self.registration['source'], 'bounds': [-158.0, 21.25, -157.75, 21.5], 'maxZoom': 10}

    def tearDown(self):
        self.temp.cleanup()

    def tile(self, name, elevation):
        """A cached quarter-degree tile and its pin entry."""
        west, _, _, north = cudem.tile_bounds(f'{BASE}{name}.tif')
        size = elevation.shape[0]
        with rasterio.open(self.cache / f'{name}.tif', 'w', driver='GTiff', height=size, width=size, count=1, dtype='float32',
                           crs='EPSG:4326', transform=from_origin(west, north, 0.25 / size, 0.25 / size), nodata=-9999) as dst:
            dst.write(elevation.astype('float32'), 1)
        return cudem.pin_tile(f'{BASE}{name}.tif', self.cache)

    def pin(self, tiles):
        return {'url': 'https://example.com/list.txt', 'item': self.source['url'], 'etag': '"abc"', 'bytes': 1,
                'sourceResolutionM': self.source['nativeResolutionM'], 'verticalDatum': 'MSL',
                'snapshotSha256': 'a' * 64, 'samplesSha256': cudem.tiles_digest(tiles)}

    def test_registrations_cover_their_pinned_tiles_and_rank_above_gebco(self):
        gebco = json.loads((cudem.ROOT / 'data/gebco-sources.json').read_text())['source']
        for region in cudem.REGIONS:
            with self.subTest(region):
                registration = json.loads(cudem.sources_path(region).read_text())
                source, tiles = registration['source'], registration['tiles']
                boxes = np.array([cudem.tile_bounds(tile['url']) for tile in tiles])
                self.assertEqual([*boxes[:, :2].min(axis=0), *boxes[:, 2:].max(axis=0)], source['bounds'])
                self.assertEqual(cudem.tiles_digest(tiles), registration['pin']['samplesSha256'])
                self.assertGreater(source['priority'], gebco['priority'])

    def test_reads_tile_bounds_and_puts_the_finest_grid_first(self):
        self.assertEqual(cudem.tile_bounds(BASE + 'ncei19_n21x50_w158x00_2021v1.tif'), [-158.0, 21.25, -157.75, 21.5])
        self.assertEqual(cudem.tile_bounds(BASE + 'ncei19_n13x50_e144x75_2022v1.tif'), [144.75, 13.25, 145.0, 13.5])
        self.assertEqual(cudem.tile_bounds(BASE + 'ncei13_s14x25_w170x50_2021v1.tif'), [-170.5, -14.5, -170.25, -14.25])
        self.assertEqual(cudem.tile_bounds(BASE + 'ncei19_n25X75_w080X25_2018v1.tif'), [-80.25, 25.5, -80.0, 25.75])
        listings = [BASE + 'ncei13_n21x25_w158x00_2021v1.tif\n' + BASE + 'index.html\n', BASE + 'ncei19_n21x50_w158x00_2021v1.tif\r\n']
        self.assertEqual([cudem.tile_name(url)[:6] for url in cudem.tile_urls(listings)], ['ncei19', 'ncei13'])
        with self.assertRaisesRegex(ValueError, 'Not a CUDEM tile'):
            cudem.tile_bounds(BASE + 'other.tif')

    def test_keeps_only_cells_below_sea_level(self):
        kept = cudem.water_cells(np.array([[-1.5, 2.0, 0.0, -9999.0, np.nan]]), -9999.0)
        np.testing.assert_array_equal(np.isfinite(kept), [[True, False, False, False, False]])

    def test_measures_depth_from_sea_level_where_the_datum_is_lower(self):
        # Sea level is 1.3 m above this grid's zero, so ground at +1 m is under 0.3 m of water.
        kept = cudem.water_cells(np.array([[-2.0, 1.0, 1.3, 2.0, -9999.0]]), -9999.0, 1.3)
        np.testing.assert_allclose(kept[0, :2], [-3.3, -0.3], rtol=1e-6)
        self.assertFalse(np.isfinite(kept[0, 2:]).any())

    def test_a_changed_sea_level_is_not_served_from_the_cache(self):
        tile = {**self.tile('ncei19_n21x50_w158x00_2021v1', -np.ones((64, 64))), 'seaLevelM': 1.5}
        raw = cudem.raw_path(tile, self.cache).read_bytes()
        for sea_level in (1.5, 0.5):
            cudem.raw_path(tile, self.cache).write_bytes(raw)
            with np.load(cudem.reduce_tile(({**tile, 'seaLevelM': sea_level}, self.cache, 10))[0]) as stored:
                self.assertAlmostEqual(float(np.nanmedian(stored['values'])), -1 - sea_level, places=5)

    def test_alaska_tiles_carry_their_area_sea_level_and_rank_below_bluetopo(self):
        registration = json.loads(cudem.sources_path('alaska').read_text())
        for tile in registration['tiles']:
            self.assertEqual(tile['seaLevelM'], cudem.tile_area(tile['url'], registration['areas'])['seaLevelM'])
        self.assertIsNone(cudem.tile_area(BASE + 'ncei19_n58x50_w136x00_2024v1.tif', registration['areas']))
        bluetopo = json.loads((cudem.ROOT / 'data/bluetopo-sources.json').read_text())['source']
        self.assertLess(registration['source']['priority'], bluetopo['priority'])

    def test_builds_shore_depths_from_water_only_and_deletes_the_download(self):
        def fake_convert(args, check):
            if args[1] == 'convert':
                Path(args[3]).write_bytes(Path(args[2]).read_bytes())

        # Land and 5.23 m water alternate every cell, so a plain mean would come out dry.
        mixed = np.where(np.arange(1024)[None, :] % 2 == 0, 20.0, -5.23) * np.ones((1024, 1))
        tiles = [self.tile('ncei19_n21x50_w158x00_2021v1', mixed)]
        with patch.object(coastal_tiles.tile_writer.subprocess, 'run', side_effect=fake_convert):
            output = cudem.build(self.source, self.pin(tiles), tiles, self.cache, Path(self.temp.name) / 'build', workers=1)
        self.assertEqual(list(self.cache.glob('*.tif')), [])
        part = next(self.cache.glob('parts-*/*.npz'))
        with np.load(part) as stored:
            self.assertAlmostEqual(float(np.nanmedian(stored['values'])), -5.23, places=3)
        with sqlite3.connect(output) as database:
            self.assertEqual({row[0] for row in database.execute('SELECT zoom_level FROM tiles')}, {8, 9, 10})
        database.close()
        self.assertEqual(json.loads(output.with_suffix('.sources.json').read_text())['verticalDatum'], 'MSL')

    def test_refuses_a_tile_that_does_not_match_its_pin(self):
        tile = self.tile('ncei19_n21x50_w158x00_2021v1', -np.ones((8, 8)))
        cudem.raw_path(tile, self.cache).write_bytes(b'replaced')
        part, failure = cudem.try_reduce_tile((tile, self.cache, 10))
        self.assertIsNone(part)
        self.assertRegex(failure, 'does not match its pin')


if __name__ == '__main__':
    unittest.main()
