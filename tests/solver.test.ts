import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import type { BuildingDef, Level } from '../src/game/level';
import { LEVELS, LEVEL_COUNT, validatedLevel } from '../src/game/levels';
import { generateLevel } from '../src/game/procgen';
import { applyPlan, runPlan, solve, starterSpec, type Plan } from '../src/game/solver';
import { budgetFor, validateLevel } from '../src/game/validate';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';

// Written straight to stdout so the summary shows for a passing test. (No @types/node here.)
declare const process: { stdout: { write(s: string): void } };

const SEEDS_CHECKED = 50;

// Replays a plan on a brand-new Game through the player's API only: orders, startPrepare, step.
function replay(level: Level, plan: Plan, budget: number): Game {
  const g = new Game(level);
  g.budget = budget;
  applyPlan(g, plan);
  g.startPrepare();
  while (g.phase !== 'over') {
    applyPlan(g, plan);
    g.step();
  }
  return g;
}

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Flat 40x40 island (ground top 7) with three 3x3 huts around (8..16, 8..16) and the safe point at (34, 34).
function handLevel(vent: { x: number; y: number; z: number; rate: number }, carve: (w: World) => void): Level {
  const w = new World(40, 24, 40, 5);
  fill(w, 0, 0, 0, 39, 2, 39, Mat.ROCK);
  fill(w, 0, 3, 0, 39, 6, 39, Mat.SOIL);
  carve(w);
  const buildings: BuildingDef[] = [
    { x: 8, z: 8, w: 3, d: 3, value: 100, residents: 2 },
    { x: 14, z: 8, w: 3, d: 3, value: 100, residents: 2 },
    { x: 8, z: 14, w: 3, d: 3, value: 100, residents: 2 },
  ];
  for (const b of buildings) fill(w, b.x, 7, b.z, b.x + b.w - 1, 8, b.z + b.d - 1, Mat.WOOD);
  return { seed: 5, world: w, vents: [vent], buildings, safe: { x: 34, z: 34 }, prepTicks: 300, eruptionTicks: 400, budget: 0 };
}

describe('validated level list', () => {
  it('holds at least 50 entries in seed order with budget = budgetFor(cost) and par = cost', () => {
    expect(LEVEL_COUNT).toBeGreaterThanOrEqual(SEEDS_CHECKED);
    for (let k = 0; k < LEVEL_COUNT; k++) {
      const e = LEVELS[k];
      if (k > 0) expect(e.seed).toBeGreaterThan(LEVELS[k - 1].seed);
      expect(e.budget).toBe(budgetFor(e.cost));
      expect(e.par).toBe(e.cost);
    }
    const level = validatedLevel(0);
    expect(level.seed).toBe(LEVELS[0].seed);
    expect(level.budget).toBe(LEVELS[0].budget);
  });

  it(
    `re-proves the first ${SEEDS_CHECKED} entries from scratch: doing nothing loses, a fresh solve wins within budget`,
    () => {
      const t0 = performance.now();
      let costs = 0;
      let dead = 0;
      for (const entry of LEVELS.slice(0, SEEDS_CHECKED)) {
        const level = generateLevel(entry.seed);
        expect(runPlan(level, { actions: [] }, 0, true).saved, `seed ${entry.seed} baseline`).toBe(false);
        const sol = solve(level);
        if (!sol) throw new Error(`seed ${entry.seed}: solver found nothing`);
        expect(sol.cost, `seed ${entry.seed} cost`).toBe(entry.cost);
        for (const a of sol.plan.actions) expect(starterSpec(a.spec), `seed ${entry.seed} ${a.spec.kind}`).toBe(true);
        const g = replay(generateLevel(entry.seed), sol.plan, entry.budget);
        expect(g.saved, `seed ${entry.seed} saved`).toBe(true);
        expect(g.spent).toBeLessThanOrEqual(entry.budget);
        expect(g.dead).toBeLessThanOrEqual(0.1 * g.villagers.length);
        expect(g.buildingValueStanding).toBeGreaterThanOrEqual(0.6 * g.buildingValueTotal);
        costs += sol.cost;
        dead += g.dead;
      }
      const sec = (performance.now() - t0) / 1000;
      process.stdout.write(
        `solver: ${SEEDS_CHECKED} seeds, ${sec.toFixed(1)} s, mean cost ${(costs / SEEDS_CHECKED).toFixed(1)}, ` +
          `mean casualties ${(dead / SEEDS_CHECKED).toFixed(2)}\n`,
      );
    },
    560_000,
  );
});

describe('solver', () => {
  it('is deterministic: the same seed gives a deep-equal plan, and a plan replays to the same hash', () => {
    const level = generateLevel(LEVELS[0].seed);
    const a = solve(level);
    const b = solve(level);
    expect(a).not.toBeNull();
    expect(b?.plan).toEqual(a?.plan);
    if (!a) return;
    expect(runPlan(level, a.plan).hash).toBe(runPlan(level, a.plan).hash);
  }, 120_000);

  it('plans replay through the public API on a fresh Game to exactly the outcome the solver reported', () => {
    const seed = LEVELS[1].seed;
    const sol = solve(generateLevel(seed));
    if (!sol) throw new Error('solver found nothing');
    const g = replay(generateLevel(seed), sol.plan, 0);
    expect(g.hash()).toBe(sol.outcome.hash);
    expect([g.saved, g.alive, g.dead, g.evacuated, g.spent, g.buildingValueStanding]).toEqual([
      sol.outcome.saved,
      sol.outcome.alive,
      sol.outcome.dead,
      sol.outcome.evacuated,
      sol.outcome.spent,
      sol.outcome.buildingValueStanding,
    ]);
  }, 120_000);
});

describe('validateLevel', () => {
  it('rejects a level whose vent cannot reach the village', () => {
    // The vent sits at the bottom of a 7x7, 5-deep rock pit that holds more than the whole eruption.
    const level = handLevel({ x: 30, y: 2, z: 30, rate: 0.4 }, (w) => fill(w, 27, 2, 27, 33, 6, 33, Mat.AIR));
    const v = validateLevel(level);
    expect(v.ok).toBe(false);
    expect(v.reason).toBe('no-intervention run does not lose');
    expect(v.baseline.saved).toBe(true);
  }, 60_000);

  it('rejects a hopeless level (vent inside the village) because the solver fails', () => {
    const level = handLevel({ x: 12, y: 7, z: 12, rate: 1 }, () => {});
    const v = validateLevel(level);
    expect(v.ok).toBe(false);
    expect(v.baseline.saved).toBe(false);
    expect(v.reason).toMatch(/solver failed/);
  }, 120_000);
});
