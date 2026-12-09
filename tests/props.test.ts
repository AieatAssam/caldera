import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { COLOR } from '../src/render/palette';
import { Geometry, VERTEX_BYTES } from '../src/render/geometry';
import { emitHouse } from '../src/render/houses';
import { meshRegion, sceneOf, WorldMesher } from '../src/render/mesh';
import { villagerBytes } from '../src/render/people';
import { Game, type Building } from '../src/game/game';
import type { BuildingDef, Level } from '../src/game/level';

const FRAC = 255;

// Decodes vertex bytes to float positions and colours. Position = integer part + fraction / 255.
function decode(bytes: Uint8Array): { x: number; y: number; z: number; r: number; g: number; b: number; a: number }[] {
  const out: { x: number; y: number; z: number; r: number; g: number; b: number; a: number }[] = [];
  for (let o = 0; o < bytes.length; o += VERTEX_BYTES)
    out.push({
      x: bytes[o] + bytes[o + 9] / FRAC,
      y: bytes[o + 1] + bytes[o + 10] / FRAC,
      z: bytes[o + 2] + bytes[o + 11] / FRAC,
      r: bytes[o + 4],
      g: bytes[o + 5],
      b: bytes[o + 6],
      a: bytes[o + 7],
    });
  return out;
}

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

function hut(x: number, z: number, w: number, d: number, floor: number): Building {
  const def: BuildingDef = { x, z, w, d, value: 10, residents: 2 };
  return { def, cells: new Int32Array(0), floor, roof: floor + 3, wet: 0, destroyed: false };
}

describe('house model', () => {
  it('has a ridge above its eaves and eave vertices outside the footprint', () => {
    const g = new Geometry();
    emitHouse(g, hut(4, 4, 3, 3, 4), 0);
    const vs = decode(g.bytes());
    const wallTop = 6;
    const top = Math.max(...vs.map((v) => v.y));
    expect(top).toBeGreaterThan(wallTop + 0.5);
    const outside = vs.filter((v) => v.x < 4 || v.x > 7 || v.z < 4 || v.z > 7);
    expect(outside.length).toBeGreaterThan(0);
    expect(Math.min(...vs.map((v) => v.y))).toBeGreaterThan(3.9);
  });

  it('a barn stands taller than a hut and wears a different roof colour', () => {
    const hutGeo = new Geometry();
    emitHouse(hutGeo, hut(4, 4, 3, 3, 4), 0);
    const barnGeo = new Geometry();
    emitHouse(barnGeo, hut(4, 4, 4, 4, 4), 0);
    const hutVs = decode(hutGeo.bytes());
    const barnVs = decode(barnGeo.bytes());
    expect(Math.max(...barnVs.map((v) => v.y))).toBeGreaterThan(Math.max(...hutVs.map((v) => v.y)));
    const roofColours = (vs: typeof hutVs): Set<string> => new Set(vs.filter((v) => v.y > 7).map((v) => `${v.r},${v.g},${v.b}`));
    const hutRoof = roofColours(hutVs);
    expect([...roofColours(barnVs)].some((c) => !hutRoof.has(c))).toBe(true);
  });

  it('a destroyed building emits no house and its WOOD shows in the terrain mesh', () => {
    const w = new World(16, 16, 16, 1);
    fill(w, 0, 0, 0, 15, 2, 15, Mat.ROCK);
    fill(w, 0, 3, 0, 15, 3, 15, Mat.SOIL);
    fill(w, 4, 4, 4, 6, 6, 6, Mat.WOOD);
    const b = hut(4, 4, 3, 3, 4);
    const cells = [];
    for (let y = 4; y <= 6; y++) for (let z = 4; z <= 6; z++) for (let x = 4; x <= 6; x++) cells.push(w.idx(x, y, z));
    b.cells = Int32Array.from(cells);
    const standing = meshRegion(w, 0, 0, 0, sceneOf(w, [b]));
    const ruined = meshRegion(w, 0, 0, 0, sceneOf(w, [{ ...b, destroyed: true }]));
    const bare = meshRegion(w, 0, 0, 0, sceneOf(w, []));
    expect(ruined.opaque).toEqual(bare.opaque);
    expect(standing.opaque).not.toEqual(bare.opaque);
    const standingVs = decode(standing.opaque);
    expect(standingVs.some((v) => v.y > 6.5)).toBe(true);
  });

  it('incremental meshing matches a fresh mesh when a building is destroyed without any cell changing', () => {
    const w = new World(16, 16, 16, 1);
    fill(w, 0, 0, 0, 15, 2, 15, Mat.ROCK);
    fill(w, 0, 3, 0, 15, 3, 15, Mat.SOIL);
    fill(w, 4, 4, 4, 6, 6, 6, Mat.WOOD);
    const b = hut(4, 4, 3, 3, 4);
    b.cells = Int32Array.from([w.idx(4, 4, 4)]);
    const m = new WorldMesher(w, [b]);
    m.update();
    b.destroyed = true;
    m.update();
    for (let r = 0; r < m.meshes.length; r++) {
      const fresh = meshRegion(w, r % m.nx, Math.floor(r / (m.nx * m.nz)), Math.floor(r / m.nx) % m.nz, sceneOf(w, [b]));
      expect(m.meshes[r].opaque).toEqual(fresh.opaque);
    }
  });
});

