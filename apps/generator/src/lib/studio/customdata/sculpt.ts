import { encodeChartDepths, type ChartGridV1, type LakeSculpt } from "@topostack/data-contracts/chart-bathymetry";
import type { ChartableLake } from "$lib/domain/lake-lookup";

export type Point = [number, number];
export type Anchor = LakeSculpt["anchors"][number];
export const defaults = (): LakeSculpt => ({
  seed: 1,
  complexity: "Balanced",
  maximum: 24,
  bands: 8,
  slope: 0,
  variation: 0.16,
  fit: 0,
  anchors: [],
});

export function frame(lake: Pick<ChartableLake, "outline" | "parts" | "islands">) {
  const shores = [lake.outline, ...(lake.parts ?? [])];
  const xs = shores.flat().map((p) => p[0]),
    ys = shores.flat().map((p) => p[1]);
  const west = Math.min(...xs),
    east = Math.max(...xs),
    south = Math.min(...ys),
    north = Math.max(...ys);
  const aspect = ((east - west) * Math.cos(((south + north) * Math.PI) / 360)) / (north - south);
  const rings = [...shores, ...(lake.islands ?? [])].map((r) =>
    r.map(([x, y]): Point => [(x - west) / (east - west), (north - y) / (north - south)]),
  );
  return { bounds: { west, east, south, north }, aspect, rings };
}
export type Frame = ReturnType<typeof frame>;

// Interpolating Catmull-Rom samples are shared by drawing, validation and rasterization.
export function curve(path: Point[]) {
  if (path.length < 3) return path;
  const result = [path[0]!];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 2] ?? path[i - 1]!,
      b = path[i - 1]!,
      c = path[i]!,
      d = path[i + 1] ?? c;
    for (let j = 1; j < 12; j++) {
      const t = j / 12;
      const at = (k: 0 | 1) =>
        b[k] +
        0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])));
      result.push([at(0), at(1)]);
    }
    result.push(c);
  }
  return result;
}

function cross(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function onSegment(p: Point, a: Point, b: Point, determinant: number) {
  const magnitude = Math.abs((b[0] - a[0]) * (p[1] - a[1])) + Math.abs((b[1] - a[1]) * (p[0] - a[0]));
  return (
    Math.abs(determinant) <= 4 * Number.EPSILON * magnitude &&
    p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])
  );
}

function intersection(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  for (const k of [0, 1] as const)
    if (Math.max(a[k], b[k]) < Math.min(c[k], d[k]) || Math.max(c[k], d[k]) < Math.min(a[k], b[k]))
      return undefined;
  const cSide = cross(a, b, c),
    dSide = cross(a, b, d);
  const aSide = cross(c, d, a),
    bSide = cross(c, d, b);
  if (onSegment(a, c, d, aSide)) return a;
  if (onSegment(b, c, d, bSide)) return b;
  if (onSegment(c, a, b, cSide)) return c;
  if (onSegment(d, a, b, dSide)) return d;
  if (cSide * dSide >= 0 || aSide * bSide >= 0) return undefined;
  const t = aSide / (aSide - bSide);
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

function shoreCrossing(rings: Point[][], a: Point, b: Point) {
  let first: Point | undefined;
  let distance = Infinity;
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const hit = intersection(a, b, ring[i]!, ring[(i + 1) % ring.length]!);
      if (!hit) continue;
      const dx = hit[0] - a[0],
        dy = hit[1] - a[1];
      const squared = dx * dx + dy * dy;
      if (squared < distance) {
        first = hit;
        distance = squared;
      }
    }
  return first;
}
export function conflict(f: Frame, anchors: Anchor[]) {
  const paths = anchors.map((a) => curve(a.path));
  for (const [i, path] of paths.entries()) {
    const p = path[0]!;
    let inside = false;
    for (const ring of f.rings)
      for (const [j, c] of ring.entries()) {
        const d = ring[(j + 1) % ring.length]!;
        if (c[1] > p[1] !== d[1] > p[1] && p[0] < ((d[0] - c[0]) * (p[1] - c[1])) / (d[1] - c[1]) + c[0])
          inside = !inside;
      }
    for (const [k, b] of path.entries()) {
      const hit = shoreCrossing(f.rings, path[k - 1] ?? b, b);
      if (hit) return { point: hit, message: "Keep the entire shape inside the water." };
    }
    if (!inside) return { point: p, message: "Place depths inside the lake, away from islands." };
    for (let j = 0; j < i; j++) {
      if (anchors[i]!.depth === anchors[j]!.depth) continue;
      const other = paths[j]!;
      for (const [k, b] of path.entries())
        for (const [l, d] of other.entries()) {
          const a = path[k - 1] ?? b,
            c = other[l - 1] ?? d;
          const point = intersection(a, b, c, d);
          if (point) return { point, message: "Depths disagree here. Move the shape or match its depth." };
        }
    }
  }
  return undefined;
}

