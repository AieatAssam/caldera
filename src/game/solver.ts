import { World } from '../sim/world';
import { estimateCost } from './economy';
import { GAS_SEEP_LEAD } from './hazards';
import { Game } from './game';
import type { Hazard, Level, Modifier } from './level';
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
  counter: string; // the measures beyond the lava wall, '' for none (see Candidate)
  evaluated: number; // candidate plans simulated
}

const STARTER_ORDERS: readonly OrderSpec['kind'][] = ['trench', 'berm', 'dam', 'road', 'clear', 'evacuate', 'charge'];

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

// Hazards and modifiers that add pressure (slower walking, water, ash on the ground) but have no counter of their own:
// the plan that saves the level without them saves it with them. Every other hazard or modifier is "featured": the
// solver answers it with a counter measure, and validation demands that the plain lava plan loses to it.
export const PRESSURE_ONLY: readonly (Hazard | Modifier)[] = ['night', 'rain', 'ashfall'];
// Hazards that do real damage but that no starter plan was found to answer better than a lava wall does: the flood
// drowns houses near its spring (hazards.flood), yet with that spring 0 of 12 farmland seeds had a plain lava plan
// that lost (at FLOOD_RATE 2 and 4; the burst water also quenches lava, which helps the plain plan). Not featured.
export const NOT_DECISIVE: readonly (Hazard | Modifier)[] = ['flood'];

// The featured hazards and modifiers of a level, in a fixed order.
export function featured(level: Pick<Level, 'hazards' | 'modifiers'>): (Hazard | Modifier)[] {
  const on = [...(level.hazards ?? ['lava']), ...(level.modifiers ?? [])];
  return on.filter((k) => k !== 'lava' && !PRESSURE_ONLY.includes(k) && !NOT_DECISIVE.includes(k));
}

interface Candidate {
  summary: string;
  counter: string; // the counter tags, sorted and joined with ' + ', '' for a plain wall
  plan: Plan;
  estimate: number;
}

type Line = [number, number, number, number];
type Shape = 'front' | 'open' | 'closed';

interface Wall {
  summary: string;
  margin: number;
  height: number;
  shape: Shape;
  ret: number;
  lines: Line[];
}

interface Counter {
  tag: string;
  specs: OrderSpec[];
  evacuateAt?: number; // prepare tick of an early evacuation (instead of eruption tick 0)
  wall?: { lines: Line[]; height: number }; // replaces the lava wall
}

const MARGINS = [3, 4, 5];
const HEIGHTS = [2, 3];
const RETURNS = [0, 4, 8];
const MAX_EVALS = 8;
// Walls that get counter measures added on a level with featured hazards (the cheapest, by estimate).
const COUNTER_WALLS = 3;
// A rectangle side whose outward normal points this far away from the vent is the lee side: a wall may leave it
// open, which keeps the village's way out to the safe point and halves the labour.
const LEE = -0.3;
// Firebreak ring margins: the 3-wide cleared band (the clear order cuts Chebyshev 1 around its line) must stay inside
// the wall, so a ring at margin f needs a wall at margin f + 2 or more.
const FIREBREAK_MARGINS = [1, 2];
// Double wall: the second line this many columns outside the first (a quake blast has radius 2).
const DOUBLE_GAP = 3;
// Early evacuation leaves this many ticks before the fumarole opens, to walk past it.
const EVAC_HEADSTART = 150;

// The first (fromStart) or last len columns of an axis-aligned line.
function part([ax, az, bx, bz]: Line, fromStart: boolean, len: number): Line {
  const dx = Math.sign(bx - ax);
  const dz = Math.sign(bz - az);
  const n = Math.min(len, Math.abs(bx - ax) + Math.abs(bz - az));
  return fromStart ? [ax, az, ax + dx * n, az + dz * n] : [bx - dx * n, bz - dz * n, bx, bz];
}

