import { describe, it, expect } from 'vitest';
import { Mat, PROPS } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level, Vent } from '../src/game/level';
import { Game, type Villager } from '../src/game/game';
import { DIG_TICKS, FUSE_TICKS, type OrderSpec } from '../src/game/orders';
import { findPath, pathSearches } from '../src/game/path';

const W = 32;
const H = 16;
const D = 32;
const TOP = 7; // rock 0..2, soil 3..6
const SAFE = { x: 28, z: 28 };

const col = (x: number, z: number): number => x + z * W;

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

function flatWorld(): World {
  const w = new World(W, H, D, 7);
  fill(w, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(w, 0, 3, 0, W - 1, 6, D - 1, Mat.SOIL);
  return w;
}

function makeLevel(opts: { residents?: [number, number]; vents?: Vent[]; prepTicks?: number; eruptionTicks?: number } = {}): Level {
  const world = flatWorld();
  const [r0, r1] = opts.residents ?? [3, 3];
  fill(world, 4, TOP, 4, 6, 8, 6, Mat.WOOD); // hut A
  fill(world, 4, TOP, 24, 6, 8, 26, Mat.WOOD); // hut B
  const buildings: BuildingDef[] = [
    { x: 4, z: 4, w: 3, d: 3, value: 10, residents: r0 },
    { x: 4, z: 24, w: 3, d: 3, value: 10, residents: r1 },
  ];
  return {
    seed: 7,
    world,
    vents: opts.vents ?? [],
    buildings,
    safe: SAFE,
    prepTicks: opts.prepTicks ?? 100000,
    eruptionTicks: opts.eruptionTicks ?? 300,
    budget: 0,
  };
}

// Units of earth: SOIL, SAND and GRAVEL cells in the world plus one per villager carrying earth.
function earth(g: Game): number {
  let n = 0;
  for (const c of g.world.cells) if (c === Mat.SOIL || c === Mat.SAND || c === Mat.GRAVEL) n++;
  return n + g.villagers.filter((v) => v.carrying > 0).length;
}

function tops(g: Game, cols: number[]): number[] {
  return cols.map((c) => g.terrain.top[c]);
}

function line(x0: number, z0: number, x1: number): number[] {
  const out: number[] = [];
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) out.push(col(x, z0));
  return out;
}

// Steps until the predicate holds, failing loudly at the cap.
function runUntil(g: Game, done: () => boolean, cap: number): number {
  let t = 0;
  while (!done() && t < cap) {
    g.step();
    t++;
  }
  if (!done()) throw new Error(`not done after ${cap} steps`);
  return t;
}

describe('order geometry', () => {
  it('makes diagonal lines 4-connected', () => {
    const g = new Game(makeLevel());
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 16, z1: 14, depth: 1 });
    expect(o).not.toBeNull();
    const cols = o!.tasks.map((t) => t.col);
    expect(cols[0]).toBe(col(10, 10));
    expect(cols[cols.length - 1]).toBe(col(16, 14));
    for (let i = 1; i < cols.length; i++) {
      const dx = Math.abs((cols[i] % W) - (cols[i - 1] % W));
      const dz = Math.abs(Math.floor(cols[i] / W) - Math.floor(cols[i - 1] / W));
      expect(dx + dz).toBe(1);
    }
  });

  it('rejects invalid specs and specs outside the book phase', () => {
    const g = new Game(makeLevel());
    const bad: OrderSpec[] = [
      { kind: 'trench', x0: -1, z0: 5, x1: 5, z1: 5, depth: 1 },
      { kind: 'berm', x0: 5, z0: 5, x1: 40, z1: 5, height: 1 },
      { kind: 'trench', x0: 5, z0: 5, x1: 6, z1: 5, depth: 0 },
      { kind: 'trench', x0: 5, z0: 5, x1: 6, z1: 5, depth: 7 },
      { kind: 'berm', x0: 5, z0: 5, x1: 6, z1: 5, height: 1.5 },
      { kind: 'charge', x: 10, z: 10, radius: 0 },
      { kind: 'charge', x: 10, z: 10, radius: 6 },
      { kind: 'road', x0: 5, z0: 5, x1: 6, z1: 5, priority: 0 },
      { kind: 'dam', x0: 5, z0: 5, x1: 6, z1: 5, priority: 6 },
    ];
    for (const spec of bad) expect(g.orders.add(spec)).toBeNull();
    expect(g.orders.orders.length).toBe(0);
    g.startPrepare();
    g.startEruption();
    expect(g.orders.add({ kind: 'trench', x0: 5, z0: 5, x1: 6, z1: 5, depth: 1 })).toBeNull();
    g.step();
    while (g.phase !== 'over') g.step();
    expect(g.orders.add({ kind: 'charge', x: 10, z: 10, radius: 2 })).toBeNull();
  });
});

