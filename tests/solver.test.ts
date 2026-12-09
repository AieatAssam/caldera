import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { BIOMES, HAZARDS, MODIFIERS, type BuildingDef, type Level } from '../src/game/level';
import { LEVELS, LEVEL_COUNT, validatedLevel } from '../src/game/levels';
import { generateLevel } from '../src/game/procgen';
import { applyPlan, cheapestPlainWall, DIVERSION, featured, NOT_DECISIVE, PRESSURE_ONLY, runPlan, solve, starterSpec, type Plan } from '../src/game/solver';
import { acceptable, budgetFor, EVACUATE_FIRST, PAR_FLOOR, validateLevel } from '../src/game/validate';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';

// Written straight to stdout so the summary shows for a passing test. (No @types/node here.)
declare const process: { stdout: { write(s: string): void } };

const SEEDS_CHECKED = 50;
// Plan families: a level's counter (the measures its plan adds to a lava wall), or a plain lava wall.
const family = (e: (typeof LEVELS)[number]): string => e.counter || 'lava wall';

// The level a campaign entry was validated as.
function levelOf(entry: (typeof LEVELS)[number]): Level {
  return generateLevel(entry.seed, { biome: entry.biome, hazards: entry.hazards, modifiers: entry.modifiers });
}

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
  it('holds 65 entries with budget = budgetFor(cost), par = cost, distinct seeds and at least 6 plan families, none above half', () => {
    expect(LEVEL_COUNT).toBe(65);
    expect(new Set(LEVELS.map((e) => e.seed)).size).toBe(LEVEL_COUNT);
    for (const e of LEVELS) {
      expect(e.budget).toBe(budgetFor(e.cost));
      expect(e.par).toBe(e.cost);
    }
    const families = new Map<string, number>();
    for (const e of LEVELS) families.set(family(e), (families.get(family(e)) ?? 0) + 1);
    expect(families.size).toBeGreaterThanOrEqual(6);
    for (const [f, n] of families) expect(n, `family ${f}`).toBeLessThanOrEqual(LEVEL_COUNT / 2);
    const level = validatedLevel(0);
    expect(level.seed).toBe(LEVELS[0].seed);
    expect(level.budget).toBe(LEVELS[0].budget);
    expect(level.biome).toBe('jungle');
    expect(level.hazards).toEqual(['lava']);
    expect(level.modifiers).toEqual([]);
  });

  it('covers every biome, hazard and modifier, each featured one with its counter (exclusions listed by name)', () => {
    // Pressure only (no counter of their own) and not decisive (no plan beats a lava wall on it): present, not featured.
    // Lahar joined flood after measurement: the cheapest plain wall saved 23 of 24 slot-28 glacier seeds before the
    // 425eb93 rule changes and all 24 after (see DECISIONS.md, 'Lahar, par floor').
    expect(PRESSURE_ONLY).toEqual(['night', 'rain', 'ashfall']);
    expect(NOT_DECISIVE).toEqual(['flood', 'lahar']);
    const biomes = new Set(LEVELS.map((e) => e.biome));
    const present = new Set([...LEVELS.flatMap((e) => e.hazards), ...LEVELS.flatMap((e) => e.modifiers)]);
    for (const b of BIOMES) expect(biomes.has(b), `biome ${b}`).toBe(true);
    for (const k of [...HAZARDS, ...MODIFIERS]) expect(present.has(k), `${k}`).toBe(true);
    const countered = new Set(LEVELS.flatMap((e) => (e.counter ? featured(e) : [])));
    for (const k of [...HAZARDS, ...MODIFIERS].filter((k) => k !== 'lava' && !PRESSURE_ONLY.includes(k) && !NOT_DECISIVE.includes(k)))
      expect(countered.has(k), `${k} countered somewhere`).toBe(true);
    for (const [i, e] of LEVELS.entries())
      if (e.counter === DIVERSION) expect(featured(e), `level ${i} diversion`).toEqual([]);
      else expect(e.counter !== '', `level ${i} counter`).toBe(featured(e).length > 0);
  });

  it(
    'has at least 6 diversion levels, the first within levels 4-8; on each the cheapest plain wall held to its budget loses',
    () => {
      const div = [...LEVELS.entries()].filter(([, e]) => e.counter === DIVERSION);
      expect(div.length).toBeGreaterThanOrEqual(6);
      expect(div[0][0]).toBeGreaterThanOrEqual(4);
      expect(div[0][0]).toBeLessThanOrEqual(8);
      // Difficulty rises: the cheapest cut is taught first and the costliest (the cut plus plug) comes last.
      const pars = div.map(([, e]) => e.par);
      expect(pars).toEqual([...pars].sort((a, b) => a - b));
      expect(LEVELS[0].counter).toBe('');
      for (const [i, e] of div) {
        const level = levelOf(e);
        expect(acceptable(runPlan(level, cheapestPlainWall(level).plan, e.budget, true)), `level ${i} wall`).toBe(false);
      }
    },
    600_000,
  );

  it(
    'introduces the pyroclastic flow (3 levels) and the lateral blast (2) after level 20, one new thing each, countered by a shelter that the plain wall lacks',
    () => {
      const pyro = [...LEVELS.entries()].filter(([, e]) => e.hazards.includes('pdc') || e.hazards.includes('blast'));
      expect(pyro.filter(([, e]) => e.hazards.includes('pdc')).length).toBeGreaterThanOrEqual(3);
      expect(pyro.filter(([, e]) => e.hazards.includes('blast')).length).toBeGreaterThanOrEqual(2);
      for (const [i, e] of pyro) {
        expect(i, `level ${i}`).toBeGreaterThan(20);
        expect(e.hazards.length, `level ${i} hazards`).toBe(2);
        expect(e.modifiers, `level ${i} modifiers`).toEqual([]);
        expect(e.counter, `level ${i} counter`).toBe('shelter');
        const level = levelOf(e);
        expect(acceptable(runPlan(level, cheapestPlainWall(level).plan, 0, true)), `level ${i} plain wall`).toBe(false);
      }
      // The first one comes before the first blast.
      expect(pyro[0][1].hazards).toContain('pdc');
    },
    600_000,
  );

  it(
    'no level is near free: evacuating at preparation tick 0 and building nothing loses every one, and par clears the floor',
    () => {
      for (const [i, entry] of LEVELS.entries()) {
        expect(acceptable(runPlan(levelOf(entry), EVACUATE_FIRST, 0, true)), `level ${i} evacuation alone`).toBe(false);
        expect(entry.par, `level ${i} par`).toBeGreaterThanOrEqual(PAR_FLOOR * entry.budget);
        expect(entry.par, `level ${i} par`).toBeGreaterThan(0);
      }
    },
    600_000,
  );

  it(
    `re-proves the first ${SEEDS_CHECKED} campaign levels from scratch: doing nothing loses, a fresh solve wins within budget`,
    () => {
      const t0 = performance.now();
      let costs = 0;
      let dead = 0;
      for (const entry of LEVELS.slice(0, SEEDS_CHECKED)) {
        const level = levelOf(entry);
        expect(runPlan(level, { actions: [] }, 0, true).saved, `seed ${entry.seed} baseline`).toBe(false);
        const sol = solve(level);
        if (!sol) throw new Error(`seed ${entry.seed}: solver found nothing`);
        expect(sol.cost, `seed ${entry.seed} cost`).toBe(entry.cost);
        expect(sol.counter, `seed ${entry.seed} counter`).toBe(entry.counter);
        for (const a of sol.plan.actions) expect(starterSpec(a.spec), `seed ${entry.seed} ${a.spec.kind}`).toBe(true);
        const g = replay(levelOf(entry), sol.plan, entry.budget);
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
    // ~5.5 min locally (budget 8); GitHub's runners take about twice as long.
    1_500_000,
  );
});

describe('solver', () => {
  it('is deterministic: the same seed gives a deep-equal plan, and a plan replays to the same hash', () => {
    const level = levelOf(LEVELS[0]);
    const a = solve(level);
    const b = solve(level);
    expect(a).not.toBeNull();
    expect(b?.plan).toEqual(a?.plan);
    if (!a) return;
    expect(runPlan(level, a.plan).hash).toBe(runPlan(level, a.plan).hash);
  }, 120_000);

  it('plans replay through the public API on a fresh Game to exactly the outcome the solver reported', () => {
    const sol = solve(levelOf(LEVELS[1]));
    if (!sol) throw new Error('solver found nothing');
    const g = replay(levelOf(LEVELS[1]), sol.plan, 0);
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
