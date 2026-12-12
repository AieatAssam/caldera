import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { step } from '../src/sim/sim';
import { COLOR, DRY_GRASS, DRY_GRASS_HEIGHT, GRASS } from '../src/render/palette';
import { LAVA_CRUST } from '../src/sim/reactions';
import { VERTEX_BYTES, meshChunks, meshRegion, refreshScene, sceneOf, WorldMesher } from '../src/render/mesh';
import { generateLevel } from '../src/game/procgen';
import { Game } from '../src/game/game';
import { SHADOW_TAG } from '../src/render/geometry';

const FACE_BYTES = 6 * VERTEX_BYTES;
const NORMALS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

interface V {
  x: number;
  y: number;
  z: number;
  n: number;
  r: number;
  g: number;
  b: number;
  a: number;
  e: number;
}

function verts(bytes: Uint8Array): V[] {
  const out: V[] = [];
  for (let o = 0; o < bytes.length; o += VERTEX_BYTES)
    out.push({
      x: bytes[o],
      y: bytes[o + 1],
      z: bytes[o + 2],
      n: bytes[o + 3],
      r: bytes[o + 4],
      g: bytes[o + 5],
      b: bytes[o + 6],
      a: bytes[o + 7],
      e: bytes[o + 8],
    });
  return out;
}

// Vertices with exact positions (integer part + fraction / 255).
function exact(bytes: Uint8Array): V[] {
  return verts(bytes).map((v, k) => {
    const o = k * VERTEX_BYTES;
    return { ...v, x: v.x + bytes[o + 9] / 255, y: v.y + bytes[o + 10] / 255, z: v.z + bytes[o + 11] / 255 };
  });
}

function faces(bytes: Uint8Array): number {
  return bytes.length / FACE_BYTES;
}

describe('meshRegion faces', () => {
  it('floating ROCK draws 6 opaque faces with corners in its cell', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 5, 5, Mat.ROCK);
    const m = meshRegion(w, 0, 0, 0);
    expect(faces(m.opaque)).toBe(6);
    expect(m.translucent.length).toBe(0);
    const vs = verts(m.opaque);
    for (const v of vs) {
      expect(v.x).toBeGreaterThanOrEqual(5);
      expect(v.x).toBeLessThanOrEqual(6);
      expect(v.y).toBeGreaterThanOrEqual(5);
      expect(v.y).toBeLessThanOrEqual(6);
      expect(v.z).toBeGreaterThanOrEqual(5);
      expect(v.z).toBeLessThanOrEqual(6);
    }
    for (let k = 0; k < 6; k++) expect(vs.filter((v) => v.n === k).length).toBe(6);
  });

  it('a lone ground cell on the floor is a mound: centre at its top, corners at its cluster mean, no underside', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 0, 5, Mat.ROCK);
    const vs = exact(meshRegion(w, 0, 0, 0).opaque);
    expect(vs.some((v) => v.n === 3)).toBe(false);
    expect(vs.some((v) => Math.abs(v.x - 5.5) < 0.01 && v.y === 1 && Math.abs(v.z - 5.5) < 0.01)).toBe(true);
    // Corner (5,5) joins the rock top 1 with three empty columns: one cluster (gap 1 <= 2), mean 0.25.
    const corner = vs.filter((v) => v.x === 5 && v.z === 5);
    expect(corner.length).toBeGreaterThan(0);
    for (const v of corner) expect(v.y).toBeCloseTo(0.25, 2);
  });

  it('two adjacent ROCK cells draw 10 faces', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 5, 5, Mat.ROCK);
    w.set(6, 5, 5, Mat.ROCK);
    expect(faces(meshRegion(w, 0, 0, 0).opaque)).toBe(10);
  });

  it('buried cells contribute nothing: a 3x3x3 rock cube has 54 faces', () => {
    const w = new World(16, 16, 16, 1);
    for (let x = 5; x < 8; x++)
      for (let y = 5; y < 8; y++) for (let z = 5; z < 8; z++) w.set(x, y, z, Mat.ROCK);
    expect(faces(meshRegion(w, 0, 0, 0).opaque)).toBe(54);
  });

  it('ROCK under WATER keeps its top face; water draws 5 faces and none toward rock', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 5, 5, Mat.ROCK);
    w.set(5, 6, 5, Mat.WATER);
    const m = meshRegion(w, 0, 0, 0);
    expect(faces(m.opaque)).toBe(6);
    expect(faces(m.translucent)).toBe(5);
    expect(verts(m.translucent).some((v) => v.n === 3)).toBe(false);
  });

  it('two adjacent WATER cells do not draw the face between them', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 6, 5, Mat.WATER);
    w.set(6, 6, 5, Mat.WATER);
    const m = meshRegion(w, 0, 0, 0);
    expect(faces(m.translucent)).toBe(10);
    expect(m.opaque.length).toBe(0);
  });

  it('a cell on the world edge at x=0 draws its -x face', () => {
    const w = new World(16, 16, 16, 1);
    w.set(0, 5, 5, Mat.ROCK);
    const vs = verts(meshRegion(w, 0, 0, 0).opaque);
    expect(vs.length / 6).toBe(6);
    const minusX = vs.filter((v) => v.n === 1);
    expect(minusX.length).toBe(6);
    expect(minusX.every((v) => v.x === 0)).toBe(true);
  });
});