describe('earthworks', () => {
  it('trench reaches its depth, conserves earth and leaves the ring around it alone', () => {
    const g = new Game(makeLevel());
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 20, z1: 12, depth: 2 })!;
    const trench = o.tasks.map((t) => t.col);
    const ring = [9, 21].flatMap((x) => [11, 12, 13].map((z) => col(x, z))).concat(
      line(9, 11, 21),
      line(9, 13, 21),
    );
    const base = earth(g);
    g.startPrepare();
    for (let t = 1; o.status === 'open' && t <= 4000; t++) {
      g.step();
      if (t % 50 === 0) {
        expect(earth(g)).toBe(base);
        if (o.status === 'open') expect(tops(g, ring).every((h) => h === TOP)).toBe(true);
      }
    }
    expect(o.status).toBe('done');
    expect(tops(g, trench).every((h) => h === TOP - 2)).toBe(true);
    expect(earth(g)).toBe(base);
  });

  it('berm is built from borrow pits at least 3 columns away', () => {
    const g = new Game(makeLevel());
    const o = g.orders.add({ kind: 'berm', x0: 10, z0: 20, x1: 20, z1: 20, height: 2 })!;
    const before = g.terrain.top.slice();
    const base = earth(g);
    g.startPrepare();
    runUntil(g, () => o.status !== 'open', 4000);
    expect(tops(g, o.tasks.map((t) => t.col)).every((h) => h === TOP + 2)).toBe(true);
    expect(earth(g)).toBe(base);
    const lowered: number[] = [];
    for (let c = 0; c < before.length; c++) if (g.terrain.top[c] < before[c]) lowered.push(c);
    for (const c of lowered)
      for (const t of o.tasks)
        expect(Math.max(Math.abs((c % W) - (t.col % W)), Math.abs(Math.floor(c / W) - Math.floor(t.col / W)))).toBeGreaterThanOrEqual(3);
  });

  it('trench spoil feeds the berm, so nothing outside the trench is lowered', () => {
    const g = new Game(makeLevel());
    const trench = g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 20, z1: 10, depth: 2 })!;
    const berm = g.orders.add({ kind: 'berm', x0: 10, z0: 14, x1: 20, z1: 14, height: 1 })!;
    const before = g.terrain.top.slice();
    g.startPrepare();
    runUntil(g, () => trench.status !== 'open' && berm.status !== 'open', 6000);
    expect(tops(g, berm.tasks.map((t) => t.col)).every((h) => h === TOP + 1)).toBe(true);
    const trenchCols = new Set(trench.tasks.map((t) => t.col));
    for (let c = 0; c < before.length; c++)
      if (g.terrain.top[c] < before[c]) expect(trenchCols.has(c)).toBe(true);
  });

  it('dam levels a crest across a dip', () => {
    const g = new Game(makeLevel());
    fill(g.world, 14, 7, 16, 16, 8, 16, Mat.AIR); // dip: column 14..16 at z = 16 drops to top 5
    g.terrain.refresh();
    const o = g.orders.add({ kind: 'dam', x0: 8, z0: 16, x1: 22, z1: 16, priority: 4 })!;
    const crest = TOP + 1;
    g.startPrepare();
    runUntil(g, () => o.status !== 'open', 4000);
    expect(o.tasks.every((t) => g.terrain.top[t.col] === crest)).toBe(true);
  });

  it('road grades to the interpolated line and speeds walking', () => {
    const g = new Game(makeLevel());
    fill(g.world, 20, TOP, 26, 20, TOP, 26, Mat.SOIL); // raise the far end by one
    g.terrain.refresh();
    const o = g.orders.add({ kind: 'road', x0: 2, z0: 26, x1: 20, z1: 26 })!;
    const n = o.tasks.length;
    o.tasks.forEach((t, k) => {
      expect(t.targetTop).toBe(Math.round(TOP + k / (n - 1)));
    });
    g.startPrepare();
    runUntil(g, () => o.status !== 'open', 4000);
    expect(o.tasks.every((t) => g.terrain.top[t.col] === t.targetTop)).toBe(true);
    expect(o.tasks.every((t) => g.orders.road[t.col] === 1)).toBe(true);

    const walk = (z: number): number => {
      const v: Villager = g.villagers[0];
      v.x = 2;
      v.z = z;
      v.path = findPath(g.terrain, 2, z, 20, z);
      v.pathPos = 0;
      v.cooldown = 0;
      let t = 0;
      while (v.path !== null && t < 500) {
        g.step();
        t++;
      }
      return t;
    };
    const onRoad = walk(26);
    const offRoad = walk(29);
    expect(onRoad).toBeLessThan(offRoad * 0.65);
  });
});

