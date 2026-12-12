import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import type { Level } from '../src/game/level';
import { describeLevel, generateLevel, SEA, SPILL_EVERY, SPILL_INCISE } from '../src/game/procgen';
import { findPath } from '../src/game/path';
import { Terrain } from '../src/game/terrain';
import { Mat } from '../src/sim/materials';
import type { World } from '../src/sim/world';

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
const cache = new Map<number, Level>();
const levelFor = (seed: number): Level => {
  let level = cache.get(seed);
  if (!level) {
    level = generateLevel(seed);
    cache.set(seed, level);
  }
  return level;
};

const SIM_TIMEOUT = 120_000;

function solidCount(world: World): number {
  let n = 0;
  for (const m of [Mat.ROCK, Mat.SOIL, Mat.WOOD]) for (const c of world.cells) if (c === m) n++;
  return n;
}

function countOf(world: World, mat: number): number {
  let n = 0;
  for (const c of world.cells) if (c === mat) n++;
  return n;
}

// Ground height of a footprint column: top of the non-WOOD solid cells.
function groundTop(world: World, x: number, z: number): number {
  for (let y = world.h - 1; y >= 0; y--) {
    const m = world.get(x, y, z);
    if (m === Mat.ROCK || m === Mat.SOIL || m === Mat.SAND) return y + 1;
  }
  return 0;
}

