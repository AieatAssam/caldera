import { World } from '../sim/world';
import { estimateCost } from './economy';
import { Game } from './game';
import type { Level } from './level';
import type { OrderSpec } from './orders';

// One player order at a phase-relative tick: it is placed just before the step that advances that phase from
// `tick` (survey orders are placed before the prepare phase starts). Plans only ever hold the starting loadout's
// orders: earthworks, evacuate, and radius-1 surface charges (no machines, pumps or drilled charges).
export interface Action {
  phase: 'survey' | 'prepare' | 'eruption';
  tick: number;
  spec: OrderSpec;
}

export interface Plan {
  actions: Action[];
}

export interface Outcome {
  saved: boolean;
  buildingValueStanding: number;
  buildingValueTotal: number;
  villagers: number;
  alive: number;
  dead: number;
  evacuated: number;
  spent: number;
  hash: string;
  // Eruption tick at which the village was first lost, -1 if it never was.
  lossTick: number;
}

export interface Solution {
  plan: Plan;
  outcome: Outcome; // the plan's replay with an unlimited budget
  cost: number; // outcome.spent
  summary: string;
  evaluated: number; // candidate plans simulated
}

const STARTER_ORDERS: readonly OrderSpec['kind'][] = ['trench', 'berm', 'dam', 'road', 'evacuate', 'charge'];

// Whether a spec is in the starting loadout (see Action).
export function starterSpec(spec: OrderSpec): boolean {
  if (spec.kind === 'charge') return (spec.depth ?? 0) === 0 && spec.radius === 1;
  return STARTER_ORDERS.includes(spec.kind);
}

// Deep copy of a level, so every run starts from the same untouched world (the Game mutates level.world).
export function cloneLevel(level: Level): Level {
  const src = level.world;
  const world = new World(src.w, src.h, src.d, 0);
  world.cells.set(src.cells);
  world.meta.set(src.meta);
  world.tick = src.tick;
  world.rng.state = src.rng.state;
  world.chunks = src.chunks.map((c) => ({ cells: Int32Array.from(c.cells), mats: Uint8Array.from(c.mats) }));
  world.wakeAll();
  return {
    ...level,
    world,
    vents: level.vents.map((v) => ({ ...v })),
    buildings: level.buildings.map((b) => ({ ...b })),
    safe: { ...level.safe },
  };
}

// Places every order due now (same phase, same phase tick), in plan order, through the player's OrderBook API.
export function applyPlan(g: Game, plan: Plan): void {
  for (const a of plan.actions) if (a.phase === g.phase && a.tick === g.phaseTick) g.orders.add(a.spec);
}

function outcomeOf(g: Game, lossTick: number): Outcome {
  return {
    saved: g.saved,
    buildingValueStanding: g.buildingValueStanding,
    buildingValueTotal: g.buildingValueTotal,
    villagers: g.villagers.length,
    alive: g.alive,
    dead: g.dead,
    evacuated: g.evacuated,
    spent: g.spent,
    hash: g.hash(),
    lossTick,
  };
}

// Plays a plan on a copy of the level. budget: 0 = unlimited. stopOnLoss ends the run as soon as the village is
// lost (destroyed buildings and deaths are permanent, so that loss is final).
export function runPlan(level: Level, plan: Plan, budget = 0, stopOnLoss = false): Outcome {
  const g = new Game(cloneLevel(level));
  g.budget = budget;
  applyPlan(g, plan);
  g.startPrepare();
  let lossTick = -1;
  while (g.phase !== 'over') {
    applyPlan(g, plan);
    g.step();
    if (lossTick < 0 && !g.saved) {
      lossTick = g.phase === 'eruption' ? g.phaseTick : 0;
      if (stopOnLoss) break;
    }
  }
  return outcomeOf(g, lossTick);
}

interface Candidate {
  summary: string;
  plan: Plan;
  estimate: number;
}

const MARGINS = [3, 4, 5];
const HEIGHTS = [2, 3];
const RETURNS = [4, 8];
const MAX_EVALS = 8;
// A rectangle side whose outward normal points this far away from the vent is the lee side: a wall may leave it
// open, which keeps the village's way out to the safe point and halves the labour.
const LEE = -0.3;

type Line = [number, number, number, number];

