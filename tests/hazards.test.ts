import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import type { Biome, Level } from '../src/game/level';
import { generateLevel, SEA } from '../src/game/procgen';
import { BOMB_MAX, BOMB_MIN, RAIN_EVERY } from '../src/game/hazards';
import { findPath } from '../src/game/path';
import { WALK_TICKS } from '../src/game/game';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';

const SIM_TIMEOUT = 300_000;
const W = 40;
const H = 24;
const D = 40;

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

function countMat(w: World, mat: number): number {
  let n = 0;
  for (const c of w.cells) if (c === mat) n++;
  return n;
}

function solidCount(w: World): number {
  let n = 0;
  for (const m of [Mat.ROCK, Mat.SOIL, Mat.WOOD]) n += countMat(w, m);
  return n;
}

// Flat island: rock floor, soil to y 3 (ground surface at y 4), one 3x3 hut at (4,4) and a vent at (30,4,30).
// Prepare is long so the phases can be stepped by hand.
function flatLevel(extra: Partial<Level> = {}): Level {
  const world = new World(W, H, D, 5);
  fill(world, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(world, 0, 3, 0, W - 1, 3, D - 1, Mat.SOIL);
  fill(world, 4, 4, 4, 6, 5, 6, Mat.WOOD);
  return {
    seed: 5,
    world,
    vents: [{ x: 30, y: 4, z: 30, rate: 0 }],
    buildings: [{ x: 4, z: 4, w: 3, d: 3, value: 10, residents: 2 }],
    safe: { x: 36, z: 36 },
    prepTicks: 1000,
    eruptionTicks: 300,
    budget: 0,
    ...extra,
  };
}

// Walls of rock around the hut's box at `inset` columns out, from y 4 to `top`. Added after the Game is built, so the
// hut still has a walkable ring for its villagers to spawn on.
function wallHut(world: World, inset: number, top: number): void {
  const x0 = 4 - inset;
  const z0 = 4 - inset;
  const x1 = 6 + inset;
  const z1 = 6 + inset;
  fill(world, x0, 4, z0, x1, top, z0, Mat.ROCK);
  fill(world, x0, 4, z1, x1, top, z1, Mat.ROCK);
  fill(world, x0, 4, z0, x0, top, z1, Mat.ROCK);
  fill(world, x1, 4, z0, x1, top, z1, Mat.ROCK);
}

describe('ashfall', () => {
  it('piles ash during the eruption only', () => {
    // ASH_RADIUS (36) is wider than this 40x40 map, so the vent sits in the middle and the window is 60 ticks: about
    // as much ash lands on the map as 30 ticks did at radius 22.
    const g = new Game(flatLevel({ hazards: ['ashfall'], vents: [{ x: 20, y: 4, z: 20, rate: 0 }] }));
    g.startPrepare();
    for (let i = 0; i < 30; i++) g.step();
    expect(countMat(g.world, Mat.ASH)).toBe(0);
    g.startEruption();
    for (let i = 0; i < 60; i++) g.step();
    expect(countMat(g.world, Mat.ASH)).toBeGreaterThanOrEqual(30);
  });
});

describe('lava bombs', () => {
  it('land in the BOMB_MIN-BOMB_MAX ring and set alight the LEAF canopy under them', () => {
    // The ring (12-32) is wider than this 40x40 map, so the vent sits in the middle.
    const level = flatLevel({ hazards: ['wildfire'], eruptionTicks: 200, vents: [{ x: 20, y: 4, z: 20, rate: 0 }] });
    const { world } = level;
    for (let z = 0; z < D; z++)
      for (let x = 0; x < W; x++) {
        const hut = x >= 4 && x <= 6 && z >= 4 && z <= 6;
        const vent = x === 20 && z === 20;
        if (!hut && !vent) world.set(x, 4, z, Mat.LEAF);
      }
    const g = new Game(level);
    g.startPrepare();
    g.startEruption();
    g.step();
    let ring = 0;
    for (let i = 0; i < world.cells.length; i++) {
      if (world.cells[i] !== Mat.LAVA) continue;
      const x = i % W;
      const z = Math.floor(i / W) % D;
      const d = Math.hypot(x - 20, z - 20);
      if (d >= BOMB_MIN && d <= BOMB_MAX) ring++;
    }
    expect(ring).toBeGreaterThanOrEqual(1);
    const leafBefore = countMat(world, Mat.LEAF);
    for (let i = 0; i < 100; i++) g.step();
    expect(countMat(world, Mat.LEAF)).toBeLessThan(leafBefore);
  });
});

describe('fumes', () => {
  it('leave the vent beside the notch and roll downhill toward the village', () => {
    const level = generateLevel(1, { hazards: ['gas'] });
    level.vents[0].rate = 0;
    const g = new Game(level);
    const v = level.vents[0];
    g.startPrepare();
    g.startEruption();
    for (let i = 0; i < 120; i++) g.step();
    const { world, terrain } = g;
    let fumes = 0;
    let downhill = 0;
    for (let z = 0; z < world.d; z++)
      for (let x = 0; x < world.w; x++)
        for (let y = 0; y < world.h; y++) {
          if (world.get(x, y, z) !== Mat.FUMES) continue;
          fumes++;
          if (terrain.top[x + z * world.w] < v.y) downhill++;
        }
    expect(fumes).toBeGreaterThanOrEqual(10);
    expect(downhill).toBeGreaterThanOrEqual(1);
  });
});

describe('flood reservoir', () => {
  it('holds until the burst, then drains by 60% and sends water into the village', () => {
    const level = generateLevel(1, { hazards: ['flood'] });
    level.vents[0].rate = 0;
    const res = level.reservoir;
    if (!res) throw new Error('flood level without a reservoir');
    const { basin } = res;
    const basinWater = (g: Game): number => {
      let n = 0;
      for (let z = basin.z0; z <= basin.z1; z++)
        for (let x = basin.x0; x <= basin.x1; x++)
          for (let y = 0; y < g.world.h; y++) if (g.world.get(x, y, z) === Mat.WATER) n++;
      return n;
    };
    const g = new Game(level);
    g.startPrepare();
    g.startEruption();
    for (let i = 0; i < 20; i++) g.step();
    const held = basinWater(g);
    expect(held).toBeGreaterThanOrEqual(250);
    while (g.phaseTick < res.burstTick - 1) {
      g.step();
      expect(basinWater(g)).toBe(held);
    }
    // The hut nearest the reservoir (the lane village is longer than the flood's reach along it).
    const bx = (basin.x0 + basin.x1) / 2;
    const bz = (basin.z0 + basin.z1) / 2;
    const near = (b: (typeof level.buildings)[number]): number => Math.hypot(b.x + b.w / 2 - bx, b.z + b.d / 2 - bz);
    const hut = level.buildings.reduce((a, b) => (near(b) < near(a) ? b : a));
    let reachedVillage = false;
    for (let i = 0; i < 300; i++) {
      g.step();
      for (let z = hut.z - 2; z < hut.z + hut.d + 2 && !reachedVillage; z++)
        for (let x = hut.x - 2; x < hut.x + hut.w + 2 && !reachedVillage; x++)
          for (let y = 0; y < g.world.h; y++) if (g.world.get(x, y, z) === Mat.WATER) reachedVillage = true;
    }
    expect(basinWater(g)).toBeLessThanOrEqual(0.4 * held);
    expect(reachedVillage).toBe(true);
  }, SIM_TIMEOUT);
});

describe('quake', () => {
  it('fires exactly at quakeTick: villagers stumble and rock is blasted', () => {
    const level = generateLevel(1, { modifiers: ['quake'] });
    level.vents[0].rate = 0;
    const q = level.quakeTick;
    if (q === undefined) throw new Error('quake level without quakeTick');
    const g = new Game(level);
    g.startPrepare();
    g.startEruption();
    for (let i = 0; i < q; i++) g.step();
    // Idle villagers may be walking to the muster point (a step cooldown of a few ticks), never stumbling yet.
    expect(g.villagers.every((v) => v.cooldown < 28)).toBe(true);
    const rockBefore = countMat(g.world, Mat.ROCK);
    g.step();
    expect(g.villagers.filter((v) => v.alive).every((v) => v.cooldown >= 28)).toBe(true);
    expect(countMat(g.world, Mat.ROCK)).toBeLessThan(rockBefore);
  });
});

describe('rain', () => {
  it('adds water in prepare and eruption but not in survey', () => {
    const level = flatLevel({ modifiers: ['rain'], prepTicks: 1000, eruptionTicks: 1000 });
    // Rock ground: a lone drop on soil soaks away.
    fill(level.world, 0, 3, 0, W - 1, 3, D - 1, Mat.ROCK);
    const g = new Game(level);
    g.step();
    expect(countMat(g.world, Mat.WATER)).toBe(0);
    g.startPrepare();
    // At most one drop every RAIN_EVERY ticks, on dry ground within RAIN_RADIUS of the village. The hut is in the
    // corner, so about a fifth of the RAIN_RADIUS disc lies on the island.
    for (let i = 0; i < 100 * RAIN_EVERY; i++) g.step();
    const afterPrepare = countMat(g.world, Mat.WATER);
    expect(afterPrepare).toBeGreaterThanOrEqual(10);
    expect(afterPrepare).toBeLessThanOrEqual(100);
    g.startEruption();
    for (let i = 0; i < 100 * RAIN_EVERY; i++) g.step();
    expect(countMat(g.world, Mat.WATER)).toBeGreaterThanOrEqual(afterPrepare + 10);
  });
});

describe('night', () => {
  it('lengthens a villager step by a quarter, rounded up', () => {
    const stepTicks = (modifiers: Level['modifiers']): number => {
      const g = new Game(flatLevel({ modifiers }));
      const v = g.villagers[0];
      const path = findPath(g.terrain, v.x, v.z, 14, 4);
      if (!path) throw new Error('no path across the flat island');
      v.path = path;
      v.pathPos = 0;
      g.move(v);
      return v.cooldown;
    };
    expect(stepTicks([])).toBe(WALK_TICKS);
    expect(stepTicks(['night'])).toBe(Math.ceil(WALK_TICKS * 1.25));
  });
});

describe('inundation', () => {
  it('destroys a hut after 45 ticks under water, not before', () => {
    const level = flatLevel();
    const g = new Game(level);
    wallHut(level.world, 2, 6);
    const hut = level.buildings[0];
    for (let z = hut.z - 1; z <= hut.z + hut.d; z++)
      for (let x = hut.x - 1; x <= hut.x + hut.w; x++) {
        const inside = x >= hut.x && x < hut.x + hut.w && z >= hut.z && z < hut.z + hut.d;
        if (!inside) level.world.set(x, 4, z, Mat.WATER);
      }
    g.startPrepare();
    for (let i = 0; i < 44; i++) g.step();
    expect(g.buildings[0].destroyed).toBe(false);
    g.step();
    expect(g.buildings[0].destroyed).toBe(true);
  });
});

describe('roof collapse', () => {
  it('collapses a hut whose roof carries 3 cells of ash over half its columns', () => {
    const level = flatLevel();
    const g = new Game(level);
    wallHut(level.world, 1, 8);
    fill(level.world, 4, 6, 4, 6, 8, 6, Mat.ASH);
    g.startPrepare();
    g.step();
    expect(g.buildings[0].destroyed).toBe(true);
  });

  it('keeps a hut with only 2 cells of ash on the roof', () => {
    const level = flatLevel();
    const g = new Game(level);
    wallHut(level.world, 1, 8);
    fill(level.world, 4, 6, 4, 6, 7, 6, Mat.ASH);
    g.startPrepare();
    g.step();
    expect(g.buildings[0].destroyed).toBe(false);
  });
});

describe('lahar', () => {
  it.each([1, 2, 3, 4, 5, 6])('mud reaches the village in a no-intervention run (seed %i)', (seed) => {
    const level = generateLevel(seed, { hazards: ['lahar'] });
    const g = new Game(level);
    g.startPrepare();
    for (let i = 0; i < level.prepTicks; i++) g.step();
    g.startEruption();
    const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
    for (const b of level.buildings) {
      box.x0 = Math.min(box.x0, b.x - 1);
      box.z0 = Math.min(box.z0, b.z - 1);
      box.x1 = Math.max(box.x1, b.x + b.w + 1);
      box.z1 = Math.max(box.z1, b.z + b.d + 1);
    }
    let mudAtVillage = 0;
    for (let i = 0; i < level.eruptionTicks && mudAtVillage === 0; i++) {
      g.step();
      if (i % 5 !== 0) continue;
      for (let z = box.z0; z <= box.z1; z++)
        for (let x = box.x0; x <= box.x1; x++)
          for (let y = SEA; y < SEA + 12; y++) if (g.world.get(x, y, z) === Mat.MUD) mudAtVillage++;
    }
    expect(mudAtVillage).toBeGreaterThan(0);
  }, SIM_TIMEOUT);
});

describe('biome generation', () => {
  const biomes: Biome[] = ['jungle', 'glacier', 'desert', 'farmland'];
  const SEEDS = [1, 2, 3, 4];

  it.each(biomes.flatMap((b) => SEEDS.map((s) => [b, s] as const)))(
    '%s seed %i is deterministic and builds a Game',
    (biome, seed) => {
      const a = generateLevel(seed, { biome });
      const b = generateLevel(seed, { biome });
      expect(b.world.cells).toStrictEqual(a.world.cells);
      expect(b.buildings).toEqual(a.buildings);
      expect(b.safe).toEqual(a.safe);
      const g = new Game(a);
      expect(g.villagers.length).toBeGreaterThan(0);
      expect(g.terrain.walkable(a.safe.x, a.safe.z)).toBe(true);
    },
    SIM_TIMEOUT,
  );

  it.each(biomes.flatMap((b) => SEEDS.map((s) => [b, s] as const)))(
    '%s seed %i has no floating solids after two support intervals',
    (biome, seed) => {
      const level = generateLevel(seed, { biome });
      const before = solidCount(level.world);
      const g = new Game(level);
      g.startPrepare();
      for (let i = 0; i < 16; i++) g.step();
      expect(level.world.chunks).toHaveLength(0);
      expect(solidCount(level.world)).toBe(before);
    },
    SIM_TIMEOUT,
  );

  it.each(SEEDS)('jungle seed %i has LEAF crowns and roughly double the trees', (seed) => {
    const level = generateLevel(seed, { biome: 'jungle' });
    expect(countMat(level.world, Mat.LEAF)).toBeGreaterThanOrEqual(200);
    const plain = generateLevel(seed);
    expect(countMat(level.world, Mat.LEAF)).toBeGreaterThan(countMat(plain.world, Mat.LEAF));
    expect(countMat(level.world, Mat.WOOD)).toBeGreaterThan(countMat(plain.world, Mat.WOOD));
  });

  it.each(SEEDS)('default seed %i has a LEAF crown on every tree', (seed) => {
    const { world, buildings } = generateLevel(seed);
    const inHut = (x: number, z: number): boolean =>
      buildings.some((b) => x >= b.x && x < b.x + b.w && z >= b.z && z < b.z + b.d);
    let trees = 0;
    for (let z = 0; z < world.d; z++)
      for (let x = 0; x < world.w; x++)
        for (let y = 0; y < world.h - 1; y++) {
          if (world.get(x, y, z) !== Mat.WOOD || world.get(x, y + 1, z) === Mat.WOOD || inHut(x, z)) continue;
          trees++;
          expect(world.get(x, y + 1, z), `trunk top ${x},${y},${z}`).toBe(Mat.LEAF);
        }
    expect(trees).toBeGreaterThanOrEqual(60);
  });

  it.each(SEEDS)('glacier seed %i has an ICE cap and ASH on the upper slopes', (seed) => {
    const level = generateLevel(seed, { biome: 'glacier' });
    expect(countMat(level.world, Mat.ICE)).toBeGreaterThanOrEqual(100);
    expect(countMat(level.world, Mat.ASH)).toBeGreaterThanOrEqual(50);
  });

  it.each(SEEDS)('desert seed %i is mostly SAND with buried oil pockets', (seed) => {
    const level = generateLevel(seed, { biome: 'desert' });
    const sand = countMat(level.world, Mat.SAND);
    const soil = countMat(level.world, Mat.SOIL);
    expect(sand / (sand + soil)).toBeGreaterThanOrEqual(0.7);
    const oil = countMat(level.world, Mat.OIL);
    expect(oil).toBeGreaterThanOrEqual(6);
    expect(oil).toBeLessThanOrEqual(18);
  });

  it.each(SEEDS)('farmland seed %i has 12-18 buildings, two barns and a reservoir', (seed) => {
    const level = generateLevel(seed, { biome: 'farmland' });
    expect(level.buildings.length).toBeGreaterThanOrEqual(12);
    expect(level.buildings.length).toBeLessThanOrEqual(18);
    // Barns are 4 along the lane and 3 across it, so 4x3 or 3x4.
    const barns = level.buildings.filter((b) => b.w * b.d === 12 && Math.min(b.w, b.d) === 3 && b.value === 180);
    expect(barns).toHaveLength(2);
    expect(level.reservoir).toBeDefined();
  });
});