describe('generateLevel', () => {
  it.each(SEEDS)('seed %i is deterministic', (seed) => {
    const a = generateLevel(seed);
    const b = generateLevel(seed);
    expect(b.world.cells).toStrictEqual(a.world.cells);
    expect(b.world.meta).toStrictEqual(a.world.meta);
    expect(b.vents).toEqual(a.vents);
    expect(b.buildings).toEqual(a.buildings);
    expect(b.safe).toEqual(a.safe);
  });

  it('gives different worlds for neighbouring seeds', () => {
    for (const seed of SEEDS.slice(0, -1)) {
      const a = levelFor(seed).world.cells;
      const b = levelFor(seed + 1).world.cells;
      expect(a).not.toStrictEqual(b);
    }
  });

  it.each(SEEDS)('seed %i has sea on all edges and a sane land area', (seed) => {
    const { world } = levelFor(seed);
    expect([world.w, world.h, world.d]).toEqual([128, 56, 128]);
    for (let i = 0; i < world.w; i++) {
      for (const z of [0, world.d - 1]) expect(world.get(i, SEA - 1, z)).toBe(Mat.WATER);
    }
    for (let k = 0; k < world.d; k++) {
      for (const x of [0, world.w - 1]) expect(world.get(x, SEA - 1, k)).toBe(Mat.WATER);
    }
    const { landColumns } = describeLevel(levelFor(seed));
    // Island radius 52 (was 26): four times the area of the old 600-2600 band.
    expect(landColumns).toBeGreaterThanOrEqual(2400);
    expect(landColumns).toBeLessThanOrEqual(10400);
  });

  it.each(SEEDS)('seed %i has one vent in a rock crater, far from the village', (seed) => {
    const level = levelFor(seed);
    const { world, vents, buildings } = level;
    expect(vents).toHaveLength(1);
    const v = vents[0];
    expect(world.inBounds(v.x, v.y, v.z)).toBe(true);
    expect(world.get(v.x, v.y, v.z)).toBe(Mat.AIR);
    expect(world.get(v.x, v.y - 1, v.z)).toBe(Mat.ROCK);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      expect(world.get(v.x + dx, v.y - 1, v.z + dz)).toBe(Mat.ROCK);
    // Rim: the crater wall is solid at floor height on at least three of the four axes, 2-4 columns out.
    let rimAxes = 0;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      for (let k = 2; k <= 4; k++) {
        if (world.get(v.x + dx * k, v.y, v.z + dz * k) === Mat.ROCK) {
          rimAxes++;
          break;
        }
      }
    }
    expect(rimAxes).toBeGreaterThanOrEqual(3);
    const cx = buildings.reduce((s, b) => s + b.x + b.w / 2, 0) / buildings.length;
    const cz = buildings.reduce((s, b) => s + b.z + b.d / 2, 0) / buildings.length;
    expect(Math.hypot(v.x - cx, v.z - cz)).toBeGreaterThanOrEqual(32); // 16 at half the scale
  });

  it.each(SEEDS)('seed %i has a lane of 11-18 wooden buildings on level ground, not overlapping, walkable', (seed) => {
    const level = levelFor(seed);
    const { world, buildings } = level;
    expect(buildings.length).toBeGreaterThanOrEqual(11);
    expect(buildings.length).toBeLessThanOrEqual(18);
    const residents = buildings.reduce((n, b) => n + b.residents, 0);
    expect(residents).toBeGreaterThanOrEqual(16);
    expect(residents).toBeLessThanOrEqual(24);
    const terrain = new Terrain(world);
    const owner = new Map<number, number>();
    buildings.forEach((b, k) => {
      const ground = groundTop(world, b.x, b.z);
      for (let z = b.z; z < b.z + b.d; z++)
        for (let x = b.x; x < b.x + b.w; x++) {
          expect(groundTop(world, x, z)).toBe(ground);
          expect(world.get(x, ground, z)).toBe(Mat.WOOD);
          const i = world.idx(x, ground, z);
          expect(owner.has(i)).toBe(false);
          owner.set(i, k);
        }
      let walkableNeighbour = false;
      for (let z = b.z - 1; z <= b.z + b.d; z++)
        for (let x = b.x - 1; x <= b.x + b.w; x++) {
          const inside = x >= b.x && x < b.x + b.w && z >= b.z && z < b.z + b.d;
          if (!inside && terrain.walkable(x, z)) walkableNeighbour = true;
        }
      expect(walkableNeighbour).toBe(true);
    });
  });

  it.each(SEEDS)('seed %i builds a Game with one villager per resident', (seed) => {
    const level = levelFor(seed);
    const game = new Game(level);
    const residents = level.buildings.reduce((s, b) => s + b.residents, 0);
    expect(game.villagers).toHaveLength(residents);
  });

  it.each(SEEDS)('seed %i: safe point is walkable and reachable from every villager', (seed) => {
    const level = levelFor(seed);
    const game = new Game(level);
    const { safe } = level;
    expect(game.terrain.walkable(safe.x, safe.z)).toBe(true);
    for (const v of game.villagers) expect(findPath(game.terrain, v.x, v.z, safe.x, safe.z)).not.toBeNull();
  });

  it(
    'has no floating solids after two support intervals',
    () => {
      for (const seed of SEEDS) {
        const level = levelFor(seed);
        const before = solidCount(level.world);
        const game = new Game(level);
        game.startPrepare();
        for (let i = 0; i < 16; i++) game.step();
        expect(level.world.chunks).toHaveLength(0);
        expect(solidCount(level.world)).toBe(before);
      }
    },
    SIM_TIMEOUT,
  );

  it.each(SEEDS)('seed %i: gully runs non-increasing from the vent to the village, ending 8 below the floor (spillway levels: climbing out of the incision)', (seed) => {
    const level = levelFor(seed);
    const { world, vents, buildings } = level;
    const v = vents[0];
    const cx = buildings.reduce((s, b) => s + b.x + b.w / 2, 0) / buildings.length;
    const cz = buildings.reduce((s, b) => s + b.z + b.d / 2, 0) / buildings.length;
    const n = Math.ceil(Math.hypot(cx - v.x, cz - v.z) * 4);
    const tops: number[] = [];
    for (let i = 0; i <= n; i++) {
      const x = Math.round(v.x + ((cx - v.x) * i) / n);
      const z = Math.round(v.z + ((cz - v.z) * i) / n);
      const top = groundTop(world, x, z);
      if (tops.length === 0 || tops[tops.length - 1] !== top) tops.push(top);
    }
    // A spillway level's gully is incised down to the spillway junction: it climbs out of it by at most SPILL_INCISE.
    const rise = tops.slice(1).reduce((sum, t, k) => sum + Math.max(0, t - tops[k]), 0);
    expect(rise).toBeLessThanOrEqual(seed % SPILL_EVERY === 0 ? SPILL_INCISE : 0);
    expect(tops[tops.length - 1]).toBeLessThanOrEqual(v.y - 8);
  });
});

describe('generateLevel calm prepare', () => {
  it(
    'keeps the water still during a calm prepare phase (seed 1)',
    () => {
      const game = new Game(levelFor(1));
      game.startPrepare();
      const before = countOf(game.world, Mat.WATER);
      for (let i = 0; i < 60; i++) game.step();
      expect(countOf(game.world, Mat.WATER)).toBe(before);
    },
    SIM_TIMEOUT,
  );
});

