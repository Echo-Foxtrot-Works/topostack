// Scene pieces of the 3D preview that need no renderer, camera or component state.
import * as THREE from "three";
import { SCORE_BURN_WIDTH_MM, labelLineSegments, type AirspacePieceIR, type AirspaceStackIR, type GeometryIRV1, type PaintRegionIR, type PaintRegionKind, type Point2D, type Polygon2D, type TextStyleV1, type WaterSurfaceIR } from "@topostack/core";

import { LineMaterial, type LineMaterialParameters } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

export function burnMaterial(parameters: LineMaterialParameters): LineMaterial {
  // The stack mirrors map Y. LineMaterial builds its stroke faces in camera
  // space, so their winding does not follow the mirrored object's front face.
  const material = new LineMaterial({ ...parameters, side: THREE.DoubleSide, linewidth: SCORE_BURN_WIDTH_MM, alphaToCoverage: true });
  // Project the physical burn at each segment end. A one-CSS-pixel minimum
  // keeps the street continuous when the fitted model is small on screen.
  material.vertexShader = material.vertexShader.replace("offset *= linewidth;", `
    float clipW = position.y < 0.5 ? clipStart.w : clipEnd.w;
    float pixelsPerMm = 0.5 * resolution.y * projectionMatrix[1][1] / clipW;
    offset *= max(1.0, linewidth * pixelsPerMm);
  `);
  return material;
}

export interface CachedLayer {
  /** Signature of everything the extrusion depends on; a mismatch rebuilds it. */
  key: string;
  meshes: THREE.Mesh[];
  /** Cut lines between the pieces of a split layer, as segment pairs. */
  seams: number[];
  /** Materials and textures only this layer's meshes reference. */
  resources: Array<{ dispose: () => void }>;
}

/**
 * Signature of a layer's extruded body. The worker answers with a structured
 * clone, so every result is a fresh object graph and reference identity can
 * never match: a text-size, line-width or kerf edit re-triangulated all 24
 * layers although their cut polygons had not moved. Hashing coordinates is
 * linear and far cheaper than `ExtrudeGeometry`, so the body is rebuilt only
 * when its shape, thickness or stack position actually changed.
 */
export function layerKey(layer: Pick<GeometryIRV1["layers"][number], "index" | "materialThicknessMm" | "polygons">): string {
  let hash = 0x811c9dc5;
  let vertices = 0;
  const mix = (value: number) => { hash = Math.imul(hash ^ (value | 0), 0x01000193) >>> 0; };
  const mixRing = (ring: Point2D[]) => {
    mix(ring.length);
    vertices += ring.length;
    // 8192 units per mm: finer than any edit a preview can show, and integer
    // mixing avoids a float-to-string per coordinate.
    for (const point of ring) { mix(Math.round(point.x * 8192)); mix(Math.round(point.y * 8192)); }
  };
  for (const polygon of layer.polygons) {
    mix(polygon.holes.length);
    mixRing(polygon.outer);
    for (const hole of polygon.holes) mixRing(hole);
  }
  return `${layer.index}:${layer.materialThicknessMm}:${layer.polygons.length}:${vertices}:${hash}`;
}

/** Extrusions owned by the scene; the cache keeps meshes detached between rebuilds. */
export interface CachedAirspaceBody { key: string; meshes: THREE.Mesh[] }

export function airspaceBodyKey(piece: Pick<AirspacePieceIR, "polygons">, thicknessMm: number): string {
  return layerKey({ index: 0, materialThicknessMm: thicknessMm, polygons: piece.polygons });
}

/** Retain expensive triangulation across worker clones and annotation or tint edits. */
export function airspaceBody(cache: Map<string, CachedAirspaceBody>, piece: AirspacePieceIR, thicknessMm: number, material: THREE.Material): THREE.Mesh[] {
  const key = airspaceBodyKey(piece, thicknessMm);
  let cached = cache.get(piece.id);
  if (!cached || cached.key !== key) {
    // One body per piece, however many outlines it has: each transparent mesh is its own draw call.
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(piece.polygons.map(shapeFromPolygon), { depth: thicknessMm, bevelEnabled: false, curveSegments: 8 }), material);
    mesh.castShadow = false;
    mesh.renderOrder = 2;
    const meshes = [mesh];
    cached = { key, meshes };
    cache.set(piece.id, cached);
  }
  // Shared scene materials are recreated and disposed on each rebuild.
  for (const mesh of cached.meshes) mesh.material = material;
  return cached.meshes;
}