// The four sides of the rectangle `m` columns outside every building (kept one column inside the map), corner to
// corner clockwise, so side k ends where side k + 1 starts; with how much each faces the point (x, z).
function sides(level: Level, m: number, x: number, z: number): { facing: number; line: Line }[] {
  const { buildings: b, world: w } = level;
  const x0 = Math.max(1, Math.min(...b.map((q) => q.x)) - m);
  const z0 = Math.max(1, Math.min(...b.map((q) => q.z)) - m);
  const x1 = Math.min(w.w - 2, Math.max(...b.map((q) => q.x + q.w - 1)) + m);
  const z1 = Math.min(w.d - 2, Math.max(...b.map((q) => q.z + q.d - 1)) + m);
  const len = Math.hypot(x - (x0 + x1) / 2, z - (z0 + z1) / 2) || 1;
  const vx = (x - (x0 + x1) / 2) / len;
  const vz = (z - (z0 + z1) / 2) / len;
  return [
    { facing: -vz, line: [x0, z0, x1, z0] },
    { facing: vx, line: [x1, z0, x1, z1] },
    { facing: vz, line: [x1, z1, x0, z1] },
    { facing: -vx, line: [x0, z1, x0, z0] },
  ];
}

// Wall lines on the rectangle at margin m: "front" is the side facing (x, z) most with `ret` columns of the two
// sides beside it as returns, "open" every side that does not face away from it, "closed" all four.
function wallLines(level: Level, m: number, shape: Shape, ret: number, x: number, z: number): Line[] {
  const s = sides(level, m, x, z);
  if (shape === 'closed') return s.map((q) => q.line);
  if (shape === 'open') return s.filter((q) => q.facing >= LEE).map((q) => q.line);
  let f = 0;
  for (let k = 1; k < 4; k++) if (s[k].facing > s[f].facing) f = k;
  if (ret === 0) return [s[f].line];
  return [s[f].line, part(s[(f + 1) % 4].line, true, ret), part(s[(f + 3) % 4].line, false, ret)];
}

const berms = (lines: Line[], height: number): OrderSpec[] =>
  lines.map(([x0, z0, x1, z1]) => ({ kind: 'berm', x0, z0, x1, z1, height }));

// Lava walls: berms on the rectangle 3-5 columns outside the huts, 2 or 3 high, facing the main vent.
function walls(level: Level): Wall[] {
  const v = level.vents[0];
  const out: Wall[] = [];
  for (const m of MARGINS)
    for (const h of HEIGHTS) {
      for (const ret of RETURNS)
        out.push({ summary: `front wall m${m} h${h} r${ret}`, margin: m, height: h, shape: 'front', ret, lines: wallLines(level, m, 'front', ret, v.x, v.z) });
      for (const shape of ['open', 'closed'] as const) {
        const lines = wallLines(level, m, shape, 0, v.x, v.z);
        if (shape === 'open' && lines.length === 4) continue;
        out.push({ summary: `${shape} wall m${m} h${h} (${lines.length} sides)`, margin: m, height: h, shape, ret: 0, lines });
      }
    }
  return out;
}

// The counter options for one featured hazard or modifier, given the lava wall they are added to (empty when none
// fits that wall).
function counters(level: Level, key: Hazard | Modifier, wall: Wall): Counter[] {
  switch (key) {
    case 'wildfire':
      // A cleared ring around the houses: the dry grass outside burns, the yards inside never catch.
      return FIREBREAK_MARGINS.filter((f) => f + 2 <= wall.margin).map((f) => ({
        tag: 'firebreak',
        specs: sides(level, f, 0, 0).map(({ line: [x0, z0, x1, z1] }) => ({ kind: 'clear', x0, z0, x1, z1 })),
      }));
    case 'secondVent': {
      // The second vent's gully reaches the side next to the one facing the crater, on the second vent's hand: a
      // wall along all of that side.
      const v1 = level.vents[0];
      const v2 = level.vents[1];
      if (!v2) return [];
      const toV1 = sides(level, wall.margin, v1.x, v1.z);
      const toV2 = sides(level, wall.margin, v2.x, v2.z);
      let f = 0;
      for (let k = 1; k < 4; k++) if (toV1[k].facing > toV1[f].facing) f = k;
      const a = (f + 1) % 4;
      const b = (f + 3) % 4;
      const side = toV2[a].facing >= toV2[b].facing ? a : b;
      return [{ tag: 'flank wall', specs: berms([toV2[side].line], wall.height) }];
    }
    case 'quake': {
      const v = level.vents[0];
      const lines = wallLines(level, wall.margin + DOUBLE_GAP, wall.shape, wall.ret, v.x, v.z);
      return [{ tag: 'double wall', specs: berms(lines, wall.height) }];
    }
    case 'lahar': {
      // The mud comes down the gully ahead of the lava, more of it than a lava wall holds.
      const v = level.vents[0];
      return [
        { tag: 'high wall', specs: [], wall: { lines: wall.lines, height: wall.height + 1 } },
        { tag: 'ring wall', specs: [], wall: { lines: wallLines(level, wall.margin, 'closed', 0, v.x, v.z), height: wall.height } },
      ];
    }
    case 'gas':
      // Out before the fumarole on the way to the safe point opens; the work must be done by then.
      return [{ tag: 'early evacuation', specs: [], evacuateAt: level.prepTicks - GAS_SEEP_LEAD - EVAC_HEADSTART }];
    default:
      return [];
  }
}