describe('meshRegion winding and attributes', () => {
  it('every triangle is counter-clockwise seen from its normal', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 5, 5, Mat.ROCK);
    const vs = verts(meshRegion(w, 0, 0, 0).opaque);
    for (let t = 0; t < vs.length; t += 3) {
      const [p0, p1, p2] = [vs[t], vs[t + 1], vs[t + 2]];
      const ax = p1.x - p0.x, ay = p1.y - p0.y, az = p1.z - p0.z;
      const bx = p2.x - p0.x, by = p2.y - p0.y, bz = p2.z - p0.z;
      const cr = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      const [nx, ny, nz] = NORMALS[p0.n];
      expect(cr[0] * nx + cr[1] * ny + cr[2] * nz).toBeGreaterThan(0);
    }
  });

  it('fresh LAVA is emissive 255, ROCK 0, burning WOOD (meta 40, mid burn) 170, idle WOOD 0', () => {
    const lava = new World(16, 16, 16, 1);
    lava.set(5, 5, 5, Mat.LAVA);
    expect(verts(meshRegion(lava, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(lava, 0, 0, 0).opaque).every((v) => v.e === 255)).toBe(true);

    const rock = new World(16, 16, 16, 1);
    rock.set(5, 5, 5, Mat.ROCK);
    expect(verts(meshRegion(rock, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(rock, 0, 0, 0).opaque).every((v) => v.e === 0)).toBe(true);

    const wood = new World(16, 16, 16, 1);
    wood.set(5, 5, 5, Mat.WOOD, 40);
    expect(verts(meshRegion(wood, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(wood, 0, 0, 0).opaque).every((v) => v.e === 170)).toBe(true);

    const idle = new World(16, 16, 16, 1);
    idle.set(5, 5, 5, Mat.WOOD, 0);
    expect(verts(meshRegion(idle, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(idle, 0, 0, 0).opaque).every((v) => v.e === 0)).toBe(true);
  });

  it('burning LEAF (meta 40, just lit) is emissive 185; unlit LEAF is 0', () => {
    const burning = new World(16, 16, 16, 1);
    burning.set(5, 5, 5, Mat.LEAF, 40);
    expect(verts(meshRegion(burning, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(burning, 0, 0, 0).opaque).every((v) => v.e === 185)).toBe(true);

    const unlit = new World(16, 16, 16, 1);
    unlit.set(5, 5, 5, Mat.LEAF, 0);
    expect(verts(meshRegion(unlit, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(unlit, 0, 0, 0).opaque).every((v) => v.e === 0)).toBe(true);
  });

  it('lava cools with its age: white-yellow and emissive 255 at the vent, deep red and 200 once crusted', () => {
    const colourAt = (meta: number): { rgb: number[]; e: number } => {
      const w = new World(16, 16, 16, 1);
      w.set(5, 5, 5, Mat.LAVA, meta);
      const vs = verts(meshRegion(w, 0, 0, 0).opaque);
      return { rgb: [vs[0].r, vs[0].g, vs[0].b], e: vs[0].e };
    };
    const fresh = colourAt(0);
    const crusted = colourAt(LAVA_CRUST);
    expect(fresh.e).toBe(255);
    expect(crusted.e).toBe(200);
    expect(fresh.rgb[1]).toBeGreaterThan(170); // white-yellow
    expect(crusted.rgb[1]).toBeLessThan(40); // deep red
    expect(colourAt(40).rgb[1]).toBeLessThan(fresh.rgb[1]);
    expect(colourAt(40).rgb[1]).toBeGreaterThan(crusted.rgb[1]);
  });

  it('burning wood chars from orange glow to black as its fuel runs out', () => {
    const lumaAt = (meta: number): number => {
      const w = new World(16, 16, 16, 1);
      w.set(5, 5, 5, Mat.WOOD, meta);
      const vs = verts(meshRegion(w, 0, 0, 0).opaque);
      return vs[0].r + vs[0].g + vs[0].b;
    };
    expect(lumaAt(90)).toBeGreaterThan(lumaAt(45));
    expect(lumaAt(45)).toBeGreaterThan(lumaAt(5));
    expect(lumaAt(5)).toBeLessThan(120);
  });

  it('ground under a burning cell is scorched, and stays scorched after the fire is out', () => {
    const w = new World(16, 16, 16, 1);
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) w.set(x, 0, z, Mat.SOIL);
    const m = new WorldMesher(w);
    m.update();
    const before = m.meshes.flatMap((r) => Array.from(r.opaque));
    w.set(8, 1, 8, Mat.LEAF, 6);
    w.set(8, 1, 8, Mat.AIR);
    m.update();
    expect(m.scorched[8 + 8 * 16]).toBe(0); // never seen burning: the burn and the end fell in the same update
    w.set(8, 1, 8, Mat.LEAF, 6);
    m.update();
    w.set(8, 1, 8, Mat.AIR);
    m.update();
    expect(m.scorched[8 + 8 * 16]).toBe(1);
    expect(m.scorched[2 + 2 * 16]).toBe(0);
    expect(m.meshes.flatMap((r) => Array.from(r.opaque))).not.toEqual(before);
  });

  it('translucent alpha comes from the palette', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 5, 5, Mat.WATER);
    const vs = verts(meshRegion(w, 0, 0, 0).translucent);
    expect(vs.length).toBeGreaterThan(0);
    expect(vs.every((v) => v.a === 150)).toBe(true);
  });

  it('colour jitter is deterministic and stays within 90..100% of the palette colour', () => {
    const w = new World(16, 16, 16, 1);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 5, z, Mat.ROCK);
    const a = meshRegion(w, 0, 0, 0);
    const b = meshRegion(w, 0, 0, 0);
    expect(a.opaque).toEqual(b.opaque);

    const [R, G, B] = COLOR[Mat.ROCK];
    const vs = verts(a.opaque);
    for (const v of vs) {
      expect(v.r).toBeGreaterThanOrEqual(Math.floor(R * 0.9));
      expect(v.r).toBeLessThanOrEqual(R);
      expect(v.g).toBeGreaterThanOrEqual(Math.floor(G * 0.9));
      expect(v.g).toBeLessThanOrEqual(G);
      expect(v.b).toBeGreaterThanOrEqual(Math.floor(B * 0.9));
      expect(v.b).toBeLessThanOrEqual(B);
    }
    expect(new Set(vs.map((v) => v.r)).size).toBeGreaterThan(1);
  });
});

