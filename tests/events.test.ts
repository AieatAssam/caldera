import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level } from '../src/game/level';
import { EXPOSURE_LIMIT, Game } from '../src/game/game';
import { EVENT_CAP, type GameEvent, type GameEventKind } from '../src/game/events';
import { generateLevel } from '../src/game/procgen';
import { LAVA_CRUST } from '../src/sim/reactions';

const W = 32;
const H = 16;
const D = 32;
const SAFE = { x: 28, z: 28 };

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Rock 0..2, soil 3..6: the ground surface is at y = 7.
function makeLevel(vent: { x: number; y: number; z: number; rate: number }): Level {
  const world = new World(W, H, D, 7);
  fill(world, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(world, 0, 3, 0, W - 1, 6, D - 1, Mat.SOIL);
  fill(world, 4, 7, 4, 6, 8, 6, Mat.WOOD);
  fill(world, 4, 7, 24, 6, 8, 26, Mat.WOOD);
  const buildings: BuildingDef[] = [
    { x: 4, z: 4, w: 3, d: 3, value: 10, residents: 3 },
    { x: 4, z: 24, w: 3, d: 3, value: 10, residents: 3 },
  ];
  return {
    seed: 7,
    world,
    vents: [vent],
    buildings,
    safe: SAFE,
    prepTicks: 40,
    eruptionTicks: 600, // a villager walks about five ticks a column; the far hut needs ~250
    budget: 0,
  };
}

// Pinned in tests/procgen.test.ts (seeds 1-3: game hash at survey start, and after 300 eruption ticks).
const PINNED: Record<number, { t0: string; e300: string }> = {
  1: { t0: '7c9873fd', e300: '46146e7d' },
  2: { t0: '3e27c3ce', e300: 'e6fbd5b0' },
  3: { t0: 'b086412d', e300: '770544c5' },
};

describe('events: hashes are untouched', () => {
  it.each([1, 2, 3])('seed %i: start and 300-tick hashes equal the pinned values, drained or not', (seed) => {
    const pin = PINNED[seed];
    expect(new Game(generateLevel(seed)).hash()).toBe(pin.t0);

    const quiet = new Game(generateLevel(seed));
    quiet.startPrepare();
    quiet.startEruption();
    for (let i = 0; i < 300; i++) quiet.step();
    expect(quiet.hash()).toBe(pin.e300);

    const drained = new Game(generateLevel(seed));
    drained.startPrepare();
    drained.startEruption();
    let seen = 0;
    for (let i = 0; i < 300; i++) {
      drained.step();
      seen += drained.drainEvents().length;
    }
    expect(seen).toBeGreaterThan(0);
    expect(drained.hash()).toBe(pin.e300);
  }, 120000);

  it('draining does not change a run with orders, evacuation and a lost village', () => {
    const run = (drain: boolean): string => {
      const g = new Game(makeLevel({ x: 14, y: 7, z: 16, rate: 0.5 }));
      g.startPrepare();
      g.orders.add({ kind: 'berm', x0: 12, z0: 12, x1: 12, z1: 20, height: 2 });
      for (let i = 0; i < 60; i++) {
        g.step();
        if (drain) g.drainEvents();
      }
      g.startEruption();
      g.orders.add({ kind: 'evacuate' });
      for (let i = 0; i < 300; i++) {
        g.step();
        if (drain) g.drainEvents();
      }
      return g.hash();
    };
    expect(run(true)).toBe(run(false));
  });
});

describe('events: what is raised', () => {
  it('reports the order, phase, evacuation and survival life cycle, in tick order', () => {
    const g = new Game(makeLevel({ x: 14, y: 7, z: 16, rate: 0 }));
    g.startPrepare();
    const done: GameEvent[] = g.drainEvents();
    const berm = g.orders.add({ kind: 'berm', x0: 12, z0: 12, x1: 12, z1: 14, height: 1 });
    expect(berm).not.toBeNull();
    for (let i = 0; i < 400 && berm!.status === 'open'; i++) {
      g.step();
      done.push(...g.drainEvents());
    }
    expect(berm!.status).toBe('done');
    g.startEruption();
    done.push(...g.drainEvents());
    g.orders.add({ kind: 'evacuate' });
    for (let i = 0; i < 700 && g.phase !== 'over'; i++) {
      g.step();
      done.push(...g.drainEvents());
    }
    const kinds = new Set(done.map((e) => e.kind));
    for (const k of ['order-added', 'order-done', 'dig', 'place', 'phase', 'evacuate', 'villager-safe', 'over'] as GameEventKind[])
      expect(kinds.has(k), k).toBe(true);
    expect(done.find((e) => e.kind === 'order-added')?.cause).toBe('berm');
    expect(done.find((e) => e.kind === 'order-done')?.id).toBe(berm!.id);
    expect(done.filter((e) => e.kind === 'villager-safe').length).toBe(g.villagers.length);
    const ticks = done.map((e) => e.tick);
    expect([...ticks].sort((a, b) => a - b)).toEqual(ticks);
    expect(done.filter((e) => e.kind === 'phase').map((e) => e.cause)).toEqual(['prepare', 'eruption', 'over']);
  });

  it('says why an order was refused and exposes it as lastRejection', () => {
    const g = new Game(makeLevel({ x: 14, y: 7, z: 16, rate: 0 }));
    g.startPrepare();
    g.startEruption();
    expect(g.orders.add({ kind: 'trench', x0: 2, z0: 2, x1: 2, z1: 4, depth: 1 })).toBeNull();
    expect(g.orders.lastRejection).toMatch(/eruption/);
    const rejected = g.drainEvents().find((e) => e.kind === 'order-rejected');
    expect(rejected?.cause).toBe(g.orders.lastRejection);
    expect(g.orders.add({ kind: 'evacuate' })).not.toBeNull();
    expect(g.orders.lastRejection).toBeNull();
  });

  it('reports a villager killed by lava with the cause lava', () => {
    const g = new Game(makeLevel({ x: 14, y: 7, z: 16, rate: 0 }));
    const v = g.villagers[0];
    g.startPrepare();
    g.startEruption();
    // A villager that has nearly reached the exposure limit dies on the first tick its feet touch lava.
    v.exposure = EXPOSURE_LIMIT - 1;
    g.world.set(v.x, 7, v.z, Mat.LAVA);
    g.step();
    const dead = g.drainEvents().find((e) => e.kind === 'villager-dead');
    expect(dead).toMatchObject({ cause: 'lava', id: v.id, x: v.x, z: v.z });
  });

  it('raises wall-breached once when lava rises on the village side of a finished berm', () => {
    const g = new Game(makeLevel({ x: 14, y: 7, z: 16, rate: 0 }));
    g.startPrepare();
    const berm = g.orders.add({ kind: 'berm', x0: 12, z0: 12, x1: 12, z1: 20, height: 2 })!;
    for (let i = 0; i < 400 && berm.status === 'open'; i++) g.step();
    expect(berm.status).toBe('done');
    g.startEruption();
    g.step(); // the walls' village-side tops are read at the start of the eruption
    g.drainEvents();
    // Village side of the berm (x < 12) is at x = 11; put lava on top of its ground.
    const top = g.terrain.top[11 + 16 * W];
    g.world.set(11, top, 16, Mat.LAVA);
    for (let i = 0; i < 3; i++) g.step();
    const breaches = g.drainEvents().filter((e) => e.kind === 'wall-breached');
    expect(breaches).toHaveLength(1);
    expect(breaches[0].id).toBe(berm.id);
  });

  it('aggregates sim ignitions per 8x8x8 block and tick, with a count', () => {
    const level = makeLevel({ x: 14, y: 7, z: 16, rate: 0 });
    fill(level.world, 12, 7, 12, 14, 8, 14, Mat.WOOD); // a fuel patch in the middle of the island
    level.world.set(11, 7, 13, Mat.LAVA, LAVA_CRUST); // crusted lava against its face (hot lava would run off)
    const g = new Game(level);
    g.startPrepare();
    g.startEruption();
    let ignitions = 0;
    let maxPerTick = 0;
    for (let i = 0; i < 40; i++) {
      g.step();
      const ig = g.drainEvents().filter((e) => e.kind === 'ignite');
      for (const e of ig) ignitions += e.n ?? 1;
      maxPerTick = Math.max(maxPerTick, ig.length);
    }
    expect(ignitions).toBeGreaterThan(0);
    // One block holds the whole patch, so at most a couple of entries per tick.
    expect(maxPerTick).toBeLessThanOrEqual(2);
  });

  it('keeps only the newest EVENT_CAP events when nothing drains them', () => {
    expect(EVENT_CAP).toBe(4096);
    const g = new Game(makeLevel({ x: 14, y: 7, z: 16, rate: 0 }));
    g.startPrepare();
    for (let i = 0; i < EVENT_CAP + 100; i++) g.orders.add({ kind: 'trench', x0: 2, z0: 2, x1: 2, z1: 4, depth: 9 });
    const out = g.drainEvents();
    expect(out).toHaveLength(EVENT_CAP);
    expect(out[out.length - 1].kind).toBe('order-rejected');
    expect(g.drainEvents()).toHaveLength(0);
  });
});