/**
 * Rods as one instanced mesh per stack position they ride with, so a model
 * held by a hundred rods costs a handful of draw calls rather than a hundred.
 * Each instance is a unit rod scaled to its segment and placed at its foot.
 */
export function airspaceRods(stack: Pick<AirspaceStackIR, "columns" | "rod">, stackIndexOf: (pieceId: string) => number, material: THREE.Material): Array<{ mesh: THREE.InstancedMesh; stackIndex: number }> {
  const groups = new Map<number, THREE.Matrix4[]>();
  const { sizeMm, shape } = stack.rod;
  for (const column of stack.columns) {
    for (const segment of column.segments) {
      const length = segment.topMm - segment.bottomMm;
      if (length <= 0) continue;
      const stackIndex = stackIndexOf(segment.headPieceId);
      const matrix = new THREE.Matrix4().makeScale(sizeMm, sizeMm, length).setPosition(column.point.x, column.point.y, segment.bottomMm);
      groups.set(stackIndex, [...(groups.get(stackIndex) ?? []), matrix]);
    }
  }
  return [...groups].map(([stackIndex, matrices]) => {
    // A unit rod standing on z = 0: one millimetre across and tall.
    const unit = shape === "square" ? new THREE.BoxGeometry(1, 1, 1) : new THREE.CylinderGeometry(0.5, 0.5, 1, 16).rotateX(Math.PI / 2);
    const mesh = new THREE.InstancedMesh(unit.translate(0, 0, 0.5), material, matrices.length);
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    return { mesh, stackIndex };
  });
}

interface StackedObject { layerIndex: number; baseZ: number }

// Faces are pushed one depth unit back so coincident engrave/score lines
// resolve in front of them regardless of viewing angle.
export const SURFACE_DEPTH_BIAS = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 } as const;

// Markings ride above the face they annotate by a fraction of the stock
// thickness, so thin material does not collapse them into the surface.
export function markingLift(materialThicknessMm: number): number { return Math.max(materialThicknessMm * 0.04, 0.05); }

export function shapeFromPolygon(polygon: Polygon2D): THREE.Shape {
  const shape = new THREE.Shape();
  polygon.outer.forEach((point, index) => index === 0 ? shape.moveTo(point.x, point.y) : shape.lineTo(point.x, point.y));
  polygon.holes.forEach((hole) => { const path = new THREE.Path(); hole.forEach((point, index) => index === 0 ? path.moveTo(point.x, point.y) : path.lineTo(point.x, point.y)); shape.holes.push(path); });
  return shape;
}

/** Millimetres of sheet face one wood texture covers before it repeats. */
const WOOD_TILE_MM = { along: 180, across: 90 } as const;
const WOOD_TILE_PX = { along: 1024, across: 512 } as const;

// Lattice value noise that wraps every `periodX` by `periodY` cells, so any
// sum of it tiles with no seam.
function latticeHash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263) + Math.imul(seed, 1_442_695_041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177);
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}
function wrappedNoise(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const ix = ((x0 % periodX) + periodX) % periodX, iy = ((y0 % periodY) + periodY) % periodY;
  const jx = (ix + 1) % periodX, jy = (iy + 1) % periodY;
  const top = latticeHash(ix, iy, seed) + (latticeHash(jx, iy, seed) - latticeHash(ix, iy, seed)) * sx;
  const bottom = latticeHash(ix, jy, seed) + (latticeHash(jx, jy, seed) - latticeHash(ix, jy, seed)) * sx;
  return top + (bottom - top) * sy;
}
/** Seamless fractal noise in 0..1 over the unit tile (u, v), `cellsX` by `cellsY` cells at the coarsest octave. */
function tileFbm(u: number, v: number, cellsX: number, cellsY: number, octaves: number, seed: number): number {
  let sum = 0, amplitude = 1, total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    const scale = 2 ** octave;
    sum += amplitude * wrappedNoise(u * cellsX * scale, v * cellsY * scale, cellsX * scale, cellsY * scale, seed + octave * 101);
    total += amplitude; amplitude *= 0.5;
  }
  return sum / total;
}
const smoothstep = (edge0: number, edge1: number, x: number) => { const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1); return t * t * (3 - 2 * t); };