describe('labour', () => {
  it('a priority-5 order is finished before a priority-1 order is touched, and setPriority flips it', () => {
    // Returns whether the high-priority order finished before the low one was touched.
    const run = (flip: boolean): boolean => {
      const g = new Game(makeLevel({ residents: [1, 0] }));
      const a = g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 15, z1: 10, depth: 1, priority: 5 })!;
      const b = g.orders.add({ kind: 'trench', x0: 10, z0: 22, x1: 15, z1: 22, depth: 1, priority: 1 })!;
      if (flip) {
        g.orders.setPriority(a.id, 1);
        g.orders.setPriority(b.id, 5);
      }
      const hi = flip ? b : a;
      const lo = flip ? a : b;
      const loCols = lo.tasks.map((t) => t.col);
      g.startPrepare();
      let touched = false;
      for (let t = 0; hi.status === 'open' && t < 4000; t++) {
        g.step();
        if (!loCols.every((c) => g.terrain.top[c] === TOP)) touched = true;
      }
      return hi.status === 'done' && !touched;
    };
    expect(run(false)).toBe(true);
    expect(run(true)).toBe(true);
  });

  it('one worker takes at least DIG_TICKS per cell, and rock is slower than soil', () => {
    const soilTicks = (rock: boolean): number => {
      const level = makeLevel({ residents: [1, 0] });
      if (rock) fill(level.world, 10, 6, 12, 14, 6, 12, Mat.ROCK);
      const g = new Game(level);
      const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 14, z1: 12, depth: 1 })!;
      g.startPrepare();
      return runUntil(g, () => o.status !== 'open', 4000);
    };
    const soil = soilTicks(false);
    const rock = soilTicks(true);
    expect(soil).toBeGreaterThanOrEqual(5 * DIG_TICKS[Mat.SOIL]!);
    expect(rock).toBeGreaterThanOrEqual(5 * DIG_TICKS[Mat.ROCK]!);
    expect(rock).toBeGreaterThan(soil);
  });

  it('an obsidian column is skipped and the order stays open while the rest finish', () => {
    const level = makeLevel();
    level.world.set(12, 6, 12, Mat.OBSIDIAN);
    const g = new Game(level);
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 14, z1: 12, depth: 1 })!;
    g.startPrepare();
    for (let t = 0; t < 2000; t++) g.step();
    expect(o.status).toBe('open');
    expect(o.tasks.filter((t) => t.col !== col(12, 12)).every((t) => g.terrain.top[t.col] === TOP - 1)).toBe(true);
    expect(g.terrain.top[col(12, 12)]).toBe(TOP);
  });

  it('an idle villager standing on a fill column steps off so the placement goes ahead', () => {
    const g = new Game(makeLevel({ residents: [1, 1] }));
    const o = g.orders.add({ kind: 'berm', x0: 12, z0: 10, x1: 12, z1: 10, height: 1 });
    if (!o) throw new Error('berm rejected');
    g.startPrepare();
    const idleOne = (): Villager | undefined => g.villagers.find((v) => v.id !== o.tasks[0].claimedBy && v.task === -1 && v.carrying === 0);
    runUntil(g, () => o.tasks[0].claimedBy >= 0 && idleOne() !== undefined, 200);
    const idle = idleOne();
    if (!idle) throw new Error('no idle villager');
    idle.x = 12;
    idle.z = 10;
    idle.path = null;
    runUntil(g, () => o.status === 'done', 2000);
    expect(g.terrain.top[col(12, 10)]).toBe(TOP + 1);
    expect(idle.x + idle.z * W).not.toBe(col(12, 10));
  });

  it('never digs borrow pits or dumps spoil at the safe point', () => {
    const g = new Game(makeLevel());
    const near = [col(SAFE.x, SAFE.z), col(SAFE.x - 1, SAFE.z), col(SAFE.x, SAFE.z - 1), col(SAFE.x - 2, SAFE.z - 2)];
    const before = tops(g, near);
    const o = g.orders.add({ kind: 'berm', x0: 24, z0: 31, x1: 31, z1: 31, height: 2 });
    if (!o) throw new Error('berm rejected');
    g.startPrepare();
    runUntil(g, () => o.status === 'done', 20000);
    expect(tops(g, near)).toEqual(before);
  });

  it('cancel releases the workers, who dump what they carry', () => {
    const g = new Game(makeLevel());
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 20, z1: 12, depth: 2 })!;
    const base = earth(g);
    g.startPrepare();
    runUntil(g, () => g.villagers.some((v) => v.carrying > 0), 2000);
    g.orders.cancel(o.id);
    expect(o.status).toBe('cancelled');
    g.step();
    expect(o.tasks.every((t) => t.claimedBy === -1)).toBe(true);
    expect(g.villagers.every((v) => v.task === -1 || v.task < 0)).toBe(true);
    for (let t = 0; t < 1000 && g.villagers.some((v) => v.carrying > 0); t++) g.step();
    expect(g.villagers.every((v) => v.carrying === 0)).toBe(true);
    expect(earth(g)).toBe(base);
  });

  it('a worker beside lava drops its claim and steps away', () => {
    const g = new Game(makeLevel({ residents: [1, 0] }));
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 14, z1: 12, depth: 1 })!;
    g.startPrepare();
    const v = g.villagers[0];
    runUntil(g, () => v.work > 0 && v.task >= 0, 2000);
    const site = o.tasks.find((t) => t.claimedBy === v.id)!;
    const nb = [col(v.x + 1, v.z), col(v.x - 1, v.z)].find((c) => !o.tasks.some((t) => t.col === c))!;
    g.world.set(nb % W, g.terrain.top[nb], Math.floor(nb / W), Mat.LAVA);
    const before = [v.x, v.z];
    g.step();
    g.step();
    expect(v.task).toBe(-1);
    expect(site.claimedBy).toBe(-1);
    for (let t = 0; t < 40 && v.x === before[0] && v.z === before[1]; t++) g.step();
    expect(v.x !== before[0] || v.z !== before[1]).toBe(true);
  });

  it('charge: dynamite is fetched, fuse runs FUSE_TICKS, and the blast carves a crater', () => {
    const g = new Game(makeLevel({ residents: [1, 0] }));
    g.startPrepare();
    const o = g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 2 })!;
    runUntil(g, () => o.fuse >= 0, 2000);
    const crater: number[] = [];
    for (let y = 5; y <= 7; y++)
      for (let z = 18; z <= 22; z++)
        for (let x = 18; x <= 22; x++)
          if ((x - 20) ** 2 + (y - 6) ** 2 + (z - 20) ** 2 <= 4 && PROPS[g.world.get(x, y, z)].phase === 'static')
            crater.push(g.world.idx(x, y, z));
    expect(crater.length).toBeGreaterThan(0);
    const placed = g.world.tick;
    for (let k = 0; k < FUSE_TICKS - 1; k++) g.step();
    expect(o.status).toBe('open');
    g.step();
    expect(o.status).toBe('done');
    expect(g.world.tick - placed).toBe(FUSE_TICKS);
    for (const i of crater) expect([Mat.AIR, Mat.GRAVEL]).toContain(g.world.cells[i]);
  });

  it('phase gating: trench is refused in eruption, charge and evacuate are accepted, survey orders wait', () => {
    const g = new Game(makeLevel({ prepTicks: 5, eruptionTicks: 50 }));
    const trench = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 14, z1: 12, depth: 1 });
    expect(trench).not.toBeNull();
    const h0 = g.hash();
    for (let i = 0; i < 20; i++) g.step();
    expect(g.hash()).toBe(h0);
    expect(trench!.tasks.every((t) => g.terrain.top[t.col] === TOP)).toBe(true);

    g.startPrepare();
    while (g.phase !== 'eruption') g.step();
    expect(g.orders.add({ kind: 'trench', x0: 10, z0: 20, x1: 14, z1: 20, depth: 1 })).toBeNull();
    expect(g.orders.add({ kind: 'berm', x0: 10, z0: 20, x1: 14, z1: 20, height: 1 })).toBeNull();
    expect(g.orders.add({ kind: 'dam', x0: 10, z0: 20, x1: 14, z1: 20 })).toBeNull();
    expect(g.orders.add({ kind: 'road', x0: 10, z0: 20, x1: 14, z1: 20 })).toBeNull();
    expect(g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 1 })).not.toBeNull();
    expect(g.orders.add({ kind: 'evacuate' })).not.toBeNull();
    runUntil(g, () => g.phase === 'over', 5000);
    expect(g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 1 })).toBeNull();
  });
});