// Scanline fill keeps the cost independent of shoreline complexity per pixel.
// A one-cell dry border lets the distance sweeps avoid wrapping at row ends.
export function raster(f: Frame, size: number) {
  const w = Math.max(8, Math.round(size * Math.min(1, f.aspect))),
    h = Math.max(8, Math.round(size * Math.min(1, 1 / f.aspect)));
  const stride = w + 2,
    n = stride * (h + 2),
    water = new Uint8Array(n);
  // Retain shoreline crossings even when a narrow land strip falls between
  // two wet sample centers and therefore has no dry sample of its own.
  const blockedLeft = new Uint8Array(n),
    blockedAbove = new Uint8Array(n);
  function cutsAt(v: number, axis: 0 | 1, count: number) {
    const along = axis === 0 ? 1 : 0;
    const cuts: number[] = [];
    for (const ring of f.rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!,
          b = ring[(i + 1) % ring.length]!;
        if (a[axis] > v !== b[axis] > v)
          cuts.push(Math.round(count * (a[along] + ((b[along] - a[along]) * (v - a[axis])) / (b[axis] - a[axis]))));
      }
    return cuts;
  }
  for (let y = 0; y < h; y++) {
    const cuts = cutsAt((y + 0.5) / h, 1, w);
    cuts.sort((a, b) => a - b);
    const start = (y + 1) * stride + 1;
    for (const cut of cuts) blockedLeft[start + cut] = 1;
    for (let i = 1; i < cuts.length; i += 2) water.fill(1, start + cuts[i - 1]!, start + cuts[i]!);
  }
  for (let x = 0; x < w; x++)
    for (const cut of cutsAt((x + 0.5) / w, 0, h)) blockedAbove[(cut + 1) * stride + x + 1] = 1;
  function distance(sources?: number[]) {
    const dist = new Float64Array(n).fill(Infinity);
    if (sources) for (const i of sources) dist[i] = 0;
    else for (let i = 0; i < n; i++) if (!water[i]) dist[i] = 0;
    const blocked = sources ? Infinity : 0;
    let changed = true;
    function sweep(xDirection: number, yDirection: number) {
      const firstRow = yDirection > 0 ? 1 : h;
      const firstColumn = xDirection > 0 ? 1 : w;
      for (let y = firstRow; y > 0 && y <= h; y += yDirection)
        for (let x = firstColumn; x > 0 && x <= w; x += xDirection) {
          const i = y * stride + x;
          if (!water[i]) continue;
          // Axial neighbors prevent diagonal shortcuts across land.
          const a = Math.min(blockedLeft[i] ? blocked : dist[i - 1]!, blockedLeft[i + 1] ? blocked : dist[i + 1]!);
          const b = Math.min(blockedAbove[i] ? blocked : dist[i - stride]!, blockedAbove[i + stride] ? blocked : dist[i + stride]!);
          const delta = Math.abs(a - b);
          const v = delta < 1 ? (a + b + Math.sqrt(2 - delta * delta)) / 2 : Math.min(a, b) + 1;
          if (v + 0.00001 < dist[i]!) {
            dist[i] = v;
            changed = true;
          }
        }
    }
    while (changed) {
      changed = false;
      // Each sweep propagates distance through a different quadrant.
      sweep(1, 1);
      sweep(-1, 1);
      sweep(1, -1);
      sweep(-1, -1);
    }
    return dist;
  }
  const shore = distance();
  for (let i = 0; i < n; i++) if (water[i]) shore[i] = Math.max(0.1, shore[i]! - 0.5);
  const point = (i: number): Point => [((i % stride) - 0.5) / w, (Math.floor(i / stride) - 0.5) / h];
  const index = ([x, y]: Point) => (Math.floor(y * h) + 1) * stride + Math.floor(x * w) + 1;
  // Mark each disconnected basin at its widest point. Reachability uses
  // exactly the same shoreline barriers as the depth interpolation.
  const centers: number[] = [];
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (!water[start] || seen[start]) continue;
    let center = start, count = 0;
    function visit(i: number) {
      if (!water[i] || seen[i]) return;
      seen[i] = 1;
      queue[count++] = i;
    }
    visit(start);
    for (let j = 0; j < count; j++) {
      const i = queue[j]!;
      if (shore[i]! > shore[center]!) center = i;
      if (!blockedLeft[i]) visit(i - 1);
      if (!blockedLeft[i + 1]) visit(i + 1);
      if (!blockedAbove[i]) visit(i - stride);
      if (!blockedAbove[i + stride]) visit(i + stride);
    }
    centers.push(center);
  }
  const fields = new Map<Point[], Float64Array>();
  return { w, h, n, stride, water, shore, point, index, distance, fields, centers, bounds: f.bounds, rings: f.rings, aspect: f.aspect };
}
type Raster = ReturnType<typeof raster>;

