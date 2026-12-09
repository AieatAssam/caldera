import type { Level } from './level';
import { plainTwin } from './procgen';
import { cheapestPlainWall, featured, runPlan, solve, type Outcome, type Plan } from './solver';

export const SLACK = 1.5;
// At most this share of the villagers may die in the solver's plan.
export const MAX_DEAD_SHARE = 0.1;

export function budgetFor(cost: number): number {
  return Math.ceil((cost * SLACK) / 10) * 10;
}

export interface Validation {
  ok: boolean;
  reason?: string;
  baseline: Outcome;
  plan?: Plan;
  summary?: string;
  counter?: string;
  plainSummary?: string; // featured levels: the plain lava par plan that this level defeats
  cost?: number;
  budget?: number;
  par?: number;
}

// Whether a plan's outcome is good enough to be par: the village saved with at most MAX_DEAD_SHARE dead.
export function acceptable(o: Outcome): boolean {
  return o.saved && o.dead <= MAX_DEAD_SHARE * o.villagers;
}

// A level is valid when doing nothing loses the village, the solver saves it with few casualties, and replaying the
// solver's plan with the player's budget (budgetFor(cost)) still saves it. Par is the solver's cost.
// A level with featured hazards or modifiers (see solver.featured) must also need its counter: the par plan of its
// cheapest plain lava wall and the par plan of its plain twin (same island and village, lava only) are both not
// acceptable on it; the solver's plan then always has a counter.
export function validateLevel(level: Level): Validation {
  const baseline = runPlan(level, { actions: [] }, 0, true);
  if (baseline.saved) return { ok: false, reason: 'no-intervention run does not lose', baseline };
  const sol = solve(level);
  if (!sol) return { ok: false, reason: 'solver failed: no candidate plan saves the village', baseline };
  const { plan, cost, summary, counter } = sol;
  if (sol.outcome.dead > MAX_DEAD_SHARE * sol.outcome.villagers)
    return { ok: false, reason: 'solver failed: its best plan loses too many villagers', baseline, plan, cost };
  // The twin check comes after the solve: most rejected seeds fail the solve, and the twin costs a second one.
  let plainSummary: string | undefined;
  if (featured(level).length > 0) {
    const wall = cheapestPlainWall(level);
    if (acceptable(runPlan(level, wall.plan, 0, true)))
      return { ok: false, reason: `hazard does not matter: a plain lava wall (${wall.summary}) saves it`, baseline };
    const twin = plainTwin(level);
    if (!twin) return { ok: false, reason: 'no plain twin with the same village', baseline };
    const plain = solve(twin);
    if (!plain) return { ok: false, reason: 'the plain twin has no lava plan', baseline };
    plainSummary = plain.summary;
    if (acceptable(runPlan(level, plain.plan, 0, true)))
      return { ok: false, reason: `hazard does not matter: the plain lava plan (${plain.summary}) saves it`, baseline };
  }
  const budget = budgetFor(cost);
  const replay = runPlan(level, plan, budget);
  if (!replay.saved) return { ok: false, reason: 'solver plan fails within the budget', baseline, plan, cost, budget };
  return { ok: true, baseline, plan, summary, counter, plainSummary, cost, budget, par: cost };
}