describe('determinism', () => {
  it('the same level and orders give the same hash after 800 steps', () => {
    const build = (): Game => {
      const g = new Game(makeLevel({ residents: [2, 2], prepTicks: 100000 }));
      g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 20, z1: 12, depth: 2, priority: 4 });
      g.orders.add({ kind: 'berm', x0: 10, z0: 20, x1: 20, z1: 20, height: 1 });
      g.orders.add({ kind: 'charge', x: 26, z: 16, radius: 2, priority: 2 });
      g.startPrepare();
      return g;
    };
    const a = build();
    const b = build();
    for (let t = 1; t <= 800; t++) {
      a.step();
      b.step();
      if (t === 400) expect(a.hash()).toBe(b.hash());
    }
    expect(a.hash()).toBe(b.hash());
  });
});

// Gameplay level: a corridor (z 11..20) between rock ridges. The huts sit at its west end. The vent sits on a
// mound at the east end; its lava runs west across a basin and over a 2-high rock wall at x = 16 that walkers
// cannot climb, so nothing is drawn onto the far side of the berm.
const GW = 40;
const GH = 24;
const GD = 32;
function lavaLevel(prepTicks: number, eruptionTicks: number): Level {
  const w = new World(GW, GH, GD, 11);
  fill(w, 0, 0, 0, GW - 1, 2, GD - 1, Mat.ROCK);
  fill(w, 0, 3, 0, GW - 1, 6, GD - 1, Mat.SOIL);
  fill(w, 0, 7, 0, GW - 1, 13, 10, Mat.ROCK);
  fill(w, 0, 7, 21, GW - 1, 13, GD - 1, Mat.ROCK);
  fill(w, 16, 7, 11, 16, 8, 20, Mat.ROCK);
  // The mound rises one column per column from x = 19 to the vent at its summit (top 13).
  const summit = 19 + 13 - 8;
  for (let x = 19; x <= summit; x++) fill(w, x, 7, 11, x, Math.min(13, 8 + x - 19) - 1, 20, Mat.SOIL);
  fill(w, summit + 1, 7, 11, GW - 1, 13, 20, Mat.ROCK);
  fill(w, 3, 7, 12, 5, 8, 14, Mat.WOOD);
  fill(w, 3, 7, 17, 5, 8, 19, Mat.WOOD);
  return {
    seed: 11,
    world: w,
    vents: [{ x: summit, y: 13, z: 15, rate: 1 }],
    buildings: [
      { x: 3, z: 12, w: 3, d: 3, value: 10, residents: 3 },
      { x: 3, z: 17, w: 3, d: 3, value: 10, residents: 3 },
    ],
    safe: { x: 1, z: 15 },
    prepTicks,
    eruptionTicks,
    budget: 0,
  };
}