/**
 * RGBA pixels of a rotary-cut birch face veneer, grain running along x. The
 * peeler cuts across growth rings at a shallow angle, so they show as broad,
 * soft, wandering bands that pinch into long ovals where the log was uneven,
 * over fine fibre streaks and a gentle drift in tone. Every term wraps at the
 * tile edges, so the texture repeats without seams. Width and height must be
 * multiples of 4.
 */
export function woodFacePixels(width: number = WOOD_TILE_PX.along, height: number = WOOD_TILE_PX.across): Uint8ClampedArray {
  // The broad figure is smooth, so it is sampled on a grid a quarter of the
  // size and interpolated; only the fibres are worked out per pixel. That
  // keeps a full tile to a few tens of milliseconds on the main thread.
  const coarse = 4;
  const gridX = Math.ceil(width / coarse), gridY = Math.ceil(height / coarse);
  const ringShift = new Float32Array(gridX * gridY), tone = new Float32Array(gridX * gridY), mineral = new Float32Array(gridX * gridY);
  for (let gy = 0; gy < gridY; gy += 1) {
    const v = (gy * coarse) / height;
    for (let gx = 0; gx < gridX; gx += 1) {
      const u = (gx * coarse) / width, cell = gy * gridX + gx;
      // Rings wander slowly along the grain and a little across it.
      ringShift[cell] = (tileFbm(u, v, 3, 2, 3, 11) - 0.5) * 3.4 + (tileFbm(u, v, 9, 5, 2, 29) - 0.5) * 0.45;
      tone[cell] = tileFbm(u, v, 4, 3, 3, 83) - 0.5;
      mineral[cell] = smoothstep(0.62, 0.8, tileFbm(u, v, 2, 7, 3, 97)) * 0.35;
    }
  }
  // Bilinear lookup that wraps, so the coarse fields stay seamless too.
  const sample = (field: Float32Array, x: number, y: number) => {
    const fx = x / coarse, fy = y / coarse;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const x1 = (x0 + 1) % gridX, y1 = (y0 + 1) % gridY;
    const top = field[y0 * gridX + x0]! + (field[y0 * gridX + x1]! - field[y0 * gridX + x0]!) * tx;
    const bottom = field[y1 * gridX + x0]! + (field[y1 * gridX + x1]! - field[y1 * gridX + x0]!) * tx;
    return top + (bottom - top) * ty;
  };
  // Fibres, long along the grain and fine across it, with scattered pores.
  // Too fine to notice repeating, so one small tile of them is reused.
  const detailX = Math.max(1, Math.floor(width / 2)), detailY = Math.max(1, Math.floor(height / 4));
  const detail = new Float32Array(detailX * detailY);
  for (let y = 0; y < detailY; y += 1) {
    for (let x = 0; x < detailX; x += 1) {
      const u = x / detailX, v = y / detailY;
      const fibre = tileFbm(u, v, 20, 40, 2, 47) - 0.5;
      const pore = wrappedNoise(u * 80, v * 64, 80, 64, 61);
      detail[y * detailX + x] = fibre * 0.16 - (pore > 0.9 ? (pore - 0.9) * 0.6 : 0);
    }
  }
  const pixels = new Uint8ClampedArray(width * height * 4);
  // Earlywood, latewood and the occasional darker mineral streak, in sRGB.
  const light = [221, 177, 120], late = [190, 142, 88], streak = [166, 120, 74];
  const rings = 11;
  for (let y = 0; y < height; y += 1) {
    const v = y / height;
    for (let x = 0; x < width; x += 1) {
      const ring = v * rings + sample(ringShift, x, y);
      const phase = ring - Math.floor(ring);
      // Earlywood darkens gradually into latewood, which ends sharply.
      const latewood = smoothstep(0.35, 0.88, phase) * (1 - smoothstep(0.9, 0.99, phase));
      const streakMix = sample(mineral, x, y);
      const shade = 1 + detail[(y % detailY) * detailX + (x % detailX)]! + sample(tone, x, y) * 0.12;
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const wood = light[channel]! + (late[channel]! - light[channel]!) * latewood * 0.55;
        pixels[index + channel] = (wood + (streak[channel]! - wood) * streakMix) * shade;
      }
      pixels[index + 3] = 255;
    }
  }
  return pixels;
}

