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

describe('ground surface', () => {
  // Rock below y=3. Columns with x < 4 have soil up to y=4 (surface 5); x >= 4 have soil up to y=3 (surface 4).
  function step(high = 4, mat: number = Mat.SOIL): World {
    const w = new World(10, 8, 10, 1);
    fill(w, 0, 0, 0, 9, 2, 9, Mat.ROCK);
    fill(w, 0, 3, 0, 3, high, 9, mat);
    fill(w, 4, 3, 0, 9, 3, 9, mat);
    return w;
  }
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;
  const centre = (v: { x: number; z: number }): boolean => near(v.x % 1, 0.5) && near(v.z % 1, 0.5);
  // Vertices of faces drawn across the lattice line x=4 inside the world: walls between the step's two sides.
  const wallsAt4 = (bytes: Uint8Array): ReturnType<typeof decode> =>
    decode(bytes).filter((v, k, all) => {
      const face = all.slice(k - (k % 6), k - (k % 6) + 6);
      return face.every((p) => near(p.x, 4)) && v.z > 0 && v.z < 10;
    });

  it('a one-high step shares one height per lattice corner: the mean of the columns around it', () => {
    const tops = decode(meshRegion(step(), 0, 0, 0).opaque).filter((v) => near(v.x, 4) && v.y > 4.2 && v.y < 4.8);
    // Lattice corner (4, z) is shared by columns (3,z-1),(4,z-1),(3,z),(4,z): tops 5,4,5,4 -> 4.5.
    expect(tops.length).toBeGreaterThan(0);
    for (const v of tops) expect(v.y).toBeCloseTo(4.5, 2);
  });

  it('a one-high step is one continuous slope: no wall, no sliver along the shared edge', () => {
    expect(wallsAt4(meshRegion(step(), 0, 0, 0).opaque)).toEqual([]);
  });

  it('every column centre sits at its true height, whatever its corners do', () => {
    const vs = decode(meshRegion(step(), 0, 0, 0).opaque).filter(centre);
    expect(vs.length).toBeGreaterThan(0);
    for (const v of vs) expect(v.y).toBeCloseTo(v.x < 4 ? 5 : 4, 2);
  });

  it('on rock a column on a slope centres at its corner mean, while a rock ridge keeps its crest', () => {
    // Rock step of two: column (3,z) has corners 6 on x=3 and 5 on x=4, and is no ridge, so its centre is 5.5.
    const slope = decode(meshRegion(step(5, Mat.ROCK), 0, 0, 0).opaque).filter((v) => centre(v) && near(v.x, 3.5));
    expect(slope.length).toBeGreaterThan(0);
    for (const v of slope) expect(v.y).toBeCloseTo(5.5, 2);
    const w = new World(10, 8, 10, 1);
    fill(w, 0, 0, 0, 9, 3, 9, Mat.ROCK);
    fill(w, 5, 4, 0, 5, 5, 9, Mat.ROCK);
    const ridge = decode(meshRegion(w, 0, 0, 0).opaque).filter((v) => centre(v) && near(v.x, 5.5) && v.z > 1 && v.z < 9);
    expect(ridge.length).toBeGreaterThan(0);
    for (const v of ridge) expect(v.y).toBeCloseTo(6, 2);
  });

  it('a soil cut of two is a vertical soil wall from the low surface to the high one', () => {
    const w = step(5);
    const walls = wallsAt4(meshRegion(w, 0, 0, 0).opaque);
    expect(walls.length).toBeGreaterThan(0);
    expect(Math.min(...walls.map((v) => v.y))).toBeCloseTo(4, 2);
    expect(Math.max(...walls.map((v) => v.y))).toBeCloseTo(6, 2);
    const soil = COLOR[Mat.SOIL];
    for (const v of walls) expect(Math.abs(v.r - soil[0]) + Math.abs(v.g - soil[1]) + Math.abs(v.b - soil[2])).toBeLessThan(40);
    // Its top edge is flat at the high surface: the cut is not smoothed away.
    const tops = decode(meshRegion(w, 0, 0, 0).opaque).filter((v) => near(v.x, 4) && v.y > 5.5 && v.z > 0 && v.z < 10);
    for (const v of tops) expect(v.y).toBeCloseTo(6, 2);
  });

  it('rock slopes span a drop of two (the cone) and keep a wall for a drop of three', () => {
    expect(wallsAt4(meshRegion(step(5, Mat.ROCK), 0, 0, 0).opaque)).toEqual([]);
    const cliff = wallsAt4(meshRegion(step(6, Mat.ROCK), 0, 0, 0).opaque);
    expect(Math.max(...cliff.map((v) => v.y)) - Math.min(...cliff.map((v) => v.y))).toBeCloseTo(3, 2);
  });

  // Flat soil with its surface at 6, and one row z=5 dug down by `depth` or raised by -depth.
  function earthwork(depth: number): World {
    const w = new World(12, 10, 12, 1);
    fill(w, 0, 0, 0, 11, 5, 11, Mat.SOIL);
    if (depth > 0) fill(w, 0, 6 - depth, 5, 11, 5, 5, Mat.AIR);
    else fill(w, 0, 6, 5, 11, 5 - depth, 5, Mat.SOIL);
    return w;
  }

  it('a one-deep trench and a one-high berm keep their full depth and height along their centre line', () => {
    for (const [depth, floor] of [
      [1, 5],
      [-1, 7],
    ]) {
      const vs = decode(meshRegion(earthwork(depth), 0, 0, 0).opaque).filter(centre);
      const line = vs.filter((v) => near(v.z, 5.5));
      expect(line.length).toBeGreaterThan(0);
      for (const v of line) expect(v.y).toBeCloseTo(floor, 2);
      for (const v of vs.filter((p) => p.z < 4 || p.z > 7)) expect(v.y).toBeCloseTo(6, 2);
    }
  });

  it('a two-deep trench and a two-high berm have vertical walls the full height of the cut', () => {
    for (const [depth, lo, hi] of [
      [2, 4, 6],
      [-2, 6, 8],
    ]) {
      const vs = decode(meshRegion(earthwork(depth), 0, 0, 0).opaque);
      const walls = vs.filter((v, k) => {
        const face = vs.slice(k - (k % 6), k - (k % 6) + 6);
        return face.every((p) => near(p.z, depth > 0 ? 5 : 6)) && v.x > 0 && v.x < 12;
      });
      expect(Math.min(...walls.map((v) => v.y))).toBeCloseTo(lo, 2);
      expect(Math.max(...walls.map((v) => v.y))).toBeCloseTo(hi, 2);
    }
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

  it('water on a slope reaches down to the ground surface, so no gap shows under it', () => {
    const w = step();
    w.set(3, 5, 5, Mat.WATER);
    const water = decode(meshRegion(w, 0, 0, 0).translucent);
    // Column (3,5) rests at 5; its corners on x=4 sit at 4.5, so its +x side reaches down to 4.5, not just to 5.
    expect(water.length).toBeGreaterThan(0);
    expect(Math.min(...water.map((v) => v.y))).toBeCloseTo(4.5, 2);
  });

  it("a house's plinth reaches the lowest surface corner under its footprint", () => {
    const w = new World(16, 10, 16, 1);
    fill(w, 0, 0, 0, 15, 4, 15, Mat.SOIL);
    fill(w, 0, 0, 0, 5, 5, 15, Mat.SOIL); // x <= 5 one higher: the footprint x 4..6 straddles the step
    fill(w, 4, 6, 4, 6, 7, 6, Mat.WOOD);
    const b = hut(4, 4, 3, 3, 6);
    const cells = [];
    for (let y = 6; y <= 7; y++) for (let z = 4; z <= 6; z++) for (let x = 4; x <= 6; x++) cells.push(w.idx(x, y, z));
    b.cells = Int32Array.from(cells);
    const scene = sceneOf(w, [b]);
    let lowest = Infinity;
    for (let z = 4; z <= 6; z++) for (let x = 4; x <= 6; x++) for (let k = 0; k < 4; k++) lowest = Math.min(lowest, scene.corner[(x + z * 16) * 4 + k]);
    expect(lowest).toBeLessThan(6);
    const house = new Geometry();
    emitHouse(house, b, 0, lowest);
    expect(Math.min(...decode(house.bytes()).map((v) => v.y))).toBeLessThanOrEqual(lowest);
    // The region mesh carries that house: something under the footprint (the plinth) reaches below the surface there.
    const under = decode(meshRegion(w, 0, 0, 0, scene).opaque).filter((v) => v.x > 3.9 && v.x < 7.1 && v.z > 3.9 && v.z < 7.1);
    expect(Math.min(...under.map((v) => v.y))).toBeLessThan(lowest - 0.01);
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
    expect(early.length).toBe(n * (2 * 6 + 10 * 36) * VERTEX_BYTES); // two shadow quads, legs, torso, head, arms, blade, load, fuse, marker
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

  it('a villager carrying a surface charge (token 255) draws a red dynamite bundle and a fuse, and never throws', () => {
    const g = gameWithHut();
    const v = g.villagers[0];
    v.carrying = 255;
    v.task = -1;
    v.path = null;
    const vs = decode(villagerBytes(g, 3));
    const red = vs.filter((p) => p.r === 190 && p.g === 30 && p.b === 30 && p.a === 255);
    expect(red.length).toBe(36);
    expect(vs.some((p) => p.r === 40 && p.g === 36 && p.b === 30)).toBe(true);
  });

  it('a carried id with no palette entry draws as magenta instead of throwing', () => {
    const g = gameWithHut();
    const v = g.villagers[0];
    v.carrying = 200;
    v.task = -1;
    v.path = null;
    const vs = decode(villagerBytes(g, 3));
    expect(vs.filter((p) => p.r === 255 && p.g === 0 && p.b === 255).length).toBe(36);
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