describe('gameplay', () => {
  it('with no intervention the lava takes a hut and the village is lost', () => {
    const g = new Game(lavaLevel(800, 500));
    g.startPrepare();
    while (g.phase !== 'over') g.step();
    expect(g.buildings.some((b) => b.destroyed)).toBe(true);
    expect(g.saved).toBe(false);
  });

  it('a berm ordered in survey keeps the lava out and saves the village', () => {
    const g = new Game(lavaLevel(800, 500));
    const berm = g.orders.add({ kind: 'berm', x0: 14, z0: 11, x1: 14, z1: 20, height: 5 });
    expect(berm).not.toBeNull();
    g.startPrepare();
    while (g.phase !== 'over') g.step();
    expect(berm!.status).toBe('done');
    expect(g.buildings.some((b) => b.destroyed)).toBe(false);
    expect(g.dead).toBe(0);
    expect(g.saved).toBe(true);
  });
});

describe('firebreak', () => {
  // One row of LEAF canopy along z=10 on the soil top (y=7), from x 10 to 20.
  function canopyLevel(): Level {
    const level = makeLevel();
    for (let x = 10; x <= 20; x++) level.world.set(x, TOP, 10, Mat.LEAF);
    return level;
  }
  const farLeaf = (g: Game): number => {
    let n = 0;
    for (let x = 16; x <= 20; x++) if (g.world.get(x, TOP, 10) === Mat.LEAF) n++;
    return n;
  };

  it('stops a fire at the cut and leaves the far canopy standing', () => {
    const g = new Game(canopyLevel());
    g.startPrepare();
    const o = g.orders.add({ kind: 'clear', x0: 13, z0: 10, x1: 14, z1: 10 })!;
    runUntil(g, () => o.status === 'done', 6000);
    expect(o.status).toBe('done');
    expect(farLeaf(g)).toBe(5);
    g.startEruption();
    g.world.set(10, TOP, 10, Mat.LAVA); // a lava cell lights the first canopy cell
    for (let i = 0; i < 200; i++) g.step();
    expect(farLeaf(g)).toBe(5);
  });

  it('lets the same fire burn the far canopy when no cut is made', () => {
    const g = new Game(canopyLevel());
    g.startPrepare();
    g.startEruption();
    g.world.set(10, TOP, 10, Mat.LAVA); // a lava cell lights the first canopy cell
    for (let i = 0; i < 200; i++) g.step();
    expect(farLeaf(g)).toBe(0);
  });

  it('a berm across the canopy cuts the vegetation first and stands on the ground beneath it', () => {
    const g = new Game(canopyLevel());
    g.startPrepare();
    const o = g.orders.add({ kind: 'berm', x0: 12, z0: 10, x1: 16, z1: 10, height: 2 })!;
    runUntil(g, () => o.status === 'done', 6000);
    expect(o.status).toBe('done');
    for (let x = 12; x <= 16; x++) {
      expect(g.terrain.top[col(x, 10)], `berm top at ${x}`).toBe(TOP + 2);
      for (let y = TOP; y <= TOP + 1; y++) expect(g.world.get(x, y, 10), `${x},${y}`).toBe(Mat.SOIL);
    }
  });
});