describe('grass on exposed soil', () => {
  const inRange = (v: V, C: readonly number[]): boolean =>
    v.r >= Math.floor(C[0] * 0.9) && v.r <= C[0] &&
    v.g >= Math.floor(C[1] * 0.9) && v.g <= C[1] &&
    v.b >= Math.floor(C[2] * 0.9) && v.b <= C[2];

  it('exposed SOIL: top face is grass, side faces stay soil', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 5, 5, Mat.SOIL);
    const vs = verts(meshRegion(w, 0, 0, 0).opaque);
    const tops = vs.filter((v) => v.n === 2);
    expect(tops.length).toBe(6);
    expect(tops.every((v) => inRange(v, GRASS))).toBe(true);
    const sides = vs.filter((v) => v.n === 0 || v.n === 1 || v.n === 4 || v.n === 5);
    expect(sides.length).toBe(24);
    expect(sides.every((v) => inRange(v, COLOR[Mat.SOIL]))).toBe(true);
  });

  it('SOIL with ROCK or WATER directly above has no green face', () => {
    const rock = new World(16, 16, 16, 1);
    rock.set(5, 5, 5, Mat.SOIL);
    rock.set(5, 6, 5, Mat.ROCK);
    const rockVs = verts(meshRegion(rock, 0, 0, 0).opaque);
    expect(rockVs.some((v) => v.n === 2 && inRange(v, GRASS))).toBe(false);

    const water = new World(16, 16, 16, 1);
    water.set(5, 5, 5, Mat.SOIL);
    water.set(5, 6, 5, Mat.WATER);
    const m = meshRegion(water, 0, 0, 0);
    const soilTop = verts(m.opaque).filter((v) => v.n === 2 && v.y === 6);
    expect(soilTop.length).toBe(6);
    expect(soilTop.every((v) => inRange(v, COLOR[Mat.SOIL]))).toBe(true);
    expect(verts(m.translucent).some((v) => inRange(v, GRASS))).toBe(false);
  });
});

