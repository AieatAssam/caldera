import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { COLOR, GRASS } from '../src/render/palette';
import { VERTEX_BYTES, meshChunks, meshRegion, sceneOf, WorldMesher } from '../src/render/mesh';
import { generateLevel } from '../src/game/procgen';
import { Game } from '../src/game/game';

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

  it('ROCK at y=0 draws no underside', () => {
    const w = new World(16, 16, 16, 1);
    w.set(5, 0, 5, Mat.ROCK);
    const m = meshRegion(w, 0, 0, 0);
    expect(faces(m.opaque)).toBe(5);
    expect(verts(m.opaque).some((v) => v.n === 3)).toBe(false);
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

  it('LAVA is emissive 255, ROCK 0, burning WOOD (meta 40) 160, idle WOOD 0', () => {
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
    expect(verts(meshRegion(wood, 0, 0, 0).opaque).every((v) => v.e === 160)).toBe(true);

    const idle = new World(16, 16, 16, 1);
    idle.set(5, 5, 5, Mat.WOOD, 0);
    expect(verts(meshRegion(idle, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(idle, 0, 0, 0).opaque).every((v) => v.e === 0)).toBe(true);
  });

  it('burning LEAF (meta > 0) is emissive 160 like burning WOOD; unlit LEAF is 0', () => {
    const burning = new World(16, 16, 16, 1);
    burning.set(5, 5, 5, Mat.LEAF, 40);
    expect(verts(meshRegion(burning, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(burning, 0, 0, 0).opaque).every((v) => v.e === 160)).toBe(true);

    const unlit = new World(16, 16, 16, 1);
    unlit.set(5, 5, 5, Mat.LEAF, 0);
    expect(verts(meshRegion(unlit, 0, 0, 0).opaque).length).toBeGreaterThan(0);
    expect(verts(meshRegion(unlit, 0, 0, 0).opaque).every((v) => v.e === 0)).toBe(true);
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

describe('WorldMesher', () => {
  it('first update returns every region; no change returns none; edits dirty the right regions', () => {
    const w = new World(32, 32, 32, 1);
    const m = new WorldMesher(w);
    expect([m.nx, m.ny, m.nz]).toEqual([2, 2, 2]);
    expect(m.update()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(m.update()).toEqual([]);

    w.set(3, 3, 3, Mat.ROCK);
    expect(m.update()).toEqual([0]);
    expect(faces(m.meshes[0].opaque)).toBe(6);

    // x=15 borders x=16: regions (rx 0, ry 1, rz 0) = 4 and (rx 1, ry 1, rz 0) = 5.
    w.set(15, 20, 5, Mat.ROCK);
    expect(m.update()).toEqual([4, 5]);
  });

  it('a meta-only change dirties the region', () => {
    const w = new World(32, 32, 32, 1);
    const m = new WorldMesher(w);
    m.update();
    w.set(20, 2, 20, Mat.WOOD, 0);
    expect(m.update()).toEqual([3]);
    expect(m.update()).toEqual([]);
    w.set(20, 2, 20, Mat.WOOD, 40);
    expect(m.update()).toEqual([3]);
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
    const scene = sceneOf(g.world, g.buildings);
    const stale: number[] = [];
    for (let r = 0; r < m.meshes.length; r++) {
      const rx = r % m.nx;
      const rz = Math.floor(r / m.nx) % m.nz;
      const ry = Math.floor(r / (m.nx * m.nz));
      const fresh = meshRegion(g.world, rx, ry, rz, scene);
      const same =
        fresh.opaque.length === m.meshes[r].opaque.length &&
        fresh.translucent.length === m.meshes[r].translucent.length &&
        fresh.opaque.every((v, i) => v === m.meshes[r].opaque[i]) &&
        fresh.translucent.every((v, i) => v === m.meshes[r].translucent[i]);
      if (!same) stale.push(r);
    }
    expect(stale).toEqual([]);
  }, 60_000);
});
