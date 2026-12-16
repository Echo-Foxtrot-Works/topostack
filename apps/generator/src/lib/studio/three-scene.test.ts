import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GeometryIRV1 } from "@topostack/core";
import { addGapShadow, airspaceBody, airspaceRods, type CachedAirspaceBody, addStacked, appendPolyline, applyExploded, batchSegments, boundsOverlap, disposeContent, disposeLayerCache, layerEdgeTexture, layerGrainTexture, layerKey, makePlyEdgeTexture, PLY_EDGE_TILE_MM, plyCharVariation, plyCount, polygonBounds, SHADOW_ONLY_LAYER, waterStainBands, waterStainMask, woodFacePixels, type CachedLayer, type LineBatch } from "$lib/studio/three-scene";

type Layer = GeometryIRV1["layers"][number];
const square = (size: number) => [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }];
const layer = (size = 10, thickness = 3) => ({ index: 2, materialThicknessMm: thickness, polygons: [{ outer: square(size), holes: [square(2)] }] }) as unknown as Layer;

describe("layerKey", () => {
  it("matches for an equal body in a fresh object graph", () => {
    expect(layerKey(layer())).toBe(layerKey(structuredClone(layer())));
  });

  it("changes when the outline, a hole, or the thickness changes", () => {
    const base = layerKey(layer());
    expect(layerKey(layer(10.01))).not.toBe(base);
    expect(layerKey(layer(10, 6))).not.toBe(base);
    const moved = layer();
    moved.polygons[0]!.holes[0]![1] = { x: 2.5, y: 0 };
    expect(layerKey(moved)).not.toBe(base);
  });
});

describe("airspace body cache", () => {
  it("reuses a cloned body, replaces scene materials, and disposes removed bodies", () => {
    const cache = new Map<string, CachedAirspaceBody>();
    const piece = { id: "A1-1", tint: "clear" as const, sectorIds: ["sector"], polygons: layer().polygons };
    const material = new THREE.MeshStandardMaterial();
    const meshes = airspaceBody(cache, piece, 3, material);
    const geometry = meshes[0]!.geometry;
    const dispose = vi.spyOn(geometry, "dispose");
    const content = new THREE.Group();
    content.add(...meshes);
    disposeContent(content, [material], new Set(meshes));
    expect(dispose).not.toHaveBeenCalled();
    const nextMaterial = new THREE.MeshStandardMaterial();
    expect(airspaceBody(cache, structuredClone(piece), 3, nextMaterial)).toBe(meshes);
    expect(meshes[0]!.material).toBe(nextMaterial);
    content.add(...meshes);
    disposeContent(content, [nextMaterial]);
    expect(dispose).toHaveBeenCalledOnce();
    expect(airspaceBody(cache, piece, 4, new THREE.MeshStandardMaterial())[0]!.geometry).not.toBe(geometry);
  });
});

describe("airspace draw calls", () => {
  it("extrudes every outline of a piece into one body", () => {
    const piece = { id: "A1-1", tint: "blue" as const, sectorIds: ["sector"], polygons: [{ outer: square(4), holes: [] }, { outer: square(4).map(({ x, y }) => ({ x: x + 10, y })), holes: [] }] };
    const meshes = airspaceBody(new Map(), piece, 3, new THREE.MeshStandardMaterial());
    expect(meshes).toHaveLength(1);
    meshes[0]!.geometry.computeBoundingBox();
    expect(meshes[0]!.geometry.boundingBox!.max.x).toBeCloseTo(14);
  });

  it("instances rods per stack position, each at its foot and length", () => {
    const segment = (headPieceId: string, bottomMm: number, topMm: number) => ({ headPieceId, bottomMm, topMm });
    const stack = {
      rod: { shape: "round", sizeMm: 4 },
      columns: [
        { point: { x: 10, y: 20 }, segments: [segment("A1-1", 3, 30), segment("A2-1", 33, 60), segment("A2-1", 60, 60)] },
        { point: { x: -5, y: 0 }, segments: [segment("A1-1", 6, 30)] },
      ],
    } as unknown as Parameters<typeof airspaceRods>[0];
    const rods = airspaceRods(stack, (id) => (id === "A1-1" ? 12 : 13), new THREE.MeshStandardMaterial());
    expect(rods.map(({ stackIndex, mesh }) => [stackIndex, mesh.count])).toEqual([[12, 2], [13, 1]]);
    const matrix = new THREE.Matrix4();
    rods[0]!.mesh.getMatrixAt(0, matrix);
    const bounds = new THREE.Box3().setFromBufferAttribute(rods[0]!.mesh.geometry.getAttribute("position") as THREE.BufferAttribute).applyMatrix4(matrix);
    expect(bounds.min.toArray().map((value) => Math.round(value * 1000) / 1000)).toEqual([8, 18, 3]);
    expect(bounds.max.toArray().map((value) => Math.round(value * 1000) / 1000)).toEqual([12, 22, 30]);
    expect(rods.every(({ mesh }) => mesh.castShadow)).toBe(true);
  });
});