describe('labour retries', () => {
  it('an order over unreachable ground costs a bounded number of path searches over 600 ticks', () => {
    // Twenty villagers and a trench in a 3x3 pit whose ring is rock 12 high: no villager can reach a task.
    const level = makeLevel({ residents: [10, 10] });
    for (let x = 13; x <= 17; x++)
      for (let z = 13; z <= 17; z++) {
        const inside = x >= 14 && x <= 16 && z >= 14 && z <= 16;
        if (!inside) fill(level.world, x, TOP, z, x, 12, z, Mat.ROCK);
      }
    const g = new Game(level);
    const o = g.orders.add({ kind: 'trench', x0: 14, z0: 15, x1: 16, z1: 15, depth: 2 })!;
    g.startPrepare();
    const before = pathSearches.n;
    for (let t = 0; t < 600; t++) g.step();
    const searches = pathSearches.n - before;
    expect(g.villagers.length).toBe(20);
    expect(o.status).toBe('open');
    expect(o.tasks.every((tk) => !tk.done)).toBe(true);
    // Each idle villager searches at 15, 45, 105, 225, 345, 465, 585 ticks (the gap doubles to 120): 7 each, plus the
    // one walk to the muster point once it has been idle MUSTER_AFTER ticks.
    expect(searches).toBeLessThanOrEqual(20 * 9);
  });
});