export function makeWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas"); canvas.width = WOOD_TILE_PX.along; canvas.height = WOOD_TILE_PX.across;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(WOOD_TILE_PX.along, WOOD_TILE_PX.across);
  image.data.set(woodFacePixels());
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  // ExtrudeGeometry gives sheet faces uv = x, y in mm.
  texture.repeat.set(1 / WOOD_TILE_MM.along, 1 / WOOD_TILE_MM.across);
  // Most of the stack is seen at a slant; keep the grain from smearing there.
  texture.anisotropy = 8;
  return texture;
}

/** Millimetres of cut edge one ply texture covers before it repeats. */
export const PLY_EDGE_TILE_MM = 24;

/**
 * Plies in a birch sheet this thick: always odd, about 1.25 mm each, as Baltic
 * birch is laid up (3 mm has 3, 6 mm has 5, 12 mm has 9, 18 mm has 13).
 */
export function plyCount(thicknessMm: number): number {
  const odd = 2 * Math.round((thicknessMm / 1.25 - 1) / 2) + 1;
  return Math.min(Math.max(odd, 3), 13);
}

/**
 * A laser-cut plywood edge, one sheet thick and PLY_EDGE_TILE_MM long. Canvas
 * row 0 is the top of the sheet. Plies alternate between grain running along
 * the cut (lighter, streaked) and end grain (darker, porous), split by dark
 * glue lines. The beam leaves faint near-vertical kerf lines, smoke at the
 * top where it enters and a little at the bottom where it leaves. Everything
 * wraps left to right so the edge tiles. Char is not drawn here: a tile's
 * patches would repeat every PLY_EDGE_TILE_MM, so plyCharVariation lays it
 * over the material instead.
 */
