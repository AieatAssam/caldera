import type { Level } from './level';
import { plainTwin } from './procgen';
import { candidates, cheapestPlainWall, DIVERSION, featured, runPlan, solve, type Outcome, type Plan } from './solver';

export const SLACK = 1.5;
// At most this share of the villagers may die in the solver's plan.
export const MAX_DEAD_SHARE = 0.1;
// Par floor: the cheapest known plan that saves a level must cost at least this share of its budget. The known plans
// are evacuating everyone at preparation tick 0 while building nothing (cost 0, below any floor: checked first, since
// it dominates evacuating any later) and the solver's (par, which SLACK puts at about 2/3 of the budget). A par of 0
// is always too cheap (a budget of 0 would mean unlimited).
export const PAR_FLOOR = 0.15;
// Building nothing and walking everyone to the safe point at once.
export const EVACUATE_FIRST: Plan = { actions: [{ phase: 'prepare', tick: 0, spec: { kind: 'evacuate' } }] };

// Plain lava walls tried by wallWithin (the cheapest by estimate).
const WALL_TRIES = 8;

// On a diversion level, the plain lava wall that also saves it within budget: of the WALL_TRIES cheapest by estimate,
// the one that saves for the least spend ('' when none does). A wall the budget cannot finish may still hold: the part
// that gets built faces the flow. Levels with featured hazards have no plain wall candidates and get ''.
export function wallWithin(level: Level, budget: number): string {
  let best = '';
  let spent = Infinity;
  for (const c of candidates(level).filter((k) => k.counter === '').slice(0, WALL_TRIES)) {
    const o = runPlan(level, c.plan, budget, true);
    if (acceptable(o) && o.spent < spent) {
      best = c.summary;
      spent = o.spent;
    }
  }
  return best;
}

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

// A level is valid when doing nothing loses the village, evacuating alone does not save it, the solver saves it with
// few casualties, par is at least PAR_FLOOR of the budget, and replaying the solver's plan with the player's budget
// (budgetFor(cost)) still saves it. Par is the solver's cost.
// A level with featured hazards or modifiers (see solver.featured) must also need its counter: the par plan of its
// cheapest plain lava wall and the par plan of its plain twin (same island and village, lava only) are both not
// acceptable on it; the solver's plan then always has a counter. A level the solver saves with a diversion must also
// defeat the cheapest plain lava wall run within its budget.
export function validateLevel(level: Level): Validation {
  const baseline = runPlan(level, { actions: [] }, 0, true);
  if (baseline.saved) return { ok: false, reason: 'no-intervention run does not lose', baseline };
  if (acceptable(runPlan(level, EVACUATE_FIRST, 0, true)))
    return { ok: false, reason: 'near free: evacuating at preparation tick 0 and building nothing saves it', baseline };
  const sol = solve(level);
  if (!sol) return { ok: false, reason: 'solver failed: no candidate plan saves the village', baseline };
  const { plan, cost, summary, counter } = sol;
  if (sol.outcome.dead > MAX_DEAD_SHARE * sol.outcome.villagers)
    return { ok: false, reason: 'solver failed: its best plan loses too many villagers', baseline, plan, cost };
  const budget = budgetFor(cost);
  if (cost === 0 || cost < PAR_FLOOR * budget)
    return { ok: false, reason: `near free: par ${cost} of a ${budget} budget`, baseline, plan, cost };
  // A diversion level: the cheapest plain lava wall, held to this level's budget (the diversion's spend + SLACK), loses.
  if (counter === DIVERSION) {
    const wall = cheapestPlainWall(level);
    if (acceptable(runPlan(level, wall.plan, budget, true)))
      return { ok: false, reason: `diversion not needed: a plain lava wall (${wall.summary}) saves it within the budget`, baseline };
  }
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
  const replay = runPlan(level, plan, budget);
  if (!replay.saved) return { ok: false, reason: 'solver plan fails within the budget', baseline, plan, cost, budget };
  return { ok: true, baseline, plan, summary, counter, plainSummary, cost, budget, par: cost };
}
