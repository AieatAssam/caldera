import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level, Vent } from '../src/game/level';
import { Game } from '../src/game/game';
import { COSTS, estimateCost, scoreOf } from '../src/game/economy';
import { MACHINES } from '../src/game/machines';
import type { OrderSpec } from '../src/game/orders';

const W = 32;
const H = 16;
const D = 32;
const SAFE = { x: 28, z: 28 };
const HUT_A: BuildingDef = { x: 4, z: 4, w: 3, d: 3, value: 10, residents: 2 };
const HUT_B: BuildingDef = { x: 4, z: 24, w: 3, d: 3, value: 10, residents: 2 };
const TRENCH: OrderSpec = { kind: 'trench', x0: 12, z0: 10, x1: 12, z1: 14, depth: 2 }; // 5 columns x 2 = 10 cells
const TRENCH_CELLS = 10;

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Rock below y=3, soil from y=3 to y=6, so the ground surface is at y=7.
function groundWorld(h = H): World {
  const w = new World(W, h, D, 7);
  fill(w, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(w, 0, 3, 0, W - 1, 6, D - 1, Mat.SOIL);
  return w;
}

function makeLevel(opts: { budget?: number; residents?: number; world?: World; vents?: Vent[] } = {}): Level {
  const world = opts.world ?? groundWorld();
  fill(world, 4, 7, 4, 6, 8, 6, Mat.WOOD);
  fill(world, 4, 7, 24, 6, 8, 26, Mat.WOOD);
  const r = opts.residents ?? 2;
  return {
    seed: 7,
    world,
    vents: opts.vents ?? [],
    buildings: [{ ...HUT_A, residents: r }, { ...HUT_B, residents: r }],
    safe: SAFE,
    prepTicks: 100000,
    eruptionTicks: 300,
    budget: opts.budget ?? 0,
  };
}

function makeGame(opts: Parameters<typeof makeLevel>[0] = {}): Game {
  return new Game(makeLevel(opts));
}

function run(g: Game, ticks: number): void {
  for (let i = 0; i < ticks; i++) g.step();
}

// Steps until cond holds or max ticks pass; returns ticks used.
function until(g: Game, cond: () => boolean, max: number): number {
  let n = 0;
  while (!cond() && n < max) {
    g.step();
    n++;
  }
  return n;
}

const carriedNothing = (g: Game): boolean => g.villagers.every((v) => v.carrying === 0);

describe('economy: unlimited budget', () => {
  it('accumulates spent, refuses nothing, and a trench costs its digs plus the spoil placements', () => {
    const g = makeGame();
    g.startPrepare();
    const estimate = estimateCost(g, TRENCH);
    expect(estimate).toBe(TRENCH_CELLS * (COSTS.wageDig + COSTS.wagePlace)); // each carried cut pays both wages up front
    const o = g.orders.add(TRENCH)!;
    until(g, () => o.status === 'done' && carriedNothing(g), 6000);
    expect(o.status).toBe('done');
    expect(g.remaining).toBe(Infinity);
    expect(g.canAfford(1e9)).toBe(true);
    expect(g.broke).toBe(false);
    // Every dug unit is placed again on a spoil column, and its placement was reserved when the cut started.
    expect(g.spent).toBe(estimate);
    expect(g.spent).toBe(TRENCH_CELLS * (COSTS.wageDig + COSTS.wagePlace));
  });

  it('a berm with no cut to supply it pays a borrow-pit dig and a placement per fill cell, and the estimate counts both', () => {
    const g = makeGame();
    g.startPrepare();
    const berm: OrderSpec = { kind: 'berm', x0: 12, z0: 18, x1: 15, z1: 18, height: 1 }; // 4 columns, 1 layer each
    const estimate = estimateCost(g, berm);
    expect(estimate).toBe(4 * (COSTS.wageDig + COSTS.wagePlace));
    const o = g.orders.add(berm)!;
    until(g, () => o.status === 'done' && carriedNothing(g), 6000);
    expect(o.status).toBe('done');
    expect(g.spent).toBe(estimate);
  });
});

describe('economy: limited budget', () => {
  it('stops digging when the budget runs out, never overspends, and leaves the order open with villagers idle', () => {
    const budget = 15; // a full trench costs 30; a dig plus its placement costs 3, so about half gets dug
    const g = makeGame({ budget });
    g.startPrepare();
    const o = g.orders.add(TRENCH)!;
    let peak = 0;
    for (let i = 0; i < 1000; i++) {
      g.step();
      peak = Math.max(peak, g.spent);
    }
    expect(peak).toBeLessThanOrEqual(budget);
    expect(g.spent).toBeLessThanOrEqual(budget);
    expect(g.broke).toBe(true);
    expect(o.status).toBe('open');
    const cut = o.tasks.reduce((sum, tk) => sum + (7 - g.terrain.top[tk.col]), 0); // soil layers removed from the 7-high ground
    expect(cut).toBeGreaterThanOrEqual(4);
    expect(cut).toBeLessThanOrEqual(8);
    expect(o.tasks.some((tk) => !tk.done)).toBe(true);
    // Settled: nothing more is spent and nobody is carrying or working.
    const settled = g.spent;
    run(g, 200);
    expect(g.spent).toBe(settled);
    for (const v of g.villagers) {
      expect(v.carrying).toBe(0);
      expect(v.work).toBe(0);
    }
  });

  it('charges a hired machine upfront and refuses a hire it cannot pay for', () => {
    const g = makeGame({ budget: 650 });
    g.startPrepare();
    const m = g.fleet.hire('excavator');
    expect(m).not.toBeNull();
    expect(g.spent).toBe(MACHINES.excavator.hire);
    expect(g.fleet.hire('bulldozer')).toBeNull(); // 300 > 250 remaining
    expect(g.fleet.machines.length).toBe(1);
    expect(g.spent).toBe(MACHINES.excavator.hire);
  });

  it('charges only the missing fuel on refuel, and refuses when it cannot pay', () => {
    const g = makeGame({ budget: 650 });
    g.startPrepare();
    const m = g.fleet.hire('excavator')!; // spent 400, remaining 250
    m.fuel = 400; // 200 units burnt
    expect(g.fleet.refuel(m.id)).toBe(true);
    expect(g.spent).toBe(400 + 200 * COSTS.fuelPerUnit);
    expect(m.fuel).toBe(MACHINES.excavator.fuelTank);
    m.fuel = 0; // 600 units missing, only 50 left
    expect(g.fleet.refuel(m.id)).toBe(false);
    expect(m.fuel).toBe(0);
    expect(g.spent).toBe(600);
  });

  it('hire is still refused during the eruption', () => {
    const g = makeGame();
    g.startPrepare();
    g.startEruption();
    expect(g.fleet.hire('drill')).toBeNull();
    expect(g.spent).toBe(0);
  });

  it('a charge order pays explosive once, and an unaffordable charge is never fetched', () => {
    const charge: OrderSpec = { kind: 'charge', x: 20, z: 20, radius: 1 };
    const paid = makeGame({ budget: 100 });
    paid.startPrepare();
    const o = paid.orders.add(charge)!;
    until(paid, () => o.status === 'done', 3000);
    expect(o.status).toBe('done');
    expect(paid.spent).toBe(COSTS.explosive);

    const poor = makeGame({ budget: COSTS.explosive - 1 });
    poor.startPrepare();
    const p = poor.orders.add(charge)!;
    run(poor, 300);
    expect(p.status).toBe('open');
    expect(p.fuse).toBe(-1);
    expect(poor.spent).toBe(0);
    expect(carriedNothing(poor)).toBe(true);
  });

  it('a pump pays for each pipe column it lays', () => {
    const g = makeGame();
    g.startPrepare();
    g.world.set(20, 7, 20, Mat.WATER); // source pool on the surface at (20,20)
    const pump: OrderSpec = { kind: 'pump', x0: 20, z0: 20, x1: 20, z1: 24 }; // 5 pipe columns
    expect(estimateCost(g, pump)).toBe(5 * COSTS.pipePerColumn);
    const hire = g.fleet.hire('pump')!;
    expect(hire).not.toBeNull();
    const o = g.orders.add(pump)!;
    until(g, () => o.pipe.length === 5, 5000);
    expect(o.pipe.length).toBe(5);
    expect(g.spent).toBe(MACHINES.pump.hire + 5 * COSTS.pipePerColumn);
  });

  it('evacuation works with zero remaining budget', () => {
    const g = makeGame({ budget: 5 });
    g.startPrepare();
    expect(g.charge(5)).toBe(true);
    expect(g.remaining).toBe(0);
    const o = g.orders.add({ kind: 'evacuate' });
    expect(o).not.toBeNull();
    run(g, 800);
    expect(g.evacuated).toBe(g.villagers.length);
    expect(g.spent).toBe(5);
  });
});

describe('economy: score', () => {
  it('scores a saved game with unspent budget, then a casualty, then a lost game', () => {
    const g = makeGame({ budget: 500 }); // two huts of 10 value and 2 residents each
    g.startPrepare();
    expect(g.charge(120)).toBe(true);
    expect(g.saved).toBe(true);
    expect(scoreOf(g)).toEqual({ villagersSaved: 4, casualties: 0, buildingValue: 20, unspent: 380, base: 800, objective: false, bonus: 0, total: 800 });

    g.villagers[0].alive = false;
    expect(g.saved).toBe(true); // 3 of 4 alive
    expect(scoreOf(g)).toEqual({ villagersSaved: 3, casualties: 1, buildingValue: 20, unspent: 380, base: 550, objective: false, bonus: 0, total: 550 });

    g.villagers[1].alive = false;
    g.villagers[2].alive = false;
    expect(g.saved).toBe(false);
    // Lost: the unspent term is 0. 100 + 20 + 0 - 3 * 150.
    expect(scoreOf(g)).toEqual({ villagersSaved: 1, casualties: 3, buildingValue: 20, unspent: 0, base: -330, objective: false, bonus: 0, total: -330 });
  });
});

describe('economy: estimateCost', () => {
  it('returns -1 for rejected specs and 0 for evacuate, and never changes the game', () => {
    const g = makeGame();
    g.startPrepare();
    const before = g.hash();
    expect(estimateCost(g, { ...TRENCH, depth: 9 })).toBe(-1);
    expect(estimateCost(g, { kind: 'charge', x: 20, z: 20, radius: 3 })).toBe(-1);
    expect(estimateCost(g, { kind: 'charge', x: 20, z: 20, radius: 1 })).toBe(COSTS.explosive);
    expect(estimateCost(g, { kind: 'evacuate' })).toBe(0);
    expect(estimateCost(g, TRENCH)).toBeGreaterThan(0);
    expect(g.hash()).toBe(before);
    g.startEruption();
    expect(estimateCost(g, TRENCH)).toBe(-1);
    expect(estimateCost(g, { kind: 'evacuate' })).toBe(0);
    expect(g.orders.orders.length).toBe(0);
  });
});

describe('vents', () => {
  it('a vent on open ground emits into the first air cell above it', () => {
    const g = makeGame({ vents: [{ x: 16, y: 7, z: 16, rate: 1 }] });
    g.startPrepare();
    g.startEruption();
    g.step();
    // The new cell may flow away within the same tick, so look for lava anywhere in the world.
    expect(g.world.cells.includes(Mat.LAVA)).toBe(true);
  });

  it('a vent sealed under 3 cells of rock breaks through, and lava appears above the plug', () => {
    const world = groundWorld();
    fill(world, 15, 7, 15, 17, 9, 17, Mat.ROCK); // 3x3 plug sitting on the ground, vent at its base
    const g = makeGame({ world, vents: [{ x: 16, y: 7, z: 16, rate: 1 }] });
    g.startPrepare();
    g.startEruption();
    let above = false;
    for (let i = 0; i < 8 && !above; i++) {
      g.step();
      above = g.world.get(16, 10, 16) === Mat.LAVA;
    }
    expect(above).toBe(true);
  });

  it('a vent buried deeper than 12 cells melts only its 13-cell reach, then emits nothing', () => {
    const world = groundWorld(24);
    fill(world, 15, 7, 15, 17, 21, 17, Mat.ROCK); // 15-high rock column over the vent
    const g = makeGame({ world, vents: [{ x: 16, y: 7, z: 16, rate: 1 }] });
    g.startPrepare();
    g.startEruption();
    run(g, 40);
    let lava = 0;
    for (let y = 0; y < g.world.h; y++) if (g.world.get(16, y, 16) === Mat.LAVA) lava++;
    expect(lava).toBe(13); // y = 7..19 (vent cell plus 12 above it)
    expect(g.world.get(16, 20, 16)).toBe(Mat.ROCK);
  });
});

describe('fumes', () => {
  // A 3x3 pit two cells deep (floor at y=5), FUMES filling it to y=6. The pit's centre column is a rise.
  function pitWorld(): World {
    const world = groundWorld();
    fill(world, 14, 5, 14, 16, 6, 16, Mat.AIR);
    fill(world, 14, 5, 14, 16, 6, 16, Mat.FUMES);
    fill(world, 15, 5, 15, 15, 6, 15, Mat.SOIL);
    return world;
  }

  it('kills a villager standing in a fume-filled pit and spares one on the rise above it', () => {
    const g = makeGame({ world: pitWorld() });
    g.startPrepare();
    const pitter = g.villagers[0];
    const riser = g.villagers[1];
    pitter.x = 14;
    pitter.z = 14;
    riser.x = 15;
    riser.z = 15;
    g.step();
    // The pit column's top skips the gas, so the fumes do not make it ground.
    expect(g.terrain.top[14 + 14 * W]).toBe(5);
    run(g, 40);
    expect(pitter.alive).toBe(false);
    expect(riser.alive).toBe(true);
  });
});

describe('determinism', () => {
  function scenario(budget: number): string {
    const g = makeGame({ budget });
    g.startPrepare();
    g.orders.add(TRENCH);
    g.fleet.hire('excavator');
    run(g, 600);
    return g.hash();
  }

  it('is identical across runs with the same budget, and differs when the budget differs', () => {
    const a = scenario(800);
    expect(scenario(800)).toBe(a);
    expect(scenario(801)).not.toBe(a);
  });
});

describe('economy: firebreak estimate', () => {
  it('prices a clear as the cells of canopy above the ground it strips', () => {
    const world = new World(W, H, D, 7);
    for (let y = 0; y <= 2; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) world.set(x, y, z, Mat.ROCK);
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) world.set(x, 3, z, Mat.SOIL);
    for (let x = 12; x <= 14; x++) world.set(x, 4, 10, Mat.LEAF);
    const level: Level = { seed: 1, world, vents: [], buildings: [HUT_A, HUT_B], safe: SAFE, prepTicks: 10, eruptionTicks: 10, budget: 0 };
    const g = new Game(level);
    const clear: OrderSpec = { kind: 'clear', x0: 12, z0: 10, x1: 14, z1: 10 };
    expect(estimateCost(g, clear)).toBe(3 * COSTS.wageDig);
  });
});


describe('economy: a cut and its placement are paid together (REVIEW 1.7)', () => {
  it('with a budget that cannot pay for a cut and its placement, no cut starts and the order says out of funds', () => {
    const g = makeGame({ budget: 2 }); // a dig plus its placement costs 3
    g.startPrepare();
    const o = g.orders.add(TRENCH)!;
    let digs = 0;
    for (let i = 0; i < 200; i++) {
      g.step();
      digs += g.drainEvents().filter((e) => e.kind === 'dig').length;
    }
    expect(digs).toBe(0);
    expect(g.spent).toBe(0);
    expect(o.status).toBe('open');
    expect(o.blocked).toBe('out of funds');
  });

  it('an affordable order is not marked blocked', () => {
    const g = makeGame({ budget: 1000 });
    g.startPrepare();
    const o = g.orders.add(TRENCH)!;
    g.step();
    expect(o.blocked).toBeNull();
  });
});