export function makePlyEdgeTexture(plies: number): THREE.CanvasTexture {
  const plyPx = 32;
  const width = 512, height = plies * plyPx;
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d")!;
  const random = mulberry32(plies * 7919);
  const wrapped = (x: number, draw: (x: number) => void) => { draw(x); draw(x - width); draw(x + width); };
  // Real plies are close to even but never ruled: nudge each glue line a little.
  const joints = [0, ...Array.from({ length: plies - 1 }, (_, index) => (index + 1 + (random() - 0.5) * 0.24) * plyPx), height];
  for (let ply = 0; ply < plies; ply += 1) {
    const top = joints[ply]!, depth = joints[ply + 1]! - top;
    const alongCut = ply % 2 === 0;
    context.fillStyle = alongCut ? "#8e6540" : "#684530";
    context.fillRect(0, top, width, depth);
    if (alongCut) {
      // Fibres seen from the side: long, thin, slightly lighter or darker streaks.
      for (let streak = 0; streak < depth * 1.8; streak += 1) {
        const y = top + 1 + random() * (depth - 2), length = 40 + random() * 180;
        context.strokeStyle = random() < 0.55 ? `rgba(58,34,18,${0.08 + random() * 0.14})` : `rgba(196,150,100,${0.06 + random() * 0.1})`;
        context.lineWidth = 0.6 + random() * 1.1;
        wrapped(random() * width, (x) => { context.beginPath(); context.moveTo(x, y); context.lineTo(x + length, y + (random() - 0.5) * 1.2); context.stroke(); });
      }
    } else {
      // End grain: the cut crosses the fibres, leaving short dark pores.
      for (let pore = 0; pore < (width * depth) / 36; pore += 1) {
        const x = random() * width, y = top + 1 + random() * (depth - 2);
        context.fillStyle = random() < 0.7 ? `rgba(40,22,11,${0.14 + random() * 0.22})` : `rgba(170,122,78,${0.1 + random() * 0.12})`;
        context.fillRect(x, y, 0.8 + random() * 1.4, 1 + random() * 2.4);
      }
    }
  }
  // Glue lines: thin, dark, and gently wavy with whole periods across the tile.
  context.strokeStyle = "rgba(34,19,10,0.9)";
  for (let joint = 1; joint < plies; joint += 1) {
    const y = joints[joint]!, periods = 1 + Math.floor(random() * 3), phase = random() * Math.PI * 2, swing = 0.4 + random() * 0.6;
    context.lineWidth = 1.4 + random() * 0.8;
    context.beginPath();
    for (let x = 0; x <= width; x += 8) {
      const offset = y + Math.sin((x / width) * periods * Math.PI * 2 + phase) * swing;
      if (x === 0) context.moveTo(x, offset); else context.lineTo(x, offset);
    }
    context.stroke();
  }
  // Kerf lines the beam drags down the cut face.
  for (let line = 0; line < 90; line += 1) {
    const drift = (random() - 0.5) * 10;
    context.strokeStyle = random() < 0.8 ? `rgba(30,17,9,${0.05 + random() * 0.12})` : `rgba(210,170,120,${0.04 + random() * 0.06})`;
    context.lineWidth = 0.7 + random() * 1.6;
    wrapped(random() * width, (x) => { context.beginPath(); context.moveTo(x, 0); context.lineTo(x + drift, height); context.stroke(); });
  }
  const smoke = context.createLinearGradient(0, 0, 0, height);
  smoke.addColorStop(0, "rgba(20,11,6,0.5)"); smoke.addColorStop(Math.min(0.3, 0.75 / plies), "rgba(20,11,6,0)");
  smoke.addColorStop(1 - Math.min(0.2, 0.45 / plies), "rgba(20,11,6,0)"); smoke.addColorStop(1, "rgba(20,11,6,0.3)");
  context.fillStyle = smoke; context.fillRect(0, 0, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping; texture.wrapT = THREE.ClampToEdgeWrapping;
  // Cut faces are mostly seen at a slant; keep the plies crisp there.
  texture.anisotropy = 8;
  return texture;
}

/**
 * The cut-edge texture for one sheet, from `bases` (one canvas per ply count,
 * owned by the caller). ExtrudeGeometry gives side walls u = x or y and
 * v = 1 - z, all in mm; this maps the sheet's bottom to v 0 and its top to
 * v 1, so a thickness spans the plies exactly once. Each layer starts the
 * tile at its own point along the cut, so kerf lines never line up from one
 * sheet to the next.
 */
export function layerEdgeTexture(bases: Map<number, THREE.CanvasTexture>, thicknessMm: number, layerIndex = 0): THREE.Texture {
  const plies = plyCount(thicknessMm);
  let base = bases.get(plies);
  if (!base) { base = makePlyEdgeTexture(plies); bases.set(plies, base); }
  const edge = base.clone();
  edge.repeat.set(1 / PLY_EDGE_TILE_MM, -1 / thicknessMm);
  edge.offset.set(mulberry32(layerIndex * 104_729 + 17)(), 1 / thicknessMm);
  edge.needsUpdate = true;
  return edge;
}

/** Millimetres across a typical patch of heavier or lighter char along a cut. */
const CHAR_PATCH_MM = 16;

const CHAR_NOISE_GLSL = /* glsl */ `
varying vec2 vCharPlan;
uniform vec2 charSeed;
float charHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float charValue(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(charHash(i), charHash(i + vec2(1.0, 0.0)), u.x), mix(charHash(i + vec2(0.0, 1.0)), charHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float charNoise(vec2 p) {
  float sum = 0.0, amplitude = 0.55;
  for (int octave = 0; octave < 4; octave++) { sum += amplitude * charValue(p); p = p * 2.03 + vec2(17.1, 9.7); amplitude *= 0.5; }
  return sum / 1.0328125;
}
`;

/**
 * Uneven laser char on a cut edge: darker where the head slowed or the wood
 * was denser, lighter where it cut clean. The tone comes from smooth noise
 * over the sheet's plan position, in mm, so it never repeats along a cut, runs
 * through the full thickness as real char does, and differs on every layer.
 */
export function plyCharVariation(material: THREE.MeshStandardMaterial, layerIndex: number): void {
  const random = mulberry32(layerIndex * 7_919 + 3);
  const seed = new THREE.Vector2(random() * 64, random() * 64);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.charSeed = { value: seed };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vCharPlan;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCharPlan = position.xy;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${CHAR_NOISE_GLSL}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
  float charPatch = smoothstep(0.3, 0.72, charNoise(vCharPlan / ${CHAR_PATCH_MM.toFixed(1)} + charSeed));
  float charFleck = charNoise(vCharPlan / ${(CHAR_PATCH_MM / 5).toFixed(1)} + charSeed.yx) - 0.5;
  diffuseColor.rgb *= mix(1.1, 0.6, charPatch) * (1.0 - 0.12 * charFleck);`);
  };
  // Every layer's program is the same; only the seed uniform differs.
  material.customProgramCacheKey = () => "ply-char";
}

/**
 * Empty `content` and free what this rebuild owned. Objects in `kept` are
 * only detached: they are cached layer bodies the next scene reuses, and
 * their materials live in the cache entry rather than in `resources`.
 */
/** A run of sheets that sit under the same set of open water. */
export interface WaterStainBand { fromLayer: number; toLayer: number; polygons: Polygon2D[] }

/**
 * Open water cut in wood is stained, not glazed: every sheet at or below a
 * waterline takes the stain wherever that lake covers it. A sheet sits under
 * every lake whose waterline is at or above it, so the stack splits into
 * bands at each distinct waterline. Water an acrylic insert fills is left
 * out; the acrylic shows it instead.
 */
export function waterStainBands(surfaces: ReadonlyArray<Pick<WaterSurfaceIR, "layerIndex" | "polygons" | "openPolygons">>): WaterStainBand[] {
  const open = surfaces.map((surface) => ({ layerIndex: surface.layerIndex, polygons: surface.openPolygons ?? surface.polygons })).filter((surface) => surface.polygons.length);
  const waterlines = [...new Set(open.map((surface) => surface.layerIndex))].sort((a, b) => a - b);
  return waterlines.map((toLayer, index) => ({
    fromLayer: index ? waterlines[index - 1]! + 1 : 0,
    toLayer,
    polygons: open.filter((surface) => surface.layerIndex >= toLayer).flatMap((surface) => surface.polygons),
  }));
}

/**
 * Painted land per kind: the union of its paint windows on every layer, and
 * the layers that have any. A kind's windows on a layer are where that layer
 * shows its land, so tinting those layers' faces with all of them is exact
 * except for the bleed, which mostly hides under the sheet above.
 */
export function landPaintStains(regions: ReadonlyArray<Pick<PaintRegionIR, "kind" | "layerIndex" | "polygons">>): Array<{ kind: Exclude<PaintRegionKind, "water">; layers: Set<number>; polygons: Polygon2D[] }> {
  const byKind = new Map<Exclude<PaintRegionKind, "water">, { kind: Exclude<PaintRegionKind, "water">; layers: Set<number>; polygons: Polygon2D[] }>();
  for (const region of regions) {
    if (region.kind === "water") continue;
    const entry = byKind.get(region.kind) ?? { kind: region.kind, layers: new Set<number>(), polygons: [] };
    entry.layers.add(region.layerIndex);
    entry.polygons.push(...region.polygons);
    byKind.set(region.kind, entry);
  }
  return [...byKind.values()];
}

export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

export function polygonBounds(polygons: Polygon2D[]): Bounds {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const polygon of polygons) for (const point of polygon.outer) {
    bounds.minX = Math.min(bounds.minX, point.x); bounds.maxX = Math.max(bounds.maxX, point.x);
    bounds.minY = Math.min(bounds.minY, point.y); bounds.maxY = Math.max(bounds.maxY, point.y);
  }
  return bounds;
}

export function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

// The stain multiplies the lit wood below it, so the grain, shadows and
// layer edges all read through. Strong in blue and weak in red so the result
// on pale stock lands on blue rather than the grey a mid blue gives.
const STAIN_COLOR = "#4f86e6";
// Mask resolution: fine enough that the stain edge hides under the wall of
// the sheet above, capped so a large model stays a few megabytes of texture.
const STAIN_PX_PER_MM = 4;
const STAIN_MAX_PX = 2048;

/**
 * A multiply mask over the bounds of `polygons`: stain colour inside them
 * (the water, or one kind of painted land), white (no change) everywhere else. UVs on a top face are its x and
 * y in millimetres, so the texture transform maps those onto the canvas.
 * Undefined where there is no 2D canvas to draw on.
 */
export function waterStainMask(polygons: Polygon2D[], color = STAIN_COLOR): THREE.CanvasTexture | undefined {
  const bounds = polygonBounds(polygons);
  const pad = 1;
  const minX = bounds.minX - pad, minY = bounds.minY - pad;
  const widthMm = bounds.maxX - bounds.minX + pad * 2, heightMm = bounds.maxY - bounds.minY + pad * 2;
  if (!(widthMm > 0 && heightMm > 0)) return undefined;
  const scale = Math.min(STAIN_PX_PER_MM, STAIN_MAX_PX / Math.max(widthMm, heightMm));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.ceil(widthMm * scale)); canvas.height = Math.max(2, Math.ceil(heightMm * scale));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
  // Canvas rows run down, model y runs up: the texture's flipY puts canvas
  // row 0 at v = 1, so drawing y as distance below the top lines them up.
  const trace = (ring: Point2D[]) => ring.forEach((point, index) => {
    const x = (point.x - minX) * scale, y = (minY + heightMm - point.y) * scale;
    if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
  });
  context.fillStyle = color;
  for (const polygon of polygons) {
    context.beginPath();
    trace(polygon.outer); context.closePath();
    for (const hole of polygon.holes) { trace(hole); context.closePath(); }
    context.fill("evenodd");
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.repeat.set(1 / widthMm, 1 / heightMm);
  texture.offset.set(-minX / widthMm, -minY / heightMm);
  return texture;
}

export function disposeContent(content: THREE.Group, resources: Array<{ dispose: () => void }>, kept?: ReadonlySet<THREE.Object3D>): void {
  for (const child of [...content.children]) {
    content.remove(child);
    if (kept?.has(child)) continue;
    child.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Line) object.geometry.dispose();
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
  }
  // Every material and texture a rebuild creates is registered here — including
  // ones no object ended up using (no trails, markers, or water in this
  // geometry) — so the traversal above only has to free geometries.
  for (const resource of resources.splice(0)) resource.dispose();
}

/** Free every cached layer body, or only the ones this rebuild did not reuse. */
export function disposeLayerCache(cache: Map<string, CachedLayer>, reused?: ReadonlySet<string>): void {
  for (const [id, cached] of cache) {
    if (reused?.has(id)) continue;
    // The meshes themselves were geometry-disposed with the rest of `content`.
    for (const resource of cached.resources) resource.dispose();
    cache.delete(id);
  }
}

export interface LineBatch { positions: number[]; distances?: number[] }

/** One polyline as segment pairs, with per-polyline dash distances so dashes restart where a separate Line would. */
export function appendPolyline(batch: LineBatch, points: Point2D[]): void {
  let distance = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index]!, end = points[index + 1]!;
    batch.positions.push(start.x, start.y, 0, end.x, end.y, 0);
    if (batch.distances) {
      batch.distances.push(distance);
      distance += Math.hypot(end.x - start.x, end.y - start.y);
      batch.distances.push(distance);
    }
  }
}

export function batchSegments(batch: LineBatch, material: LineMaterial | THREE.LineBasicMaterial): LineSegments2 | THREE.LineSegments {
  if (material instanceof LineMaterial) {
    const geometry = new LineSegmentsGeometry().setPositions(batch.positions);
    if (batch.distances) {
      const distances = new THREE.InstancedInterleavedBuffer(new Float32Array(batch.distances), 2, 1);
      geometry.setAttribute("instanceDistanceStart", new THREE.InterleavedBufferAttribute(distances, 1, 0));
      geometry.setAttribute("instanceDistanceEnd", new THREE.InterleavedBufferAttribute(distances, 1, 1));
    }
    return new LineSegments2(geometry, material);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(batch.positions, 3));
  if (batch.distances) geometry.setAttribute("lineDistance", new THREE.Float32BufferAttribute(batch.distances, 1));
  return new THREE.LineSegments(geometry, material);
}

// Deterministic per-layer randomness: grain orientation must survive
// geometry rebuilds without visibly re-rolling, so seed from the layer index.
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Each physical layer is cut from its own sheet, so grain direction is
// uniform within a layer but varies between layers.
export function layerGrainTexture(base: THREE.CanvasTexture, layerIndex: number): THREE.Texture {
  const random = mulberry32(layerIndex + 1);
  const grain = base.clone();
  grain.center.set(0.5, 0.5);
  grain.rotation = random() * Math.PI * 2;
  grain.offset.set(random(), random());
  grain.needsUpdate = true;
  return grain;
}
export function appendLabel(batch: LineBatch, label: string, origin: Point2D, rotationRad = 0, textStyle?: TextStyleV1): void {
  for (const segment of labelLineSegments(label, origin, 0, 0, rotationRad, textStyle)) batch.positions.push(segment.start.x, segment.start.y, 0, segment.end.x, segment.end.y, 0);
}

/** The object layer the key light's shadow pass draws and no camera does. */
export const SHADOW_ONLY_LAYER = 1;

/**
 * Hang a shadow-only body under a sheet that fills the gap the exploded view
 * opens beneath it. Without it the key light reaches under each sheet and
 * leaves a thin sunlit sliver along the edge of the cap below, which reads as
 * a bright line; with it the stack shades the way it does when stacked.
 * `applyExploded` sizes it to the gap. It shares the sheet's geometry; give
 * it a material with `shadowSide: THREE.FrontSide`.
 */
export function addGapShadow(sheet: THREE.Mesh, thicknessMm: number, material: THREE.Material): THREE.Mesh {
  const gapShadow = new THREE.Mesh(sheet.geometry, material);
  gapShadow.layers.set(SHADOW_ONLY_LAYER);
  gapShadow.castShadow = true;
  gapShadow.visible = false;
  gapShadow.userData = { gapShadowThicknessMm: thicknessMm };
  sheet.add(gapShadow);
  return gapShadow;
}

// Fast path for the exploded slider: only mesh z-positions move, so a drag
// never tears down or re-extrudes the scene.
export function applyExploded(content: THREE.Group, amount: number): void {
  const layerGap = amount * 13;
  for (const child of content.children) {
    const stacked = child.userData as StackedObject;
    child.position.z = stacked.baseZ + stacked.layerIndex * layerGap;
    for (const gapShadow of child.children) {
      const thicknessMm = (gapShadow.userData as { gapShadowThicknessMm?: number }).gapShadowThicknessMm;
      if (thicknessMm === undefined) continue;
      // The bottom sheet has nothing under it to shade.
      gapShadow.visible = stacked.layerIndex > 0 && layerGap > 0;
      if (!gapShadow.visible) continue;
      gapShadow.position.z = -layerGap;
      gapShadow.scale.z = layerGap / thicknessMm;
    }
  }
}

export function addStacked(content: THREE.Group, object: THREE.Object3D, layerIndex: number, baseZ: number): void {
  object.userData = { layerIndex, baseZ } satisfies StackedObject;
  content.add(object);
}