describe("line batches", () => {
  it("adds segment pairs with dash distances that restart for each polyline", () => {
    const batch: LineBatch = { positions: [], distances: [] };
    appendPolyline(batch, [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }]);
    appendPolyline(batch, [{ x: 1, y: 1 }, { x: 1, y: 2 }]);
    expect(batch.positions).toEqual([0, 0, 0, 3, 4, 0, 3, 4, 0, 3, 10, 0, 1, 1, 0, 1, 2, 0]);
    expect(batch.distances).toEqual([0, 5, 5, 11, 0, 1]);
    const segments = batchSegments(batch, new THREE.LineDashedMaterial());
    expect(segments.geometry.getAttribute("position").count).toBe(6);
    expect(segments.geometry.getAttribute("lineDistance").count).toBe(6);
  });

  it("leaves out dash distances for solid lines", () => {
    const batch: LineBatch = { positions: [] };
    appendPolyline(batch, [{ x: 0, y: 0 }, { x: 1, y: 0 }]);
    expect(batchSegments(batch, new THREE.LineBasicMaterial()).geometry.getAttribute("lineDistance")).toBeUndefined();
  });
});

describe("stacking", () => {
  it("spreads stacked objects by layer and returns them to their base height", () => {
    const content = new THREE.Group();
    const bottom = new THREE.Object3D();
    const third = new THREE.Object3D();
    addStacked(content, bottom, 0, 0);
    addStacked(content, third, 2, 6);
    applyExploded(content, 1);
    expect([bottom.position.z, third.position.z]).toEqual([0, 32]);
    applyExploded(content, 0);
    expect([bottom.position.z, third.position.z]).toEqual([0, 6]);
  });

  it("fills the gap under each raised sheet with a body only the shadow pass sees", () => {
    const content = new THREE.Group();
    const sheet = (layerIndex: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 3).translate(0, 0, 1.5));
      addStacked(content, mesh, layerIndex, layerIndex * 3);
      return { mesh, gapShadow: addGapShadow(mesh, 3, new THREE.MeshBasicMaterial()) };
    };
    const bottom = sheet(0), second = sheet(1);
    expect(second.gapShadow.geometry).toBe(second.mesh.geometry);
    expect(second.gapShadow.castShadow).toBe(true);
    expect(second.gapShadow.layers.isEnabled(0)).toBe(false);
    expect(second.gapShadow.layers.isEnabled(SHADOW_ONLY_LAYER)).toBe(true);
    applyExploded(content, 0.5);
    // 6.5 mm of gap: the body spans from the sheet's underside down to the top of the one below.
    expect(second.gapShadow.visible).toBe(true);
    expect(second.gapShadow.position.z).toBeCloseTo(-6.5);
    expect(second.gapShadow.scale.z).toBeCloseTo(6.5 / 3);
    second.mesh.updateMatrixWorld(true);
    const span = new THREE.Box3().setFromObject(second.gapShadow);
    expect(span.min.z).toBeCloseTo(3); expect(span.max.z).toBeCloseTo(9.5);
    expect(bottom.gapShadow.visible).toBe(false);
    applyExploded(content, 0);
    expect(second.gapShadow.visible).toBe(false);
  });
});

describe("layerGrainTexture", () => {
  it("turns the grain the same way for a layer every time, and differently between layers", () => {
    const base = new THREE.CanvasTexture({ width: 1, height: 1 } as unknown as HTMLCanvasElement);
    const first = layerGrainTexture(base, 3);
    expect(layerGrainTexture(base, 3).rotation).toBe(first.rotation);
    expect(layerGrainTexture(base, 4).rotation).not.toBe(first.rotation);
    expect(first.rotation).toBeGreaterThanOrEqual(0);
    expect(first.rotation).toBeLessThan(Math.PI * 2);
  });
});