// Default levels are pinned: the hashes below were taken after the bigger world (W1: 128x56x128 grid, lane village,
// rocky shore, varied tree crowns), and generateLevel(seed) with no options must keep producing them. Repinned for
// the runny hot lava rule (every e300) and the spillway family (seed 3 is a multiple of SPILL_EVERY); see DECISIONS.md.
// Game hashes (t0, e300) repinned for self-preservation: the villager hash carries the alert and idle counters.
// e300 repinned for BAL1: villagers flee down a shared flow field and the muster point moves off threatened ground.
describe('default levels are unchanged', () => {
  const fnv = (s: string): string => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  const PINNED: Record<number, { struct: string; cells: string; t0: string; e300: string }> = {
    1: { struct: '4d66107b', cells: 'f80c68d1', t0: '28a6e26d', e300: 'ad66810a' },
    2: { struct: 'bb585359', cells: '3deeea1b', t0: '9541046e', e300: 'a3a6dd7c' },
    3: { struct: 'd956fa0c', cells: 'ffc4ef7b', t0: '41b5430d', e300: '0924aa21' },
  };

  it.each([1, 2, 3])('seed %i: structure, cells and game hashes match the pinned values', (seed) => {
    const level = generateLevel(seed);
    const pin = PINNED[seed];
    const struct = fnv(
      JSON.stringify({
        v: level.vents,
        b: level.buildings,
        s: level.safe,
        p: level.prepTicks,
        e: level.eruptionTicks,
        bud: level.budget,
      }),
    );
    expect(struct).toBe(pin.struct);
    expect(fnv(level.world.cells.join(','))).toBe(pin.cells);
    expect(new Game(generateLevel(seed)).hash()).toBe(pin.t0);
    const game = new Game(generateLevel(seed));
    game.startPrepare();
    game.startEruption();
    for (let i = 0; i < 300; i++) game.step();
    expect(game.hash()).toBe(pin.e300);
  }, SIM_TIMEOUT);
});

describe('hazard features', () => {
  const houses = (l: Level) => ({
    x0: Math.min(...l.buildings.map((b) => b.x)),
    x1: Math.max(...l.buildings.map((b) => b.x + b.w)) - 1,
    z0: Math.min(...l.buildings.map((b) => b.z)),
    z1: Math.max(...l.buildings.map((b) => b.z + b.d)) - 1,
  });

  it.each([1, 2, 3, 4])('second vent (seed %i) opens beside the village, not on the side facing the crater', (seed) => {
    const level = generateLevel(seed, { modifiers: ['secondVent'] });
    const [v1, v2] = level.vents;
    const h = houses(level);
    const cx = (h.x0 + h.x1) / 2;
    const cz = (h.z0 + h.z1) / 2;
    expect(Math.max(h.x0 - v2.x, v2.x - h.x1, h.z0 - v2.z, v2.z - h.z1)).toBeGreaterThan(0);
    expect(Math.hypot(v2.x - cx, v2.z - cz)).toBeLessThan(Math.hypot(v1.x - cx, v1.z - cz));
    // Facing directions from the village centre: the second vent is at least 45 degrees round from the crater.
    const cos =
      ((v1.x - cx) * (v2.x - cx) + (v1.z - cz) * (v2.z - cz)) /
      (Math.hypot(v1.x - cx, v1.z - cz) * Math.hypot(v2.x - cx, v2.z - cz));
    expect(cos).toBeLessThan(Math.SQRT1_2);
  });

  it.each([1, 2, 3, 4])('gas level (seed %i) has a fumarole in the village street, off every house', (seed) => {
    const level = generateLevel(seed, { hazards: ['lava', 'gas'] });
    const f = level.fumarole;
    if (!f) throw new Error('gas level without a fumarole');
    const h = houses(level);
    expect(f.x).toBeGreaterThanOrEqual(h.x0 - 2);
    expect(f.x).toBeLessThanOrEqual(h.x1 + 2);
    expect(f.z).toBeGreaterThanOrEqual(h.z0 - 2);
    expect(f.z).toBeLessThanOrEqual(h.z1 + 2);
    for (const b of level.buildings) expect(f.x >= b.x && f.x < b.x + b.w && f.z >= b.z && f.z < b.z + b.d).toBe(false);
    expect(generateLevel(seed).fumarole).toBeUndefined();
  });
});
