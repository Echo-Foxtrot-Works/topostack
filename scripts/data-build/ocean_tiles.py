"""Web Mercator tile math and depth pyramids shared by the ocean bathymetry builders."""
import io
import math

import numpy as np
from PIL import Image

import tile_writer

WORLD = tile_writer.WORLD
TILE = 256
VALUE_RANGE = (-11000, 10)


def tile_bounds(z, x, y):
    span = 2 * WORLD / 2**z
    return x * span - WORLD, WORLD - (y + 1) * span, (x + 1) * span - WORLD, WORLD - y * span


def mercator_lat(y):
    return math.degrees(math.atan(math.sinh(y / WORLD * math.pi)))


def geo_bounds(z, x, y):
    left, bottom, right, top = tile_bounds(z, x, y)
    return left / WORLD * 180, mercator_lat(bottom), right / WORLD * 180, mercator_lat(top)


def blocks(bounds, z):
    west, south, east, north = bounds
    n = 2**z
    to_x = lambda lon: min(n - 1, max(0, int((lon + 180) / 360 * n)))
    to_y = lambda lat: min(n - 1, max(0, int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)))
    return [(x, y) for y in range(to_y(north), to_y(south) + 1) for x in range(to_x(west), to_x(east - 1e-9) + 1)]


def round_depths(values, per_metre=1, whole_below=-math.inf):
    """Round to 1/per_metre metres, or to whole metres below `whole_below`; NaN stays NaN."""
    fine = np.round(values * per_metre) / per_metre
    return np.where(values < whole_below, np.round(values), fine)


def downsample(values, per_metre=1, whole_below=-math.inf):
    """2×2 mean of valid samples; a parent pixel is NaN only when all four children are."""
    h, w = values.shape
    quads = values.reshape(h // 2, 2, w // 2, 2)
    valid = np.isfinite(quads)
    count = valid.sum(axis=(1, 3))
    total = np.where(valid, quads, 0).sum(axis=(1, 3))
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(count > 0, round_depths(total / np.maximum(count, 1), per_metre, whole_below), np.nan).astype(np.float32)


def png(values):
    buffer = io.BytesIO()
    Image.fromarray(tile_writer.encode(values, True, VALUE_RANGE)).save(buffer, format='PNG', optimize=True)
    return buffer.getvalue()


def pyramid(values, z, x, y, stop_zoom, per_metre=1, whole_below=-math.inf):
    """Encoded tiles for a grid whose top-left tile is (z, x, y), from its own zoom down to stop_zoom."""
    tiles = []
    level, zoom = values, z + int(math.log2(values.shape[0] // TILE))
    while True:
        count = level.shape[0] // TILE
        scale = 2 ** (zoom - z)
        for row in range(count):
            for column in range(count):
                tile = level[row * TILE:(row + 1) * TILE, column * TILE:(column + 1) * TILE]
                if np.isfinite(tile).any():
                    tiles.append((zoom, x * scale + column, y * scale + row, png(tile)))
        if zoom == stop_zoom or count == 1:
            return tiles, level
        level, zoom = downsample(level, per_metre, whole_below), zoom - 1