describe('hazard surfaces', () => {
  it('LEAF lying on soil is a straw slab DRY_GRASS_HEIGHT high; LEAF in the air is a full canopy cube', () => {
    const grass = new World(16, 16, 16, 1);
    grass.set(5, 0, 5, Mat.SOIL);
    grass.set(5, 1, 5, Mat.LEAF);
    const slab = exact(meshRegion(grass, 0, 0, 0).opaque).filter((v) => v.x >= 5 && v.x <= 6 && v.z >= 5 && v.z <= 6 && v.y > 1);
    expect(slab.length).toBeGreaterThan(0);
    expect(Math.max(...slab.map((v) => v.y))).toBeCloseTo(1 + DRY_GRASS_HEIGHT, 1);
    const top = slab.filter((v) => v.n === 2);
    expect(top.length).toBe(6);
    // Colour jitter keeps each channel within 90..100 % of the palette value.
    const near = (v: V): boolean => [v.r, v.g, v.b].every((c, k) => c <= DRY_GRASS[k] && c >= Math.floor(DRY_GRASS[k] * 0.9));
    expect(top.every(near)).toBe(true);

    const canopy = new World(16, 16, 16, 1);
    canopy.set(5, 3, 5, Mat.LEAF);
    const cube = exact(meshRegion(canopy, 0, 0, 0).opaque);
    expect(Math.max(...cube.map((v) => v.y))).toBeCloseTo(4, 2);
  });

  it('LAVA on ground is a glowing surface that shares its corners with the ground around it', () => {
    const w = new World(16, 16, 16, 1);
    for (let x = 4; x <= 6; x++) for (let z = 4; z <= 6; z++) w.set(x, 0, z, Mat.SOIL);
    w.set(5, 1, 5, Mat.LAVA);
    const vs = exact(meshRegion(w, 0, 0, 0).opaque).filter((v) => v.e === 255);
    expect(vs.length).toBeGreaterThan(0);
    // The lava column's centre sits at its top; its corners are averaged with the lower soil beside it, so the sheet
    // slopes into the ground instead of standing as a flat-topped cube.
    expect(Math.max(...vs.map((v) => v.y))).toBeCloseTo(2, 2);
    expect(Math.min(...vs.map((v) => v.y))).toBeLessThan(1.99);
  });
});

