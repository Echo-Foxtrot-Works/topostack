import importlib.util
import json
from pathlib import Path
import pickle
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import transform_bounds

import coastal_tiles
import ocean_tiles

spec = importlib.util.spec_from_file_location('bluetopo', Path(__file__).with_name('build-bluetopo-bathymetry.py'))
bluetopo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bluetopo)

RAT_FIELDS = ('value', 'count', 'source_survey_id', 'source_institution', 'survey_date_start', 'survey_date_end', 'license_name')


def rat(rows):
    fields = ''.join(f'<FieldDefn index="{i}"><Name>{name}</Name></FieldDefn>' for i, name in enumerate(RAT_FIELDS))
    body = ''.join('<Row>' + ''.join(f'<F>{value}</F>' for value in row) + '</Row>' for row in rows)
    return f'<PAMDataset><PAMRasterBand band="3"><GDALRasterAttributeTable>{fields}{body}</GDALRasterAttributeTable></PAMRasterBand></PAMDataset>'


class BlueTopoBathymetryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.cache = self.root / 'cache'
        self.cache.mkdir()
        registration = json.loads(bluetopo.SOURCES.read_text())
        self.source = {**registration['source'], 'bounds': [-82.7, 27.6, -82.6, 27.7], 'maxZoom': 10}

    def tearDown(self):
        self.temp.cleanup()

    def tile(self, name, elevation, contributor, resolution='4m', origin=(336000, 3064000), cell=16):
        """A cached BlueTopo-like tile in UTM 17N and its pin entry."""
        size = elevation.shape[0]
        staging = self.root / f'{name}.tiff'
        transform = from_origin(*origin, cell, cell)
        with rasterio.open(staging, 'w', driver='GTiff', height=size, width=size, count=3, dtype='float32',
                           crs='EPSG:26917', transform=transform, nodata=np.nan) as dst:
            dst.write(elevation.astype('float32'), 1)
            dst.write(np.zeros((size, size), 'float32'), 2)
            dst.write(contributor.astype('float32'), 3)
            bounds = transform_bounds(dst.crs, 'EPSG:4326', *dst.bounds)
        table = self.root / f'{name}.xml'
        table.write_text(rat([(1, 9, 'H12345', 'NOAA', '2015-01-01', '2015-02-01', 'CC0-1.0'),
                              (3, 9, 'NBS Generalization', 'NOAA', '', '', 'CC0-1.0'),
                              (2, 9, 'Private', 'X', '2015-01-01', '2015-02-01', 'non-commercial')]))
        sha, rat_sha = bluetopo.file_sha256(staging), bluetopo.file_sha256(table)
        staging.replace(self.cache / f'{name}-{sha[:12]}.tiff')
        table.replace(self.cache / f'{name}-{rat_sha[:12]}.aux.xml')
        return {'tile': name, 'url': f'https://example.com/{name}.tiff', 'sha256': sha, 'ratUrl': f'https://example.com/{name}.xml',
                'ratSha256': rat_sha, 'resolution': resolution, 'delivered': '2026-01-01', 'bounds': list(bounds)}

    def pin(self, tiles):
        return {'url': 'https://example.com/scheme.gpkg', 'item': self.source['url'], 'etag': '"abc"', 'bytes': 1,
                'sourceResolutionM': self.source['nativeResolutionM'], 'verticalDatum': 'NAVD88',
                'snapshotSha256': 'a' * 64, 'samplesSha256': bluetopo.tiles_digest(tiles)}

    def test_registration_ranks_above_gebco(self):
        source = json.loads(bluetopo.SOURCES.read_text())['source']
        gebco = json.loads((bluetopo.ROOT / 'data/gebco-sources.json').read_text())['source']
        self.assertGreater(source['priority'], gebco['priority'])
        self.assertEqual((source['kind'], source['verticalDatum']), ('bathymetry-grid', 'NAVD88'))

    def test_keeps_only_open_water_cells(self):
        elevation = np.array([[-1.5, 2.0, np.nan], [0.0, -3.0, -4.0]])
        contributor = np.array([[1, 1, 1], [1, 2, 9]])
        kept = bluetopo.water_cells(elevation, contributor, [1])
        self.assertEqual(kept[0, 0], -1.5)
        self.assertEqual(int(np.isfinite(kept).sum()), 1)

    def test_leaves_out_interpolated_fill_and_restricted_sources(self):
        contributor = np.repeat(np.array([[1.0, 2.0, 3.0]]), 64, axis=1).reshape(1, 192) * np.ones((192, 1))
        path = bluetopo.reduce_tile((self.tile('mixed', -3 * np.ones((192, 192)), contributor), self.cache, 12))[0]
        with np.load(path) as part:
            wet = np.isfinite(part['values'])
        self.assertAlmostEqual(wet.sum() / wet.size, 1 / 3, delta=0.08)

    def test_reduces_a_tile_once_and_deletes_the_download(self):
        ones = np.ones((64, 64))
        tile = self.tile('one', -2 * ones, ones)
        first = bluetopo.reduce_tile((tile, self.cache, 10))
        self.assertEqual(list(self.cache.glob('*.tiff')) + list(self.cache.glob('*.xml')), [])
        with patch.object(coastal_tiles, 'download', side_effect=AssertionError('fetched again')):
            self.assertEqual(bluetopo.reduce_tile((tile, self.cache, 10)), first)

    def test_reports_a_tile_that_has_gone_as_text(self):
        ones = np.ones((64, 64))
        tile = self.tile('gone', -2 * ones, ones)
        next(self.cache.glob('gone-*.tiff')).unlink()
        missing = bluetopo.urllib.error.HTTPError(tile['url'], 404, 'Not Found', None, None)
        with patch.object(coastal_tiles, 'download', side_effect=missing):
            part, failure = pickle.loads(pickle.dumps(bluetopo.try_reduce_tile((tile, self.cache, 10))))
        self.assertIsNone(part)
        self.assertRegex(failure, 'gone: .*404')

    def test_follows_a_tile_noaa_has_redelivered(self):
        base = bluetopo.nbs.BUCKET
        entry = lambda name, date: {'tile': name, 'url': f'{base}/BlueTopo/{name}/{name}_{date}.tiff', 'sha256': 'a',
                                    'ratUrl': f'{base}/BlueTopo/{name}/{name}_{date}.tiff.aux.xml', 'ratSha256': 'b'}
        keys = [f'BlueTopo/{name}_{date}.tiff{end}' for name, date in (('A/A', '2026'), ('B/B', '2027')) for end in ('', '.aux.xml')]
        kept = bluetopo.current_files([entry('A', '2026'), entry('B', '2026'), entry('C', '2026')], keys)
        self.assertEqual([(tile['tile'], tile['sha256']) for tile in kept], [('A', 'a'), ('B', None)])
        self.assertTrue(kept[1]['ratUrl'].endswith('B_2027.tiff.aux.xml'))

    def test_keeps_decimetres_only_in_shallow_water(self):
        rounded = ocean_tiles.round_depths(np.array([-5.23, -99.96, -100.04, -1234.56, np.nan]), 10, -100)
        np.testing.assert_allclose(rounded, [-5.2, -100, -100, -1235, np.nan])

    def test_selects_touching_tiles_finest_first(self):
        entry = lambda name, resolution, bounds: {**dict.fromkeys(bluetopo.PIN_TILE_FIELDS), 'tile': name, 'resolution': resolution, 'bounds': bounds}
        tiles = [entry('coarse', '16m', [0, 0, 2, 2]), entry('fine', '4m', [1, 1, 3, 3]), entry('away', '2m', [5, 5, 6, 6])]
        self.assertEqual([tile['tile'] for tile in bluetopo.select_tiles(tiles, [0, 0, 2, 2])], ['fine', 'coarse'])
        self.assertEqual([tile['tile'] for tile in bluetopo.select_tiles(tiles, [0, 0, 9, 9], [[2.5, 2.5, 4, 4]])], ['away', 'coarse'])

    def test_shore_pixels_average_water_only_and_finer_tiles_win(self):
        size = 256
        columns = np.arange(size)
        # Land and 5.23 m water alternate every cell, so a plain mean would come out dry.
        fine = np.where(columns[None, :] % 2 == 0, 20.0, -5.23) * np.ones((size, 1))
        ones = np.ones((size, size))
        tiles = [self.tile('fine', fine, ones), self.tile('coarse', -9 * ones, ones, resolution='16m')]
        files = bluetopo.reduce_tiles(tiles, self.cache, 10, 1)
        x, y = ocean_tiles.blocks(self.source['bounds'], 8)[0]
        values = coastal_tiles.read_block(files, 8, x, y, 10)
        finite = values[np.isfinite(values)]
        self.assertGreater(finite.size, 100)
        self.assertAlmostEqual(float(np.median(finite)), -5.23, places=4)

    def test_builds_a_decimetre_archive_with_a_receipt(self):
        def fake_convert(args, check):
            if args[1] == 'convert':
                Path(args[3]).write_bytes(Path(args[2]).read_bytes())

        ones = np.ones((256, 256))
        tiles = [self.tile('one', -5.23 * ones, ones)]
        with patch.object(coastal_tiles.tile_writer.subprocess, 'run', side_effect=fake_convert):
            output = bluetopo.build(self.source, self.pin(tiles), tiles, self.cache, self.root / 'build', workers=1)
        database = sqlite3.connect(output)
        self.assertEqual({row[0] for row in database.execute('SELECT zoom_level FROM tiles')}, {8, 9, 10})
        encoded = [row[0] for row in database.execute('SELECT tile_data FROM tiles WHERE zoom_level=10')]
        import io
        from PIL import Image
        rgba = np.concatenate([np.array(Image.open(io.BytesIO(data))).reshape(-1, 4) for data in encoded]).astype(float)
        wet = rgba[rgba[:, 3] > 0]
        depths = wet[:, 0] * 256 + wet[:, 1] + wet[:, 2] / 256 - 32768
        self.assertTrue(np.allclose(depths, -5.2, atol=1 / 256))
        receipt = json.loads(output.with_suffix('.sources.json').read_text())
        self.assertEqual(receipt['verticalDatum'], 'NAVD88')
        self.assertGreater(receipt['coverage']['validSamples'], 0)
        database.close()

    def test_refuses_files_and_lists_that_do_not_match_their_pins(self):
        ones = np.ones((8, 8))
        tiles = [self.tile('one', -ones, ones)]
        pin = self.pin(tiles)
        with self.assertRaisesRegex(ValueError, 'tile list'):
            bluetopo.build(self.source, {**pin, 'samplesSha256': 'b' * 64}, tiles, self.cache, self.root / 'bad')
        next(self.cache.glob('one-*.tiff')).write_bytes(b'replaced')
        with self.assertRaisesRegex(ValueError, 'does not match its pin'):
            bluetopo.reduce_tiles(tiles, self.cache, 10, 1)


if __name__ == '__main__':
    unittest.main()