describe('shared columns and in-tick edits (REVIEW 1.5, 1.7)', () => {
  it('never works two open tasks on one column at once, across overlapping orders', () => {
    const g = new Game(makeLevel({ prepTicks: 2000, eruptionTicks: 2000 }));
    g.startPrepare();
    g.orders.add({ kind: 'berm', x0: 12, z0: 10, x1: 12, z1: 16, height: 1 });
    g.orders.add({ kind: 'trench', x0: 12, z0: 12, x1: 12, z1: 18, depth: 1 });
    let sawClaim = false;
    for (let i = 0; i < 400; i++) {
      g.step();
      const claims = new Map<number, number>();
      for (const o of g.orders.orders)
        if (o.status === 'open')
          for (const tk of o.tasks)
            if (!tk.done && tk.claimedBy >= 0) {
              claims.set(tk.col, (claims.get(tk.col) ?? 0) + 1);
              sawClaim = true;
            }
      for (const n of claims.values()) expect(n).toBeLessThanOrEqual(1);
    }
    expect(sawClaim).toBe(true);
  });

  it('removes a road stamp once its column is cut or blasted', () => {
    const g = new Game(makeLevel({ prepTicks: 2000, eruptionTicks: 2000 }));
    g.startPrepare();
    g.orders.add({ kind: 'road', x0: 10, z0: 10, x1: 10, z1: 12 });
    g.step();
    const c = col(10, 11);
    expect(g.orders.road[c]).toBe(1);
    g.explodeAt(10, 6, 11, 1, 'test');
    g.step();
    expect(g.orders.road[c]).toBe(0);
  });

  it('a surface charge blasts where it was set, even when its column is raised before the fuse runs out', () => {
    const g = new Game(makeLevel({ prepTicks: 2000, eruptionTicks: 2000 }));
    g.startPrepare();
    g.orders.add({ kind: 'charge', x: 10, z: 10, radius: 1 });
    let placed: { y?: number } | undefined;
    for (let i = 0; i < 1000 && !placed; i++) {
      g.step();
      placed = g.drainEvents().find((e) => e.kind === 'charge-placed');
    }
    expect(placed).toBeDefined();
    g.world.set(10, 7, 10, Mat.SOIL); // fresh fill on top of the charge's column
    let blast: { y?: number } | undefined;
    for (let i = 0; i < FUSE_TICKS + 5 && !blast; i++) {
      g.step();
      blast = g.drainEvents().find((e) => e.kind === 'blast' && e.cause === 'charge');
    }
    expect(blast?.y).toBe(placed?.y);
  });
});

it('sends successive waves, keeping busy workers until the final evacuation', () => {
  const g = new Game(makeLevel({ residents: [3, 2] }));
  const worker = g.villagers[0];
  worker.carrying = Mat.SOIL;
  g.orders.add({ kind: 'evacuate', wave: true });
  expect(g.crewSize).toBe(2);
  expect(worker.evacuating).toBe(false);
  const first = g.villagers.find(v => v.evacuating)!;
  const route = first.path;
  g.orders.add({ kind: 'evacuate', wave: true });
  expect(g.crewSize).toBe(1);
  expect(worker.evacuating).toBe(false);
  g.orders.add({ kind: 'evacuate' });
  expect(g.crewSize).toBe(0);
  expect(first.path).toBe(route);
  g.startPrepare();
  runUntil(g, () => g.evacuated === 5, 1000);
  expect(g.evacuated).toBe(5);
});
