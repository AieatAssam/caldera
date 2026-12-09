import type { Level } from './level';
import { runPlan, solve, type Outcome, type Plan } from './solver';

export const SLACK = 1.5;
// At most this share of the villagers may die in the solver's plan.
const MAX_DEAD_SHARE = 0.1;

export function budgetFor(cost: number): number {
  return Math.ceil((cost * SLACK) / 10) * 10;
}

export interface Validation {
  ok: boolean;
  reason?: string;
  baseline: Outcome;
  plan?: Plan;
  summary?: string;
  cost?: number;
  budget?: number;
  par?: number;
}

// A level is valid when doing nothing loses the village, the solver saves it with few casualties, and replaying the
// solver's plan with the player's budget (budgetFor(cost)) still saves it. Par is the solver's cost.
export function validateLevel(level: Level): Validation {
  const baseline = runPlan(level, { actions: [] }, 0, true);
  if (baseline.saved) return { ok: false, reason: 'no-intervention run does not lose', baseline };
  const sol = solve(level);
  if (!sol) return { ok: false, reason: 'solver failed: no candidate plan saves the village', baseline };
  const { plan, cost, summary } = sol;
  if (sol.outcome.dead > MAX_DEAD_SHARE * sol.outcome.villagers)
    return { ok: false, reason: 'solver failed: its best plan loses too many villagers', baseline, plan, cost };
  const budget = budgetFor(cost);
  const replay = runPlan(level, plan, budget);
  if (!replay.saved) return { ok: false, reason: 'solver plan fails within the budget', baseline, plan, cost, budget };
  return { ok: true, baseline, plan, summary, cost, budget, par: cost };
}