// The first (fromStart) or last len columns of an axis-aligned line.
function part([ax, az, bx, bz]: Line, fromStart: boolean, len: number): Line {
  const dx = Math.sign(bx - ax);
  const dz = Math.sign(bz - az);
  const n = Math.min(len, Math.abs(bx - ax) + Math.abs(bz - az));
  return fromStart ? [ax, az, ax + dx * n, az + dz * n] : [bx - dx * n, bz - dz * n, bx, bz];
}

// Wall candidates on the rectangle `margin` columns outside the huts, `height` high, then everyone evacuates as the
// eruption starts. Three shapes: "front" (the side facing the vent most, with `ret` columns of the two sides beside it
// as returns), "open" (every side that does not face away from the vent) and "closed" (all four sides).
function candidates(level: Level): Candidate[] {
  const { buildings: b, world: w } = level;
  const vent = level.vents[0];
  const probe = new Game(cloneLevel(level));
  const out: Candidate[] = [];
  const add = (summary: string, lines: Line[], h: number): void => {
    const specs: OrderSpec[] = lines.map(([x0, z0, x1, z1]) => ({ kind: 'berm', x0, z0, x1, z1, height: h }));
    const estimate = specs.reduce((sum, s) => sum + Math.max(0, estimateCost(probe, s)), 0);
    const actions: Action[] = specs.map((spec) => ({ phase: 'survey', tick: 0, spec }));
    actions.push({ phase: 'eruption', tick: 0, spec: { kind: 'evacuate' } });
    out.push({ summary, plan: { actions }, estimate });
  };
  for (const m of MARGINS) {
    const x0 = Math.max(1, Math.min(...b.map((q) => q.x)) - m);
    const z0 = Math.max(1, Math.min(...b.map((q) => q.z)) - m);
    const x1 = Math.min(w.w - 2, Math.max(...b.map((q) => q.x + q.w - 1)) + m);
    const z1 = Math.min(w.d - 2, Math.max(...b.map((q) => q.z + q.d - 1)) + m);
    const len = Math.hypot(vent.x - (x0 + x1) / 2, vent.z - (z0 + z1) / 2) || 1;
    const vx = (vent.x - (x0 + x1) / 2) / len;
    const vz = (vent.z - (z0 + z1) / 2) / len;
    const sides: { facing: number; line: Line }[] = [
      { facing: -vz, line: [x0, z0, x1, z0] },
      { facing: vx, line: [x1, z0, x1, z1] },
      { facing: vz, line: [x1, z1, x0, z1] },
      { facing: -vx, line: [x0, z1, x0, z0] },
    ];
    // Sides run corner to corner clockwise, so side k ends where side k + 1 starts.
    let f = 0;
    for (let k = 1; k < 4; k++) if (sides[k].facing > sides[f].facing) f = k;
    for (const h of HEIGHTS) {
      for (const ret of RETURNS)
        add(
          `front wall m${m} h${h} r${ret}`,
          [sides[f].line, part(sides[(f + 1) % 4].line, true, ret), part(sides[(f + 3) % 4].line, false, ret)],
          h,
        );
      for (const open of [true, false]) {
        const kept = sides.filter((s) => !open || s.facing >= LEE);
        if (open && kept.length === sides.length) continue;
        add(`${open ? 'open' : 'closed'} wall m${m} h${h} (${kept.length} sides)`, kept.map((s) => s.line), h);
      }
    }
  }
  // Cheapest first; the stable sort keeps generation order for ties.
  return out.sort((a, c) => a.estimate - c.estimate);
}

// Deterministic bot: simulates wall candidates cheapest first and keeps the first that saves the village with no
// casualties, else the saving plan with the fewest dead among the first MAX_EVALS. Null when none saves it.
export function solve(level: Level): Solution | null {
  let best: Solution | null = null;
  let evaluated = 0;
  for (const c of candidates(level)) {
    if (evaluated >= MAX_EVALS) break;
    evaluated++;
    const outcome = runPlan(level, c.plan, 0, true);
    if (!outcome.saved || (best && best.outcome.dead <= outcome.dead)) continue;
    best = { plan: c.plan, outcome, cost: outcome.spent, summary: c.summary, evaluated };
    if (outcome.dead === 0) break;
  }
  if (best) best.evaluated = evaluated;
  return best;
}