describe('WorldMesher', () => {
  it('first update returns every region; no change returns none; an edit above the ground dirties only its cell and neighbours', () => {
    const w = new World(32, 32, 32, 1);
    const m = new WorldMesher(w);
    expect([m.nx, m.ny, m.nz]).toEqual([2, 2, 2]);
    expect(m.update()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(m.update()).toEqual([]);

    // Air above the ground: the cell and its six neighbours are all in region 0 (ry 0, rz 0, rx 0).
    w.set(3, 3, 3, Mat.ROCK);
    expect(m.update()).toEqual([0]);
    expect(faces(m.meshes[0].opaque)).toBe(6);

    // Cell (15,20,5) is in region 4 (ry 1); its neighbour at x=16 is in region 5.
    w.set(15, 20, 5, Mat.ROCK);
    expect(m.update()).toEqual([4, 5]);
  });

  it('a meta change dirties its region only when the glow changes', () => {
    const w = new World(32, 32, 32, 1);
    const m = new WorldMesher(w);
    m.update();
    w.set(20, 2, 20, Mat.WOOD, 0);
    expect(m.update()).toEqual([3]);
    expect(m.update()).toEqual([]);
    w.set(20, 2, 20, Mat.WOOD, 40);
    expect(m.update()).toEqual([3]);
    // A burn countdown that stays above zero draws the same glow: no remesh.
    w.set(20, 2, 20, Mat.WOOD, 39);
    expect(m.update()).toEqual([]);
    w.set(20, 2, 20, Mat.WOOD, 0);
    expect(m.update()).toEqual([3]);
  });

  it('digging and filling at a region border matches a fresh mesh', () => {
    const g = new Game(generateLevel(1));
    const w = g.world;
    const m = new WorldMesher(w, g.buildings);
    m.update();
    let z = 0;
    while (sceneOf(w).ground[16 + z * w.w] <= 7) z++;
    const top = sceneOf(w).ground[16 + z * w.w] - 1;
    const edits: [number, number, number, number][] = [
      [16, top, z, Mat.AIR], // a one-deep pit on the border
      [15, top + 1, z, Mat.SOIL], // a one-high berm beside it
      [15, top + 2, z, Mat.SOIL], // now two high: a cut
      [16, top - 1, z, Mat.AIR], // the pit two deep
    ];
    for (const [x, y, zz, mat] of edits) {
      w.set(x, y, zz, mat);
      m.update();
      expect(stale(m, w, g.buildings)).toEqual([]);
    }
  });
});

describe('meshChunks', () => {
  it('a chunk of 2 cells yields 12 faces at the right positions', () => {
    const w = new World(16, 16, 16, 1);
    w.chunks.push({
      cells: Int32Array.of(w.idx(2, 10, 2), w.idx(3, 10, 2)),
      mats: Uint8Array.of(Mat.ROCK, Mat.ROCK),
    });
    const bytes = meshChunks(w);
    expect(faces(bytes)).toBe(12);
    const vs = verts(bytes);
    expect(Math.min(...vs.map((v) => v.x))).toBe(2);
    expect(Math.max(...vs.map((v) => v.x))).toBe(4);
    expect(Math.min(...vs.map((v) => v.y))).toBe(10);
    expect(Math.max(...vs.map((v) => v.y))).toBe(11);
    expect(Math.min(...vs.map((v) => v.z))).toBe(2);
    expect(Math.max(...vs.map((v) => v.z))).toBe(3);
  });
});

// Regions whose incremental mesh differs from a fresh meshing of the world.
function stale(m: WorldMesher, w: World, buildings: Game['buildings']): number[] {
  const scene = sceneOf(w, buildings);
  scene.scorch.set(m.scorched);
  refreshScene(scene);
  const out: number[] = [];
  for (let r = 0; r < m.meshes.length; r++) {
    const fresh = meshRegion(w, r % m.nx, Math.floor(r / (m.nx * m.nz)), Math.floor(r / m.nx) % m.nz, scene);
    const same =
      fresh.opaque.length === m.meshes[r].opaque.length &&
      fresh.translucent.length === m.meshes[r].translucent.length &&
      fresh.opaque.every((v, i) => v === m.meshes[r].opaque[i]) &&
      fresh.translucent.every((v, i) => v === m.meshes[r].translucent[i]);
    if (!same) out.push(r);
  }
  return out;
}

const GROUND = new Set<number>([Mat.SOIL, Mat.SAND, Mat.ROCK, Mat.ASH, Mat.GRAVEL, Mat.MUD, Mat.ICE, Mat.OBSIDIAN]);

// A generated island with everything but natural ground removed: the cone, coast cliffs, beaches and village slopes.
function bareIsland(seed: number): World {
  const src = generateLevel(seed).world;
  const w = new World(src.w, src.h, src.d, seed);
  for (let i = 0; i < src.cells.length; i++) w.cells[i] = GROUND.has(src.cells[i]) ? src.cells[i] : Mat.AIR;
  return w;
}

// Every opaque vertex of every region, positions as exact multiples of 1/255 (integer part * 255 + fraction).
function allVertices(w: World): { p: number[]; n: number; rgb: string }[] {
  const scene = sceneOf(w);
  const out: { p: number[]; n: number; rgb: string }[] = [];
  const nx = Math.ceil(w.w / 16);
  const ny = Math.ceil(w.h / 16);
  const nz = Math.ceil(w.d / 16);
  for (let ry = 0; ry < ny; ry++)
    for (let rz = 0; rz < nz; rz++)
      for (let rx = 0; rx < nx; rx++) {
        const m = meshRegion(w, rx, ry, rz, scene);
        expect(m.translucent.length).toBe(0);
        const b = m.opaque;
        for (let o = 0; o < b.length; o += VERTEX_BYTES)
          out.push({
            p: [b[o] * 255 + b[o + 9], b[o + 1] * 255 + b[o + 10], b[o + 2] * 255 + b[o + 11]],
            n: b[o + 3],
            rgb: `${b[o + 4]},${b[o + 5]},${b[o + 6]}`,
          });
      }
  return out;
}

describe('ground surface is watertight', () => {
  it('every surface, wall and skirt edge is matched, across region borders, with no gap up a cut', () => {
    const vs = allVertices(bareIsland(1));
    const directed = new Map<string, number>();
    const vertical = new Map<string, [number, number][]>();
    let triangles = 0;
    for (let t = 0; t < vs.length; t += 3) {
      const tri = [vs[t].p, vs[t + 1].p, vs[t + 2].p];
      const a = tri[1].map((c, i) => c - tri[0][i]);
      const b = tri[2].map((c, i) => c - tri[0][i]);
      const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      if (cross.every((c) => c === 0)) continue; // the zero-height end of a wall that tapers out
      triangles++;
      for (let e = 0; e < 3; e++) {
        const p = tri[e];
        const q = tri[(e + 1) % 3];
        if (p[0] === q[0] && p[2] === q[2]) {
          const line = `${p[0]},${p[2]}`;
          const list = vertical.get(line) ?? [];
          list.push([Math.min(p[1], q[1]), Math.max(p[1], q[1])]);
          vertical.set(line, list);
        } else if (p[1] !== 0 || q[1] !== 0) {
          const key = `${p.join(',')}>${q.join(',')}`;
          directed.set(key, (directed.get(key) ?? 0) + 1);
        }
      }
    }
    expect(triangles).toBeGreaterThan(30_000);
    // Each edge is used once each way: two faces meet there with consistent winding, no gap, no T-junction.
    const open: string[] = [];
    for (const [key, n] of directed) {
      const [p, q] = key.split('>');
      if (n !== 1 || directed.get(`${q}>${p}`) !== 1) open.push(key);
    }
    expect(open.slice(0, 5)).toEqual([]);
    // Up a corner line where walls meet, every stretch is covered by an even number of wall edges.
    const gaps: string[] = [];
    for (const [line, spans] of vertical) {
      const ys = [...new Set(spans.flat())].sort((u, v) => u - v);
      for (let k = 0; k + 1 < ys.length; k++) {
        const mid = (ys[k] + ys[k + 1]) / 2;
        const cover = spans.filter(([lo, hi]) => lo < mid && mid < hi).length;
        if (cover % 2 !== 0) gaps.push(`${line} @${mid / 255}`);
      }
    }
    expect(gaps.slice(0, 5)).toEqual([]);
  });

  it('a surface vertex has one colour wherever columns share it, so slopes shade without seams', () => {
    const colours = new Map<string, Set<string>>();
    for (const v of allVertices(bareIsland(1))) {
      if (v.n !== 2) continue;
      const key = v.p.join(',');
      const set = colours.get(key) ?? new Set<string>();
      set.add(v.rgb);
      colours.set(key, set);
    }
    const seams = [...colours].filter(([, set]) => set.size > 1);
    expect(colours.size).toBeGreaterThan(10_000);
    expect(seams.slice(0, 5)).toEqual([]);
  });
});

describe('WorldMesher over a whole eruption', () => {
  it('keeps every region equal to a fresh meshing of the world after 2700 ticks of sim', () => {
    const g = new Game(generateLevel(1));
    g.startPrepare();
    g.startEruption();
    const m = new WorldMesher(g.world, g.buildings);
    m.update();
    for (let t = 1; t <= 2700; t++) {
      g.step();
      if (t % 3 === 0) m.update();
    }
    m.update();
    expect(stale(m, g.world, g.buildings)).toEqual([]);
  }, 60_000);
});

// Every kind of write that can change a drawn cell reaches the mesher through the world's dirty signal.
describe('WorldMesher sees every write site', () => {
  function floored(): World {
    const w = new World(32, 32, 32, 1);
    for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) w.set(x, 0, z, Mat.ROCK);
    return w;
  }

  it('a sand grain falling through the sim swap is remeshed', () => {
    const w = floored();
    w.set(10, 8, 10, Mat.SAND);
    const m = new WorldMesher(w);
    m.update();
    step(w); // the grain falls: a swap
    expect(w.get(10, 8, 10)).toBe(Mat.AIR);
    expect(m.update().length).toBeGreaterThan(0);
    expect(stale(m, w, [])).toEqual([]);
  });

  it('lava cooling against water (a reaction write) is remeshed', () => {
    const w = floored();
    w.set(10, 1, 10, Mat.LAVA);
    w.set(10, 2, 10, Mat.WATER);
    const m = new WorldMesher(w);
    m.update();
    step(w); // the quench is a pending reaction write, applied at the end of the reaction pass
    expect(w.cells.includes(Mat.OBSIDIAN)).toBe(true);
    expect(m.update().length).toBeGreaterThan(0);
    expect(stale(m, w, [])).toEqual([]);
  });

  it('a floating rock column that collapses (structural detach and chunk landing) is remeshed', () => {
    const w = new World(32, 32, 32, 1);
    for (let y = 10; y < 16; y++) w.set(5, y, 5, Mat.ROCK);
    const m = new WorldMesher(w);
    m.update();
    for (let t = 0; t < 120; t++) {
      step(w);
      m.update();
    }
    expect(w.get(5, 12, 5)).toBe(Mat.AIR);
    expect(w.chunks).toEqual([]);
    expect(stale(m, w, [])).toEqual([]);
  });

  it('an idle world costs nothing: no dirty blocks, no regions', () => {
    const w = floored();
    const m = new WorldMesher(w);
    m.update();
    expect(w.dirtyCount).toBe(0);
    expect(m.update()).toEqual([]);
  });
});