export function generate(r: Raster, d: LakeSculpt, relief?: (point: Point) => number) {
  const anchors = d.anchors.filter((a) => !a.automatic);
  let seed = d.seed;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const spacing = new Float64Array(r.n).fill(Infinity);
  for (const anchor of anchors) {
    const distances = anchorDistances(r, anchor.path);
    for (let i = 0; i < r.n; i++) spacing[i] = Math.min(spacing[i]!, distances[i]!);
  }
  const count = { Simple: 2, Balanced: 5, Detailed: 10 }[d.complexity];
  let max = 0;
  for (const v of r.shore) max = Math.max(max, v);
  // Prefer deeper basins on the side backed by steeper banks when
  // the framed project contains real elevation samples for this lake.
  const bias = relief ? r.water.map((wet, i) => (wet ? Math.round(relief(r.point(i)) * 100) : 0)) : undefined;
  for (let j = 0; j < count; j++) {
    let best = 0,
      score = 0;
    for (let i = 0; i < r.n; i++) {
      const value = Math.min(r.shore[i]!, spacing[i]! * 0.52) * (1 + random() * 0.35) * (bias ? bias[i]! / 100 : 1);
      if (value > score) {
        score = value;
        best = i;
      }
    }
    if (score < 2) break;
    const depth = j === 0 ? d.maximum : d.maximum * (0.22 + (0.74 * r.shore[best]!) / max);
    anchors.push({ path: [r.point(best)], depth, radius: 0, automatic: true });
    const dist = r.distance([best]);
    for (let i = 0; i < r.n; i++) spacing[i] = Math.min(spacing[i]!, dist[i]!);
  }
  return anchors;
}