describe('sloped terrain', () => {
  // Rock below y=3. Columns with x < 4 have soil up to y=4 (surface 5); x >= 4 have soil up to y=3 (surface 4).
  function step(): World {
    const w = new World(10, 8, 10, 1);
    fill(w, 0, 0, 0, 9, 2, 9, Mat.ROCK);
    fill(w, 0, 3, 0, 3, 4, 9, Mat.SOIL);
    fill(w, 4, 3, 0, 9, 3, 9, Mat.SOIL);
    return w;
  }

  it('a one-high step slopes the high top to the average of its four columns at the shared corner', () => {
    const w = step();
    const m = meshRegion(w, 0, 0, 0);
    const tops = decode(m.opaque).filter((v) => v.x === 4 && v.y > 4.2 && v.y < 4.8);
    // Lattice corner (4, z) is shared by columns (3,z-1),(4,z-1),(3,z),(4,z): effective heights 5,4,5,4 -> 4.5.
    expect(tops.length).toBeGreaterThan(0);
    for (const v of tops) expect(v.y).toBeCloseTo(4.5, 1);
  });

  it('a one-high step has no crack: the high side closes down to the low surface along the shared edge', () => {
    const vs = decode(meshRegion(step(), 0, 0, 0).opaque);
    // The step face from the high column reaches the low surface (y=4) at the shared lattice line x=4.
    const lowEdge = vs.filter((v) => v.x === 4 && v.y > 3.9 && v.y < 4.1);
    expect(lowEdge.length).toBeGreaterThan(0);
    // Every lattice point on that line is drawn on both sides of the wall, so the step is watertight there.
    const zs = new Set(lowEdge.map((v) => v.z));
    for (let z = 1; z <= 8; z++) expect(zs.has(z)).toBe(true);
  });

  it('a cliff of two stays vertical: its top corners are flat at the high surface', () => {
    const w = new World(10, 8, 10, 1);
    fill(w, 0, 0, 0, 9, 2, 9, Mat.ROCK);
    fill(w, 0, 3, 0, 3, 5, 9, Mat.SOIL);
    fill(w, 4, 3, 0, 9, 3, 9, Mat.SOIL);
    const vs = decode(meshRegion(w, 0, 0, 0).opaque);
    const topCorners = vs.filter((v) => v.x === 4 && v.y > 5.5);
    expect(topCorners.length).toBeGreaterThan(0);
    for (const v of topCorners) expect(v.y).toBeCloseTo(6, 2);
    // The wall under the cliff top runs from the lower surface to the upper one with no sloped corners.
    for (const v of vs.filter((p) => p.x === 4 && p.y >= 4 && p.y <= 6)) expect(Math.abs(v.y - Math.round(v.y))).toBeLessThan(0.01);
  });

  it('liquid tops stay flat and drop to 0.85 where exposed', () => {
    const w = new World(10, 8, 10, 1);
    fill(w, 0, 0, 0, 9, 2, 9, Mat.ROCK);
    fill(w, 0, 3, 0, 9, 3, 9, Mat.SOIL);
    fill(w, 3, 4, 3, 5, 4, 5, Mat.WATER);
    const vs = decode(meshRegion(w, 0, 0, 0).translucent);
    const tops = vs.filter((v) => v.y > 4.5);
    expect(tops.length).toBeGreaterThan(0);
    for (const v of tops) expect(v.y).toBeCloseTo(4.85, 2);
  });
});