// Every vertex of one layer of the world, opaque or translucent, from its region meshes.
function layerVerts(w: World, translucent: boolean): V[] {
  const out: V[] = [];
  const scene = sceneOf(w);
  for (let ry = 0; ry < Math.ceil(w.h / 16); ry++)
    for (let rz = 0; rz < Math.ceil(w.d / 16); rz++)
      for (let rx = 0; rx < Math.ceil(w.w / 16); rx++) {
        const m = meshRegion(w, rx, ry, rz, scene);
        out.push(...verts(translucent ? m.translucent : m.opaque));
      }
  return out;
}

describe('surface flags and tree shadows', () => {
  it('flags only the water-top corners that meet land (the shore), not open sea', () => {
    const w = new World(8, 8, 8, 1);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 0, z, Mat.ROCK);
    for (let x = 0; x < 4; x++) for (let z = 0; z < 8; z++) {
      w.set(x, 1, z, Mat.ROCK);
      w.set(x, 2, z, Mat.ROCK);
    }
    for (let x = 4; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 1, z, Mat.WATER);
    const flagged = layerVerts(w, true).filter((v) => v.n & 128);
    expect(flagged.length).toBeGreaterThan(0);
    // The shore is the water column at x=4 against the land at x=3; corners sit at x=4 only.
    for (const v of flagged) expect(v.x).toBe(4);
  });

  it('flags every corner of mud, and none of the rock beside it', () => {
    const w = new World(8, 8, 8, 1);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 0, z, Mat.ROCK);
    for (let x = 0; x < 4; x++) for (let z = 0; z < 8; z++) w.set(x, 1, z, Mat.MUD);
    for (let x = 4; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 1, z, Mat.ROCK);
    const opaque = layerVerts(w, false);
    const flagged = opaque.filter((v) => v.n & 128);
    expect(flagged.length).toBeGreaterThan(0);
    for (const v of flagged) expect(v.x).toBeLessThanOrEqual(4);
  });

  it('puts a blob shadow under a trunk resting on the ground', () => {
    const w = new World(8, 8, 8, 1);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) {
      w.set(x, 0, z, Mat.ROCK);
      w.set(x, 1, z, Mat.SOIL);
    }
    w.set(2, 2, 2, Mat.WOOD);
    const shadows = layerVerts(w, true).filter((v) => (v.n & 63) === SHADOW_TAG);
    expect(shadows.length).toBeGreaterThan(0);
    for (const v of shadows) {
      expect(v.x).toBeGreaterThanOrEqual(2);
      expect(v.x).toBeLessThanOrEqual(3);
      expect(v.z).toBeGreaterThanOrEqual(2);
      expect(v.z).toBeLessThanOrEqual(3);
    }
  });
});