describe("woodFacePixels", () => {
  // The full tile: rings need their real spacing for a seam to stand out.
  const pixels = woodFacePixels(), width = 1024, height = 512;
  const luma = (x: number, y: number) => { const index = (y * width + x) * 4; return pixels[index]! + pixels[index + 1]! + pixels[index + 2]!; };

  it("is the same every time, opaque and wood-toned", () => {
    expect(pixels).toHaveLength(width * height * 4);
    const again = woodFacePixels(width, height);
    let changed = 0, off = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (again[index] !== pixels[index] || again[index + 1] !== pixels[index + 1] || again[index + 2] !== pixels[index + 2]) changed += 1;
      // Warm everywhere: red over green over blue, never grey or white.
      if (pixels[index + 3] !== 255 || pixels[index]! <= pixels[index + 1]! || pixels[index + 1]! <= pixels[index + 2]!) off += 1;
    }
    expect(changed).toBe(0);
    expect(off).toBe(0);
  });

  it("tiles without a seam in either direction", () => {
    // Average short runs parallel to the edge, as mipmapping does on screen,
    // so fibre speckle cannot hide a seam. Stepping across a tile edge should
    // then change the tone no more than an ordinary step inside the tile.
    const run = 8;
    const across = (count: number, length: number, at: (along: number, position: number) => number) => {
      const blocks = Array.from({ length: count / run }, (_, block) => Array.from({ length }, (_, position) => {
        let sum = 0; for (let along = block * run; along < (block + 1) * run; along += 1) sum += at(along, position); return sum / run;
      }));
      const inside = blocks.flatMap((profile) => profile.slice(1).map((value, index) => Math.abs(value - profile[index]!)));
      const seam = blocks.map((profile) => Math.abs(profile[0]! - profile[length - 1]!));
      return { inside: inside.reduce((a, b) => a + b, 0) / inside.length, seam: seam.reduce((a, b) => a + b, 0) / seam.length };
    };
    const columns = across(height, width, (y, x) => luma(x, y));
    const rows = across(width, height, (x, y) => luma(x, y));
    expect(columns.seam).toBeLessThan(columns.inside * 2);
    expect(rows.seam).toBeLessThan(rows.inside * 2);
  });
});

