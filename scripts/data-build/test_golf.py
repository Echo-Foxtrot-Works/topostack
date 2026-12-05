"""Checks the golf builder's classification, hole numbers and bearings."""
import importlib
import unittest

golf = importlib.import_module('build-golf')


class HoleNumbers(unittest.TestCase):
    def test_hole_refs_are_plain_numbers_from_one_to_thirty_six(self):
        self.assertEqual(golf.hole_ref(' 7 '), '7')
        self.assertEqual(golf.hole_ref('36'), '36')
        for value in ['0', '37', '07', '7a', '', None, '１８', '²', '٣']:
            self.assertIsNone(golf.hole_ref(value))

    def test_bearing_is_clockwise_from_north(self):
        self.assertEqual(golf.bearing((0, 0), (0, 1)), 0)
        self.assertEqual(golf.bearing((0, 0), (1, 0)), 90)
        self.assertEqual(golf.bearing((0, 0), (0, -1)), 180)
        self.assertEqual(golf.bearing((0, 0), (-1, 0)), 270)
        self.assertIsNone(golf.bearing((1, 1), (1, 1)))

    def test_bearing_shrinks_longitude_by_latitude(self):
        # At 60° a degree of longitude is half a degree of latitude, so this runs at 45°.
        self.assertAlmostEqual(golf.bearing((0, 60), (2, 61)), 45, delta=1)


class Classification(unittest.TestCase):
    def test_numbered_play_line_yields_line_and_tee_point(self):
        features = golf.line_features({'golf': 'hole', 'ref': '3'}, 'w9', [[-104.0, 39.0], [-104.0, 39.001]])
        self.assertEqual([item['properties']['kind'] for item in features], ['hole', 'hole-number'])
        number = features[1]
        self.assertEqual(number['geometry'], {'type': 'Point', 'coordinates': [-104.0, 39.0]})
        self.assertEqual(number['properties'], {'kind': 'hole-number', 'osm': 'w9', 'ref': '3', 'bearing': 0})

    def test_unnumbered_play_line_and_paths(self):
        self.assertEqual([item['properties']['kind'] for item in golf.line_features({'golf': 'hole'}, 'w1', [[0, 0], [0, 1]])], ['hole'])
        self.assertEqual(golf.line_features({'golf': 'path'}, 'w2', [[0, 0], [0, 1]])[0]['properties'], {'kind': 'cartpath', 'osm': 'w2'})
        self.assertEqual(golf.line_features({'golf': 'green'}, 'w3', [[0, 0], [0, 1]]), [])

    def test_area_kinds(self):
        self.assertEqual(golf.area_properties({'golf': 'lateral_water_hazard'}, 'w4'), {'kind': 'water_hazard', 'osm': 'w4'})
        self.assertEqual(golf.area_properties({'leisure': 'golf_course', 'name': ' Pine Creek '}, 'r5'), {'kind': 'course', 'osm': 'r5', 'name': 'Pine Creek'})
        self.assertIsNone(golf.area_properties({'golf': 'clubhouse'}, 'w6'))

    def test_coordinates_are_rounded_for_identical_rebuilds(self):
        item = golf.feature({'type': 'Point', 'coordinates': [1.23456789, 2.98765432]}, {'kind': 'pin', 'osm': 'n1'})
        self.assertEqual(item['geometry']['coordinates'], [1.234568, 2.987654])


if __name__ == '__main__':
    unittest.main()