// Edits replace vertex arrays. Reuse the water distances of stationary
// anchors while the maker drags, with separate caches at each resolution.
function anchorDistances(r: Raster, vertices: Point[]) {
  const cached = r.fields.get(vertices);
  if (cached) return cached;
  const { w, h, water } = r;
  const cells: number[] = [];
  const path = curve(vertices);
  for (const [j, b] of path.entries()) {
    const a = path[j - 1] ?? b,
      steps = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * w, (b[1] - a[1]) * h) * 2));
    for (let k = 0; k <= steps; k++) {
      const p: Point = [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps];
      const i = r.index(p);
      if (!water[i]) continue;
      if ((vertices.length === 1 || r.shore[i]! <= 1) && shoreCrossing(r.rings, p, r.point(i))) continue;
      cells.push(i);
    }
  }
  // A valid click in the outer half of a shoreline pixel can round
  // to land. Use the closest neighboring wet sample in that case.
  if (!cells.length) {
    const p = vertices[0]!,
      center = r.index(p);
    let closest = Infinity,
      candidate = -1;
    for (const dy of [-1, 0, 1])
      for (const dx of [-1, 0, 1]) {
        const i = center + dy * r.stride + dx;
        if (!r.water[i]) continue;
        const sample = r.point(i);
        if (shoreCrossing(r.rings, p, sample)) continue;
        const [x, y] = sample;
        const delta = Math.hypot((p[0] - x) * w, (p[1] - y) * h);
        if (delta < closest) {
          closest = delta;
          candidate = i;
        }
      }
    if (candidate >= 0) cells.push(candidate);
  }
  const distances = r.distance(cells);
  if (r.fields.size >= 24) r.fields.delete(r.fields.keys().next().value!);
  r.fields.set(vertices, distances);
  return distances;
}

// Each anchor tapers to zero at the shore. Inverse-square weights combine
// these profiles, with a smoothstep easing at each end of the slope.
export function surface(r: Raster, d: LakeSculpt) {
  const { w, h, stride, n, water, shore } = r;
  const sum = new Float64Array(n),
    weights = new Float64Array(n);
  const slope = 2 ** (-d.slope * 2);
  const texture = new Float32Array(n);
  const scaleX = Math.min(1, r.aspect) / w,
    scaleY = Math.min(1, 1 / r.aspect) / h;
  for (let i = 0; i < n; i++)
    if (water[i]) {
      const x = ((i % stride) - 0.5) * scaleX,
        y = (Math.floor(i / stride) - 0.5) * scaleY;
      texture[i] =
        1 +
        d.variation *
          0.25 *
          (Math.sin(25 * x + 13 * y) * Math.cos(19 * y - 9 * x) + 0.45 * Math.sin(47 * y - 31 * x));
    }
  for (const anchor of d.anchors) {
    const distances = anchorDistances(r, anchor.path);
    const spread = (anchor.radius || 0.25) / 0.25;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(distances[i])) continue;
      const dist = distances[i]! / spread,
        weight = 1 / (0.000000001 + dist * dist);
      const t = shore[i]! / (shore[i]! + dist * slope * texture[i]!);
      weights[i] = weights[i]! + weight;
      sum[i] = sum[i]! + weight * anchor.depth * t * t * (3 - 2 * t);
    }
  }
  const values = new Float32Array(w * h).fill(NaN);
  let deepest = 0,
    maxShore = 1;
  for (const v of shore) maxShore = Math.max(maxShore, v);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y + 1) * stride + x + 1;
      if (!water[i]) continue;
      const v = weights[i] ? sum[i]! / weights[i]! : (d.maximum * shore[i]!) / maxShore;
      deepest = Math.max(deepest, v);
      values[y * w + x] = v;
    }
  const grid: ChartGridV1 = {
    bounds: r.bounds,
    width: w,
    height: h,
    method: "sculpt",
    depthsDm: encodeChartDepths(values),
  };
  const automaticCenters = r.centers.filter(i => !weights[i]).map(r.point);
  return { grid, values, deepest, automatic: automaticCenters.length > 0, automaticCenters };
}