describe("plywood cut edges", () => {
  // jsdom-free canvas: the texture only needs its drawing calls to exist.
  const stubCanvas = () => {
    const canvas = { width: 0, height: 0, getContext: () => new Proxy({}, { get: (_target, key) => key === "createLinearGradient" ? () => ({ addColorStop() {} }) : () => undefined, set: () => true }) };
    vi.stubGlobal("document", { createElement: () => canvas });
    return canvas;
  };

  it("lays up an odd number of plies, about 1.25 mm each", () => {
    expect([1.5, 3, 4, 6, 9, 12, 18, 30].map(plyCount)).toEqual([3, 3, 3, 5, 7, 9, 13, 13]);
  });

  it("draws one row band per ply across a tile that repeats along the cut", () => {
    try {
      const canvas = stubCanvas();
      const texture = makePlyEdgeTexture(5);
      expect([canvas.width, canvas.height]).toEqual([512, 160]);
      expect(texture.wrapS).toBe(THREE.RepeatWrapping);
      expect(texture.wrapT).toBe(THREE.ClampToEdgeWrapping);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("spans one sheet thickness from bottom to top and shares a canvas per ply count", () => {
    try {
      stubCanvas();
      const bases = new Map<number, THREE.CanvasTexture>();
      const edge = layerEdgeTexture(bases, 3);
      // Side-wall UVs are (x or y, 1 - z) in mm.
      const at = (u: number, z: number) => new THREE.Vector2(u, 1 - z).applyMatrix3((edge.updateMatrix(), edge.matrix));
      expect(at(0, 0).y).toBeCloseTo(0);
      expect(at(0, 3).y).toBeCloseTo(1);
      expect(at(PLY_EDGE_TILE_MM, 1.5).x - at(0, 1.5).x).toBeCloseTo(1);
      // Each layer starts the tile somewhere else along the cut.
      const starts = [0, 1, 2, 3].map((index) => layerEdgeTexture(bases, 3, index).offset.x);
      expect(new Set(starts).size).toBe(4);
      for (const start of starts) { expect(start).toBeGreaterThanOrEqual(0); expect(start).toBeLessThan(1); }
      expect(layerEdgeTexture(bases, 3.2).source).toBe(edge.source);
      expect(layerEdgeTexture(bases, 6).source).not.toBe(edge.source);
      expect([...bases.keys()]).toEqual([3, 5]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lays char over the edge from plan position, seeded per layer, in one shared program", () => {
    const compile = (layerIndex: number) => {
      const material = new THREE.MeshStandardMaterial();
      plyCharVariation(material, layerIndex);
      const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
      return { material, shader };
    };
    const first = compile(0), second = compile(1);
    expect(first.shader.vertexShader).toContain("vCharPlan = position.xy;");
    expect(first.shader.fragmentShader).toContain("diffuseColor.rgb *= mix(1.1, 0.6, charPatch)");
    expect(first.shader.fragmentShader.indexOf("charPatch")).toBeGreaterThan(first.shader.fragmentShader.indexOf("#include <map_fragment>"));
    expect((first.shader.uniforms.charSeed!.value as THREE.Vector2).equals(second.shader.uniforms.charSeed!.value as THREE.Vector2)).toBe(false);
    expect(first.material.customProgramCacheKey()).toBe(second.material.customProgramCacheKey());
  });
});

describe("disposeContent", () => {
  it("frees geometries and resources but only detaches kept objects", () => {
    const content = new THREE.Group();
    const dropped = new THREE.Mesh(new THREE.BufferGeometry());
    const kept = new THREE.Mesh(new THREE.BufferGeometry());
    content.add(dropped, kept);
    const droppedDispose = vi.spyOn(dropped.geometry, "dispose");
    const keptDispose = vi.spyOn(kept.geometry, "dispose");
    const resource = { dispose: vi.fn() };
    const resources = [resource];
    disposeContent(content, resources, new Set([kept]));
    expect(content.children).toHaveLength(0);
    expect(droppedDispose).toHaveBeenCalledOnce();
    expect(keptDispose).not.toHaveBeenCalled();
    expect(resource.dispose).toHaveBeenCalledOnce();
    expect(resources).toHaveLength(0);
  });
});

describe("disposeLayerCache", () => {
  const cached = (key: string): CachedLayer => ({ key, meshes: [], seams: [], resources: [{ dispose: vi.fn() }] });

  it("frees and forgets only the layers a rebuild did not reuse", () => {
    const kept = cached("a");
    const dropped = cached("b");
    const cache = new Map([["a", kept], ["b", dropped]]);
    disposeLayerCache(cache, new Set(["a"]));
    expect([...cache.keys()]).toEqual(["a"]);
    expect(kept.resources[0]!.dispose).not.toHaveBeenCalled();
    expect(dropped.resources[0]!.dispose).toHaveBeenCalledOnce();
    disposeLayerCache(cache);
    expect(cache.size).toBe(0);
    expect(kept.resources[0]!.dispose).toHaveBeenCalledOnce();
  });
});

describe("water stain", () => {
  const lake = (size: number) => [{ outer: square(size), holes: [] }];

  it("stains each sheet under every waterline at or above it", () => {
    const shallow = lake(4), deep = lake(8), filled = lake(6);
    const bands = waterStainBands([
      { layerIndex: 3, polygons: deep },
      { layerIndex: 1, polygons: shallow },
      // An acrylic insert covers this lake entirely: nothing left to stain.
      { layerIndex: 5, polygons: filled, openPolygons: [] },
    ]);
    expect(bands).toEqual([
      { fromLayer: 0, toLayer: 1, polygons: [...deep, ...shallow] },
      { fromLayer: 2, toLayer: 3, polygons: deep },
    ]);
  });

  it("stains only the water an insert leaves open", () => {
    const open = lake(2);
    expect(waterStainBands([{ layerIndex: 2, polygons: lake(9), openPolygons: open }])).toEqual([{ fromLayer: 0, toLayer: 2, polygons: open }]);
  });

  it("skips sheet pieces nowhere near the water", () => {
    const reach = polygonBounds(lake(4));
    expect(reach).toEqual({ minX: 0, minY: 0, maxX: 4, maxY: 4 });
    expect(boundsOverlap(reach, polygonBounds([{ outer: square(1).map(({ x, y }) => ({ x: x + 3.5, y })), holes: [] }]))).toBe(true);
    expect(boundsOverlap(reach, polygonBounds([{ outer: square(1).map(({ x, y }) => ({ x: x + 5, y })), holes: [] }]))).toBe(false);
  });

  it("maps model millimetres onto the mask, with model y running up the canvas", () => {
    const moves: Array<[number, number]> = [];
    const context = { fillRect: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), fill: vi.fn(), moveTo: (x: number, y: number) => moves.push([x, y]), lineTo: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: () => context };
    vi.stubGlobal("document", { createElement: () => canvas });
    try {
      const texture = waterStainMask([{ outer: [{ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 40 }], holes: [] }])!;
      // 20 mm of water plus 1 mm either side, at 4 px/mm.
      expect([canvas.width, canvas.height]).toEqual([88, 88]);
      // The lake's lowest corner lands 1 mm in from the left and bottom.
      expect(moves[0]).toEqual([4, 84]);
      expect(context.fill).toHaveBeenCalledWith("evenodd");
      // UVs are model mm on a top face; the transform puts (9, 19) at the mask's corner.
      const uv = new THREE.Vector2(9, 19).applyMatrix3((texture.updateMatrix(), texture.matrix));
      expect(uv.x).toBeCloseTo(0); expect(uv.y).toBeCloseTo(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