function gameWithHut(): Game {
  const world = new World(24, 16, 24, 7);
  fill(world, 0, 0, 0, 23, 2, 23, Mat.ROCK);
  fill(world, 0, 3, 0, 23, 3, 23, Mat.SOIL);
  const def: BuildingDef = { x: 4, z: 4, w: 3, d: 3, value: 10, residents: 2 };
  fill(world, 4, 4, 4, 6, 5, 6, Mat.WOOD);
  const level: Level = {
    seed: 7,
    world,
    vents: [{ x: 20, y: 4, z: 20, rate: 0 }],
    buildings: [def],
    safe: { x: 20, z: 4 },
    prepTicks: 20,
    eruptionTicks: 300,
    budget: 0,
  };
  return new Game(level);
}

describe('villager figures', () => {
  it('draws the same number of vertices whatever the pose, and the limbs move between two times', () => {
    const g = gameWithHut();
    const n = g.villagers.length;
    const early = villagerBytes(g, 1);
    const later = villagerBytes(g, 1.25);
    expect(early.length).toBe(later.length);
    expect(early.length).toBe(n * 10 * 36 * VERTEX_BYTES); // shadow, legs, torso, head, arms, blade, load, marker
    g.villagers[0].path = Int32Array.from([g.villagers[0].x]);
    g.villagers[0].task = 0;
    g.villagers[0].carrying = Mat.SAND;
    expect(villagerBytes(g, 2).length).toBe(early.length);
    const a = villagerBytes(g, 2.0);
    const b = villagerBytes(g, 2.3);
    expect(a.length).toBe(b.length);
    expect(a.some((v, i) => v !== b[i])).toBe(true);
  });

  it('a moving villager is drawn half way between its columns at the half-way time', () => {
    const g = gameWithHut();
    const v = g.villagers[0];
    v.path = null;
    v.evacuating = false;
    v.carrying = 0;
    v.task = -1;
    const x0 = v.x;
    const z0 = v.z;
    villagerBytes(g, 1);
    v.x = x0 + 1;
    v.z = z0;
    v.path = Int32Array.from([v.x + v.z * g.world.w]);
    const centre = (bytes: Uint8Array): number => {
      const vs = decode(bytes).slice(0, 8 * 36);
      return vs.reduce((s, p) => s + p.x, 0) / vs.length;
    };
    // The step is seen at t=1.5 and slides over one sim tick (1/30 s): centres go from x0+0.5 to x0+1.5.
    villagerBytes(g, 1.5);
    const half = centre(villagerBytes(g, 1.5 + 1 / 60));
    const full = centre(villagerBytes(g, 1.5 + 1 / 30 + 0.01));
    expect(half).toBeCloseTo(x0 + 1.0, 1);
    expect(full).toBeCloseTo(x0 + 1.5, 1);
  });

  it('a carrying villager shows its material colour as a block above the head', () => {
    const g = gameWithHut();
    const v = g.villagers[0];
    v.carrying = Mat.SAND;
    v.task = -1;
    v.path = null;
    const ground = g.terrain.top[v.x + v.z * g.world.w];
    const vs = decode(villagerBytes(g, 3));
    const sand = COLOR[Mat.SAND];
    const block = vs.filter((p) => p.r === sand[0] && p.g === sand[1] && p.b === sand[2] && p.a === sand[3]);
    expect(block.length).toBe(36);
    expect(Math.min(...block.map((p) => p.y))).toBeGreaterThan(ground + 1.0);
  });

  it('dead villagers lie flat (under 60% of standing height) and fade to grey', () => {
    const g = gameWithHut();
    const v = g.villagers[0];
    const living = decode(villagerBytes(g, 4)).slice(0, 8 * 36);
    v.alive = false;
    villagerBytes(g, 5);
    const dead = decode(villagerBytes(g, 5 + 4));
    const first = dead.slice(0, 8 * 36);
    const ground = g.terrain.top[v.x + v.z * g.world.w];
    const standing = Math.max(...living.map((p) => p.y)) - ground;
    expect(Math.max(...first.map((p) => p.y)) - ground).toBeLessThan(0.6 * standing);
    const chroma = (p: { r: number; g: number; b: number }): number => Math.max(p.r, p.g, p.b) - Math.min(p.r, p.g, p.b);
    expect(Math.max(...first.map(chroma))).toBeLessThan(Math.max(...living.map(chroma)));
  });
});