// Every way of picking one counter per featured key (the cartesian product, in key order).
function combos(level: Level, keys: (Hazard | Modifier)[], wall: Wall): Counter[][] {
  let out: Counter[][] = [[]];
  for (const k of keys) {
    const opts = counters(level, k, wall);
    out = out.flatMap((c) => opts.map((o) => [...c, o]));
  }
  return out;
}

function candidate(probe: Game, wall: Wall, extra: Counter[]): Candidate {
  const base = extra.reduce<{ lines: Line[]; height: number }>((b, c) => c.wall ?? b, wall);
  const specs = [...berms(base.lines, base.height), ...extra.flatMap((c) => c.specs)];
  const estimate = specs.reduce((sum, s) => sum + Math.max(0, estimateCost(probe, s)), 0);
  const actions: Action[] = specs.map((spec) => ({ phase: 'survey', tick: 0, spec }));
  const early = extra.filter((c) => c.evacuateAt !== undefined).map((c) => c.evacuateAt ?? 0);
  actions.push(
    early.length > 0
      ? { phase: 'prepare', tick: Math.min(...early), spec: { kind: 'evacuate' } }
      : { phase: 'eruption', tick: 0, spec: { kind: 'evacuate' } },
  );
  const tags = extra.map((c) => c.tag).sort();
  return {
    summary: [wall.summary, ...extra.map((c) => c.tag)].join(' + '),
    counter: [...new Set(tags)].join(' + '),
    plan: { actions },
    estimate,
  };
}

// Plain lava walls with their candidates, cheapest first (by estimateCost; ties keep generation order).
function plainWalls(level: Level, probe: Game): { wall: Wall; c: Candidate }[] {
  return walls(level)
    .map((w) => ({ wall: w, c: candidate(probe, w, []) }))
    .sort((a, b) => a.c.estimate - b.c.estimate);
}

// The cheapest plain lava wall: validation checks that it does not already save a level with featured hazards.
export function cheapestPlainWall(level: Level): Candidate {
  return plainWalls(level, new Game(cloneLevel(level)))[0].c;
}

// Candidate plans in evaluation order. Without featured hazards: the plain lava walls, cheapest first. With them: the
// COUNTER_WALLS cheapest walls each with every combination of counter options, cheapest first (a plain wall is
// not a candidate there: validation rejects a level that one saves).
export function candidates(level: Level): Candidate[] {
  const probe = new Game(cloneLevel(level));
  const plain = plainWalls(level, probe);
  const keys = featured(level);
  if (keys.length === 0) return plain.map((p) => p.c);
  return plain
    .slice(0, COUNTER_WALLS)
    .flatMap((p) => combos(level, keys, p.wall).map((extra) => candidate(probe, p.wall, extra)))
    .sort((a, b) => a.estimate - b.estimate);
}

// Deterministic bot: simulates the candidates in order and keeps the first that saves the village with no casualties,
// else the saving plan with the fewest dead among the first MAX_EVALS. Null when none saves it.
export function solve(level: Level): Solution | null {
  let best: Solution | null = null;
  let evaluated = 0;
  for (const c of candidates(level)) {
    if (evaluated >= MAX_EVALS) break;
    evaluated++;
    const outcome = runPlan(level, c.plan, 0, true);
    if (!outcome.saved || (best && best.outcome.dead <= outcome.dead)) continue;
    best = { plan: c.plan, outcome, cost: outcome.spent, summary: c.summary, counter: c.counter, evaluated };
    if (outcome.dead === 0) break;
  }
  if (best) best.evaluated = evaluated;
  return best;
}
