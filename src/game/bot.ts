// Human-like playtest bots. A bot plays a level through the same Game API the UI drives (orders.add / cancel,
// startPrepare, the Ready check's startEruption, evacuate) and sees only what the screen shows: terrain heights and
// surface, the vent marker, houses, the safe point, the budget and cost estimates, order status, the event feed, the
// briefing chips, and the flow forecast overlay when its profile uses it. It makes human mistakes (aim jitter,
// misjudged size, wrong side, reaction delay, limited attention, wasted orders, panic) from its own seeded Rng, never
// the world's. Between attempts it learns from what happened (breach points, death causes, the end screen's
// "what works" line) by nudging a few strategy weights and parameters held in a plain JSON memory.
import { Mat } from '../sim/materials';
import { Rng } from '../sim/rng';
import { estimateCost } from './economy';
import type { GameEvent } from './events';
import { forecastOf } from './forecast';
import { Game } from './game';
import type { Level } from './level';
import type { OrderSpec } from './orders';
import { SEA } from './procgen';
import { lavaOnly, medalFor, type Medal } from './records';
import { cloneLevel } from './solver';

// Base plans a bot can pick. front: one wall facing the threat; ring: walls on all four sides; divert: a trench from
// the forecast flow path to lower ground; evacuate: build nothing, walk everyone out early.
export const ARMS = ['front', 'ring', 'divert', 'evacuate'] as const;
export type Arm = (typeof ARMS)[number];
// Extra measures added to a base plan.
export const TAGS = ['firebreak', 'shelter', 'flank', 'double', 'earlyEvac'] as const;
export type Tag = (typeof TAGS)[number];

export interface Profile {
  name: string;
  jitter: number; // aim error on drag endpoints, cells (about one standard deviation)
  misjudge: number; // error on wall margin and height, cells
  wrongSide: number; // chance the wall faces a side other than the threat
  delay: [number, number]; // reaction delay range before acting on what it noticed, ticks
  attention: number; // ticks between looks at the game (a breach is only noticed at a look)
  waste: number; // chance per attempt of one pointless order (cancelled again half the time)
  budgetSense: number; // chance it trims the plan to fit the budget (else over-budget work stalls)
  panic: number; // chance of evacuating at a random moment in preparation or at the first warning
  lateEvac: number; // chance it forgets to evacuate at the eruption and waits for a breach or lava at the houses
  patience: number; // chance per look that it waits for unfinished orders instead of pressing Start anyway
  readsHints: number; // chance it acts on the briefing hint for each hazard and modifier
  readsDebrief: number; // chance it reads the end screen's "what works" line after a loss
  usesForecast: boolean; // opens the flow forecast overlay
  explore: number; // softmax temperature over plan weights, and how often it strays from the plan it would repeat
  learnRate: number;
  repertoire: readonly Arm[];
}

export const PROFILES: Record<'novice' | 'casual' | 'careful' | 'expert', Profile> = {
  novice: {
    name: 'novice', jitter: 2.5, misjudge: 1.5, wrongSide: 0.2, delay: [60, 240], attention: 120, waste: 0.5,
    budgetSense: 0.2, panic: 0.15, lateEvac: 0.4, patience: 0.5, readsHints: 0.25, readsDebrief: 0.3,
    usesForecast: false, explore: 0.6, learnRate: 0.3, repertoire: ['front', 'ring', 'evacuate'],
  },
  casual: {
    name: 'casual', jitter: 1.5, misjudge: 1, wrongSide: 0.1, delay: [30, 150], attention: 90, waste: 0.25,
    budgetSense: 0.5, panic: 0.07, lateEvac: 0.25, patience: 0.75, readsHints: 0.5, readsDebrief: 0.6,
    usesForecast: false, explore: 0.4, learnRate: 0.4, repertoire: ['front', 'ring'],
  },
  careful: {
    name: 'careful', jitter: 0.8, misjudge: 0.6, wrongSide: 0.04, delay: [20, 90], attention: 60, waste: 0.1,
    budgetSense: 0.9, panic: 0.02, lateEvac: 0.1, patience: 0.95, readsHints: 0.85, readsDebrief: 0.9,
    usesForecast: true, explore: 0.3, learnRate: 0.5, repertoire: ['front', 'ring', 'divert'],
  },
  expert: {
    name: 'expert', jitter: 0.4, misjudge: 0.3, wrongSide: 0.01, delay: [10, 40], attention: 30, waste: 0.03,
    budgetSense: 1, panic: 0, lateEvac: 0.03, patience: 0.98, readsHints: 0.95, readsDebrief: 1,
    usesForecast: true, explore: 0.2, learnRate: 0.6, repertoire: ['front', 'ring', 'divert'],
  },
};

// What the briefing hint says each featured hazard or modifier calls for (the player's reading of hud.ts's hints).
const HINT_TAG: Partial<Record<string, Tag>> = {
  wildfire: 'firebreak', gas: 'earlyEvac', pdc: 'shelter', blast: 'shelter', secondVent: 'flank', quake: 'double',
};
// The end screen's counter tags (levels.json `counter`) as the bot's measures.
const COUNTER_TAG: Record<string, Tag | 'divert'> = {
  firebreak: 'firebreak', 'early evacuation': 'earlyEvac', 'flank wall': 'flank', 'double wall': 'double',
  shelter: 'shelter', diversion: 'divert',
};
// Death causes and the measure a player would reach for after seeing them.
const CAUSE_TAG: Partial<Record<string, Tag>> = {
  fire: 'firebreak', fumes: 'earlyEvac', surge: 'shelter', pdc: 'shelter', 'lateral-blast': 'shelter', ballistic: 'shelter',
};

// What a first-time player expects of each plan before trying it: a wall toward the volcano is the obvious move.
const PRIOR: Record<Arm, number> = { front: 0.6, ring: 0.2, divert: 0.2, evacuate: 0 };

export interface Point {
  x: number;
  z: number;
}

// One attempt's plan, in the bot's own terms (JSON).
export interface PlanParams {
  arm: Arm;
  margin: number; // wall columns outside the houses' box
  height: number;
  ret: number; // front wall: columns of return on each side
  face: Point; // the point the wall faces (the vent, or the forecast's arrival point)
  turn: number; // sides turned away from the right one (wrong-side mistake), 0 = correct
  extras: Tag[];
  flankHint: Point | null; // where the second flow came from, once seen
  orders: OrderSpec[]; // the survey orders the game accepted (filled in as they are placed)
  replay: boolean; // "retry with plan": the orders of the plan that won here are restored as they were
}

export interface LevelMemory {
  attempts: number;
  wins: number;
  arms: Partial<Record<Arm, number>>; // value estimate per arm on this level
  best: PlanParams | null; // the latest plan that won here
  last: PlanParams | null; // the latest plan tried here
  fails: Partial<Record<Arm, number>>; // losses per arm here
  breach: Point | null; // where the lava got round the wall last time (first damaged house), null after a win
  vent2: Point | null; // a second vent seen opening
  deaths: Record<string, number>; // villager deaths by cause, over all attempts
  forced: string[]; // measures read on the end screen ('wall' for its lava wall line, a Tag, or 'divert')
  higher: number; // pending height nudge after a wall was overtopped
  wider: number; // pending return length after the lava went round the wall's end
  rushed: boolean; // the last attempt started the eruption with orders open
  broke: boolean; // the last attempt ran out of money
}

export interface BotMemory {
  arms: Partial<Record<Arm, number>>; // value per arm over all levels
  tags: Record<string, number>; // `${hazard}:${tag}` -> weight, carried across levels ('lava:wall': the wall line read)
  levels: Record<string, LevelMemory>;
}

export function newMemory(): BotMemory {
  return { arms: {}, tags: {}, levels: {} };
}

export interface AttemptContext {
  level: Level; // the untouched level (each attempt plays a copy)
  key: string; // level identity in memory (the seed)
  profile: Profile;
  par: number | null; // the end screen's par (gold needs spend at or under it)
  counter: string; // levels.json counter tags: the end screen's "what works" line after a loss (and on a diversion
  // level the briefing too, which names the cut and opens with the Downhill route on the first attempt)
  wall?: string; // levels.json wall: on a diversion level the end screen also offers this plain wall
  plug?: boolean; // levels.json plan has a plug berm below the cut (the briefing says so)
  forecast?: Uint16Array; // the flow overlay at survey (computed and kept here on first use by a forecast profile)
}

export interface AttemptResult {
  saved: boolean;
  medal: Medal;
  villagers: number;
  dead: number;
  spent: number;
  budget: number;
  plan: PlanParams;
  specs: OrderSpec[]; // every order the bot tried to place, in order
  kinds: Record<string, number>; // accepted orders by kind
  refused: number; // orders the game refused (null from add)
  cancelled: number;
  deaths: Record<string, number>; // villager deaths by cause
  losses: Record<string, number>; // buildings lost by cause
  seen: string[]; // hazard event kinds that happened (pdc-start, lateral-blast, gas-seep, quake, ...)
  readyTick: number; // preparation tick the eruption started at
  rushed: boolean; // eruption started with orders still open
  broke: boolean;
  evacTick: number; // world tick of the bot's evacuation, -1 if none
  lossTick: number; // world tick the village was lost (the run stops there), -1 when saved
  held: number; // 1 when saved, else the share of the eruption the village held (0 when lost in preparation)
  breach: Point | null; // the first wall breach, else the first damaged house: where the debrief points
  overtopped: boolean; // a wall was breached (flow over the top) rather than gone round
}

const HAZARD_EVENTS = new Set(['pdc-warn', 'pdc-start', 'blast-warn', 'lateral-blast', 'gas-seep', 'quake', 'lahar', 'dam-burst', 'bomb']);

function gauss(rng: Rng): number {
  return (rng.float() + rng.float() + rng.float() + rng.float() - 2) * 1.73;
}

function between(rng: Rng, [lo, hi]: [number, number]): number {
  return lo + rng.int(hi - lo + 1);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function box(level: Level): { x0: number; z0: number; x1: number; z1: number; cx: number; cz: number } {
  const b = level.buildings;
  const x0 = Math.min(...b.map((q) => q.x));
  const z0 = Math.min(...b.map((q) => q.z));
  const x1 = Math.max(...b.map((q) => q.x + q.w - 1));
  const z1 = Math.max(...b.map((q) => q.z + q.d - 1));
  return { x0, z0, x1, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}

type Line = [number, number, number, number];

// The four sides of the box m columns out, clockwise (north, east, south, west), each with its outward normal.
function sides(level: Level, m: number): { n: Point; line: Line }[] {
  const { x0, z0, x1, z1 } = box(level);
  const [a, b, c, d] = [x0 - m, z0 - m, x1 + m, z1 + m];
  return [
    { n: { x: 0, z: -1 }, line: [a, b, c, b] },
    { n: { x: 1, z: 0 }, line: [c, b, c, d] },
    { n: { x: 0, z: 1 }, line: [c, d, a, d] },
    { n: { x: -1, z: 0 }, line: [a, d, a, b] },
  ];
}

// Index of the side whose normal points most toward p.
function facingSide(level: Level, p: Point): number {
  const { cx, cz } = box(level);
  let best = 0;
  let bestDot = -Infinity;
  sides(level, 0).forEach((s, k) => {
    const dot = s.n.x * (p.x - cx) + s.n.z * (p.z - cz);
    if (dot > bestDot) {
      bestDot = dot;
      best = k;
    }
  });
  return best;
}

// The first or last len columns of an axis-aligned line.
function part([ax, az, bx, bz]: Line, fromStart: boolean, len: number): Line {
  const dx = Math.sign(bx - ax);
  const dz = Math.sign(bz - az);
  const n = Math.min(len, Math.abs(bx - ax) + Math.abs(bz - az));
  return fromStart ? [ax, az, ax + dx * n, az + dz * n] : [bx - dx * n, bz - dz * n, bx, bz];
}

// The flow overlay's first arrival near the village: where the lava will come from, as the player reads it.
function arrival(level: Level, forecast: Uint16Array): Point | null {
  const { x0, z0, x1, z1 } = box(level);
  const W = level.world.w;
  let best: Point | null = null;
  let bestTick = Infinity;
  for (let z = z0 - 6; z <= z1 + 6; z++)
    for (let x = x0 - 6; x <= x1 + 6; x++) {
      if (x < 0 || z < 0 || x >= W || z >= level.world.d) continue;
      const t = forecast[x + z * W];
      if (t > 0 && t < bestTick) {
        bestTick = t;
        best = { x, z };
      }
    }
  return best;
}

// Whether ground lower than `below`, flooding out from q, reaches the sea within a few hundred columns: the side
// channel a player can see running down to the water.
function drains(level: Level, top: Int16Array, topMat: Uint8Array, q: number, below: number): boolean {
  const W = level.world.w;
  const seen = new Set([q]);
  const queue = [q];
  for (let k = 0; k < queue.length && k < 600; k++) {
    const c = queue[k];
    if (topMat[c] === Mat.WATER && top[c] <= SEA + 1) return true;
    const x = c % W;
    for (const n of [c + 1, c - 1, c + W, c - W]) {
      const nx = n % W;
      if (n < 0 || n >= top.length || Math.abs(nx - x) > 1 || seen.has(n) || top[n] >= below) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  return false;
}

interface Sight {
  level: Level;
  forecast: Uint16Array | null;
}

// Diversion: from flow columns well away from the village (earliest arrivals first), a straight cut of 1-6 columns
// through higher ground to ground lower than the flow. The cheapest cut that fits the budget, picked among the cheap
// few with noise.
function divertSpec(g: Game, sight: Sight, rng: Rng): OrderSpec | null {
  const { level, forecast } = sight;
  if (!forecast) return null;
  const W = level.world.w;
  const D = level.world.d;
  const { x0, z0, x1, z1 } = box(level);
  const top = g.terrain.top;
  const flow: number[] = [];
  for (let c = 0; c < forecast.length; c++) {
    if (forecast[c] === 0) continue;
    const x = c % W;
    const z = (c - x) / W;
    if (x > x0 - 5 && x < x1 + 5 && z > z0 - 5 && z < z1 + 5) continue;
    flow.push(c);
  }
  flow.sort((a, b) => forecast[a] - forecast[b]);
  const found: { spec: OrderSpec; cost: number }[] = [];
  for (const c of flow.slice(0, 400)) {
    const px = c % W;
    const pz = (c - px) / W;
    const h = top[c];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let bank = -Infinity; // the highest column of the levee crossed so far
      for (let s = 1; s <= 7; s++) {
        const x = px + dx * s;
        const z = pz + dz * s;
        if (x < 1 || z < 1 || x >= W - 1 || z >= D - 1) break;
        const q = x + z * W;
        if (top[q] >= h) {
          bank = Math.max(bank, top[q]);
          continue;
        }
        // Lower ground: beyond a levee 2-6 above the flow that drains to the sea, cut through the levee.
        const depth = bank - h + 1;
        if (depth >= 2 && depth <= 6 && drains(level, top, g.terrain.topMat, q, h)) {
          const spec: OrderSpec = { kind: 'trench', x0: px + dx, z0: pz + dz, x1: x - dx, z1: z - dz, depth };
          const cost = estimateCost(g, spec);
          if (cost > 0 && g.canAfford(cost)) found.push({ spec, cost });
        }
        break;
      }
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => a.cost - b.cost);
  return found[Math.min(found.length - 1, rng.int(3))].spec;
}

// A 3x3 shelter on flat, dry, walkable ground 2-5 columns out on the side away from the threat.
function shelterSpec(g: Game, level: Level, away: Point): OrderSpec | null {
  const { x0, z0, x1, z1, cx, cz } = box(level);
  const W = level.world.w;
  const t = g.terrain;
  const len = Math.hypot(cx - away.x, cz - away.z) || 1;
  let best: OrderSpec | null = null;
  let bestScore = -Infinity;
  for (let sz = z0 - 8; sz <= z1 + 5; sz++)
    for (let sx = x0 - 8; sx <= x1 + 5; sx++) {
      const ex = sx + 2;
      const ez = sz + 2;
      if (sx < 1 || sz < 1 || ex >= W - 1 || ez >= level.world.d - 1) continue;
      const gap = Math.max(x0 - ex, sx - x1, z0 - ez, sz - z1);
      if (gap < 2 || gap > 5) continue;
      let lo = Infinity;
      let hi = -Infinity;
      let ok = true;
      for (let z = sz; z <= ez && ok; z++)
        for (let x = sx; x <= ex && ok; x++) {
          const c = x + z * W;
          ok = t.walkable(x, z) && t.topMat[c] !== Mat.WATER;
          lo = Math.min(lo, t.top[c]);
          hi = Math.max(hi, t.top[c]);
        }
      if (!ok || hi - lo > 1) continue;
      const mx = sx + 1 - cx;
      const mz = sz + 1 - cz;
      const d = Math.hypot(mx, mz) || 1;
      const score = ((mx * (cx - away.x) + mz * (cz - away.z)) / (d * len)) * 10 - d;
      if (score > bestScore) {
        bestScore = score;
        best = { kind: 'shelter', x0: sx, z0: sz, x1: ex, z1: ez };
      }
    }
  return best;
}

// The orders of a plan, before aim jitter.
function planSpecs(g: Game, sight: Sight, plan: PlanParams, rng: Rng): OrderSpec[] {
  const { level } = sight;
  const out: OrderSpec[] = [];
  const berm = ([x0, z0, x1, z1]: Line): OrderSpec => ({ kind: 'berm', x0, z0, x1, z1, height: plan.height });
  const front = (facingSide(level, plan.face) + plan.turn) % 4;
  if (plan.arm === 'front' || plan.arm === 'ring') {
    const s = sides(level, plan.margin);
    if (plan.arm === 'ring') out.push(...s.map((q) => berm(q.line)));
    else {
      out.push(berm(s[front].line));
      if (plan.ret > 0) out.push(berm(part(s[(front + 1) % 4].line, true, plan.ret)), berm(part(s[(front + 3) % 4].line, false, plan.ret)));
    }
    if (plan.extras.includes('double')) {
      const s2 = sides(level, plan.margin + 3);
      out.push(...(plan.arm === 'ring' ? s2 : [s2[front]]).map((q) => berm(q.line)));
    }
    if (plan.extras.includes('flank') && plan.arm === 'front') {
      const a = (front + 1) % 4;
      const b = (front + 3) % 4;
      const hint = plan.flankHint;
      const side = hint ? (facingSide(level, hint) === b ? b : a) : rng.float() < 0.5 ? a : b;
      out.push(berm(s[side].line));
    }
  } else if (plan.arm === 'divert') {
    const cut = divertSpec(g, sight, rng);
    if (cut) out.push(cut);
  }
  if (plan.extras.includes('firebreak')) {
    const f = plan.arm === 'front' || plan.arm === 'ring' ? clamp(plan.margin - 2, 1, 2) : 1;
    for (const q of sides(level, f)) out.push({ kind: 'clear', x0: q.line[0], z0: q.line[1], x1: q.line[2], z1: q.line[3] });
  }
  if (plan.extras.includes('shelter')) {
    const sh = shelterSpec(g, level, level.vents[0]);
    if (sh) out.push(sh);
  }
  return out;
}

// Aim jitter on a drag: each endpoint lands a few cells off. A shelter's square is dragged corner to corner too.
function aim(spec: OrderSpec, jitter: number, rng: Rng): OrderSpec {
  const j = (): number => Math.round(gauss(rng) * jitter);
  if (spec.kind === 'evacuate') return spec;
  if (spec.kind === 'charge') return { ...spec, x: spec.x + j(), z: spec.z + j() };
  return { ...spec, x0: spec.x0 + j(), z0: spec.z0 + j(), x1: spec.x1 + j(), z1: spec.z1 + j() };
}

function softmaxPick<T extends string>(items: readonly T[], value: (k: T) => number, temp: number, rng: Rng): T {
  const ws = items.map((k) => Math.exp(value(k) / Math.max(0.05, temp)));
  let r = rng.float() * ws.reduce((a, b) => a + b, 0);
  for (let k = 0; k < items.length; k++) if ((r -= ws[k]) <= 0) return items[k];
  return items[items.length - 1];
}

function levelMemory(mem: BotMemory, key: string): LevelMemory {
  mem.levels[key] ??= {
    attempts: 0, wins: 0, arms: {}, best: null, last: null, fails: {}, breach: null, vent2: null, deaths: {}, forced: [],
    higher: 0, wider: 0, rushed: false, broke: false,
  };
  return mem.levels[key];
}

// The featured keys a briefing chip names (lava aside).
function chips(level: Level): string[] {
  return [...(level.hazards ?? ['lava']), ...(level.modifiers ?? [])].filter((k) => k !== 'lava');
}

// Chooses this attempt's plan: the plan that won here if there is one; else usually the last plan with the lessons
// of its loss applied (a player iterating on their own attempt) until that approach has failed twice; else a fresh
// plan from the arm weights and the briefing. Noise throughout.
function choosePlan(g: Game, sight: Sight, ctx: AttemptContext, mem: BotMemory, rng: Rng, cut: boolean): PlanParams {
  const p = ctx.profile;
  const lm = levelMemory(mem, ctx.key);
  const { level } = sight;
  const keys = chips(level);
  // The overlay's arrival point, trusted when it lies on the volcano's side of the village (the overlay also paints
  // flood water and mud) and the end screen has not said "on the volcano side".
  const v = level.vents[0];
  const { cx, cz } = box(level);
  const seen = sight.forecast ? arrival(level, sight.forecast) : null;
  const lavaFace = seen && (seen.x - cx) * (v.x - cx) + (seen.z - cz) * (v.z - cz) > 0 ? seen : null;
  // The end screen's diversion line, for a bot that knows how to cut; or the briefing's, read this attempt (cut).
  const forcedDivert = (lm.forced.includes('divert') && p.repertoire.includes('divert')) || cut;
  const toldWall = lm.forced.includes('wall') && !forcedDivert; // "a wall 2 high about 3 columns out on the volcano side"
  let plan: PlanParams;
  if (lm.best && rng.float() > p.explore * 0.25) return { ...lm.best, replay: true };
  const base = lm.last && (lm.fails[lm.last.arm] ?? 0) < 2 && rng.float() > p.explore * 0.5 ? lm.last : null;
  if (base && !(forcedDivert && base.arm !== 'divert') && !(toldWall && base.arm !== 'front')) {
    plan = { ...base, extras: [...base.extras], margin: clamp(base.margin + Math.round(gauss(rng) * p.misjudge * 0.3), 1, 8), turn: 0, orders: [], replay: false };
  } else {
    // Arm: per-level value, else the bot's value from other levels; the end screen's diversion line forces it.
    const arm: Arm = forcedDivert ? 'divert' : toldWall ? 'front' : softmaxPick(p.repertoire, (a) => lm.arms[a] ?? mem.arms[a] ?? PRIOR[a], p.explore, rng);
    const face: Point = (!toldWall && lavaFace) || v;
    // The lava hint (2 high, about 3 columns out), read now or remembered from an earlier level's end screen.
    const hintedWall = toldWall || rng.float() < Math.max(p.readsHints, mem.tags['lava:wall'] ?? 0);
    plan = {
      arm,
      margin: clamp(Math.round((hintedWall ? 3 : 2 + rng.int(4)) + gauss(rng) * p.misjudge), 1, 8),
      height: clamp(Math.round((hintedWall ? 2 : 1 + rng.int(3)) + gauss(rng) * p.misjudge * 0.5), 1, 6),
      ret: rng.float() < 0.3 ? 2 + rng.int(5) : 0,
      face,
      turn: rng.float() < p.wrongSide ? 1 + rng.int(3) : 0,
      extras: [],
      flankHint: lm.vent2,
      orders: [],
      replay: false,
    };
    for (const k of keys) {
      const tag = HINT_TAG[k];
      if (tag && rng.float() < p.readsHints) plan.extras.push(tag);
    }
    // Measures that helped elsewhere against the same hazard.
    for (const k of keys) for (const t of TAGS) if ((mem.tags[`${k}:${t}`] ?? 0) > rng.float()) plan.extras.push(t);
  }
  // Lessons from earlier attempts here: overtopped walls go higher, outflanked ones get returns, the causes of death
  // and the end screen's line add their measure, a rushed or broke attempt builds smaller.
  if (toldWall && base) {
    plan.face = v;
    plan.margin = clamp(Math.round(3 + gauss(rng) * p.misjudge * 0.5), 1, 8);
    plan.height = Math.max(plan.height, clamp(Math.round(2 + gauss(rng) * p.misjudge * 0.3), 1, 6));
  }
  plan.height = clamp(plan.height + lm.higher, 1, 6);
  if (lm.wider > 0 && plan.ret >= 6 && !lm.broke) plan.arm = plan.arm === 'front' ? 'ring' : plan.arm;
  plan.ret = Math.min(8, plan.ret + lm.wider);
  const extras = new Set<Tag>(plan.extras);
  for (const t of lm.forced) if (t !== 'divert' && t !== 'wall') extras.add(t as Tag);
  for (const [cause, n] of Object.entries(lm.deaths)) {
    const t = CAUSE_TAG[cause];
    if (t && n > 0 && rng.float() < 0.5 + p.learnRate * 0.5) extras.add(t);
  }
  if (lm.vent2 && rng.float() < 0.5 + p.learnRate) extras.add('flank');
  // Lava came round one end of the wall: wall that flank too.
  if (lm.breach && Math.abs(facingSide(level, lm.breach) - facingSide(level, plan.face)) % 2 === 1 && rng.float() < 0.5 + p.learnRate / 2)
    extras.add('flank');
  plan.extras = [...extras];
  plan.flankHint = lm.vent2 ?? lm.breach;
  if (lm.rushed) plan.margin = Math.max(1, plan.margin - 1);
  if (lm.broke && plan.arm === 'ring') plan.arm = 'front';
  else if (lm.broke) plan.height = Math.max(1, plan.height - 1);
  // Budget sense: trim what the estimates say will not fit, then fall back to a cheaper arm.
  if (g.budget > 0 && rng.float() < p.budgetSense) {
    const cost = (q: PlanParams): number => planSpecs(g, sight, q, new Rng(0)).reduce((s, sp) => s + Math.max(0, estimateCost(g, sp)), 0);
    const order: Tag[] = ['double', 'flank', 'firebreak', 'shelter'];
    while (cost(plan) > g.remaining) {
      if (plan.height > 1 && (plan.arm === 'front' || plan.arm === 'ring')) plan.height--;
      else if (plan.ret > 0) plan.ret = 0;
      else if (plan.arm === 'ring') plan.arm = 'front';
      else if (order.some((t) => plan.extras.includes(t))) {
        const drop = order.find((t) => plan.extras.includes(t));
        plan.extras = plan.extras.filter((t) => t !== drop);
      } else if (plan.arm !== 'divert' && p.repertoire.includes('divert')) {
        plan.arm = 'divert';
      } else break;
    }
  }
  return plan;
}

// Plays one attempt on a fresh copy of the level. Memory takes the attempt count and a second vent seen; learn() does
// the rest.
export function playAttempt(ctx: AttemptContext, mem: BotMemory, rng: Rng): AttemptResult {
  const p = ctx.profile;
  const level = cloneLevel(ctx.level);
  const g = new Game(level);
  // A diversion level's briefing names the cut and the Downhill route, which is on for the first attempt there.
  const diversion = ctx.counter.split(' + ').includes('diversion');
  // ponytail: bots cannot place the plug berm, so the briefing of a cut-plus-plug level does not push them to cut
  // (they keep their own plan, or the wall the end screen offers); teach divertSpec the plug if that level matters.
  const cut = diversion && !ctx.plug && rng.float() < p.readsHints;
  const sees = p.usesForecast || cut || (diversion && levelMemory(mem, ctx.key).attempts === 0);
  if (sees) ctx.forecast ??= forecastOf(ctx.level);
  const sight: Sight = { level, forecast: sees ? (ctx.forecast ?? null) : null };
  const plan = choosePlan(g, sight, ctx, mem, rng, cut);
  levelMemory(mem, ctx.key).attempts++;
  const specs: OrderSpec[] = [];
  const kinds: Record<string, number> = {};
  const deaths: Record<string, number> = {};
  const losses: Record<string, number> = {};
  const seen = new Set<string>();
  let refused = 0;
  let cancelled = 0;
  const mine: number[] = [];
  const place = (spec: OrderSpec): number => {
    specs.push(spec);
    const o = g.orders.add(spec);
    if (!o) {
      refused++;
      return -1;
    }
    kinds[o.kind] = (kinds[o.kind] ?? 0) + 1;
    if (o.status === 'open') mine.push(o.id);
    return o.id;
  };
  // Survey: draw every order; a refused drag is redrawn with steadier aim, at most twice.
  if (plan.replay) for (const spec of plan.orders) place(spec);
  else {
    const accepted: OrderSpec[] = [];
    for (const spec of planSpecs(g, sight, plan, rng)) {
      let j = p.jitter;
      for (let k = 0; k < 3; k++, j /= 2) {
        const aimed = aim(spec, j, rng);
        if (place(aimed) >= 0) {
          accepted.push(aimed);
          break;
        }
      }
    }
    plan.orders = accepted;
  }
  let wasted = -1;
  if (!plan.replay && rng.float() < p.waste) {
    const { cx, cz } = box(level);
    const x = Math.round(cx + gauss(rng) * 8);
    const z = Math.round(cz + gauss(rng) * 8);
    const pick = rng.int(3);
    const spec: OrderSpec =
      pick === 0 ? { kind: 'road', x0: x, z0: z, x1: x + rng.int(9) - 4, z1: z + rng.int(9) - 4 }
        : pick === 1 ? { kind: 'trench', x0: x, z0: z, x1: x + rng.int(9) - 4, z1: z + rng.int(9) - 4, depth: 1 + rng.int(2) }
          : { kind: 'dam', x0: x, z0: z, x1: x + rng.int(5) - 2, z1: z + rng.int(5) - 2 };
    const id = place(spec);
    if (rng.float() < 0.5) wasted = id;
  }
  const panicAt = rng.float() < p.panic ? rng.int(level.prepTicks) : -1;
  const early = plan.arm === 'evacuate' || plan.extras.includes('earlyEvac');
  // Early evacuation: the gas hint says before the fumarole vents (shown as the last stretch of preparation).
  const earlyAt = plan.arm === 'evacuate' ? between(rng, [0, 120]) : Math.round(level.prepTicks * (0.55 + rng.float() * 0.2));
  const late = !early && rng.float() < p.lateEvac;
  g.startPrepare();
  let evacTick = -1;
  let evacDue = -1; // world tick a decided evacuation happens (after the reaction delay)
  let readyDue = -1;
  let cancelDue = wasted >= 0 ? g.world.tick + between(rng, p.delay) * 2 : -1;
  let breach: Point | null = null;
  let breached = false;
  let alarm = false;
  let readyTick = -1;
  let rushed = false;
  let broke = false;
  let lossTick = -1;
  let eruptAt = -1; // world tick the eruption began
  const decide = (due: number): number => (due >= 0 ? due : g.world.tick + between(rng, p.delay));
  const read = (e: GameEvent): void => {
    if (HAZARD_EVENTS.has(e.kind)) seen.add(e.kind);
    const cause = e.cause ?? '?';
    if (e.kind === 'villager-dead') deaths[cause] = (deaths[cause] ?? 0) + 1;
    if (e.kind === 'building-lost') losses[cause] = (losses[cause] ?? 0) + 1;
    if (e.kind === 'wall-breached' && !breached) {
      breach = { x: e.x, z: e.z };
      breached = true;
    }
    if (e.kind === 'building-damaged' && !breach) breach = { x: e.x, z: e.z };
    if (e.kind === 'pdc-warn' || e.kind === 'blast-warn') alarm = true;
    if (e.kind === 'vent-open') {
      const v = level.vents[0];
      if (Math.abs(e.x - v.x) + Math.abs(e.z - v.z) > 6) levelMemory(mem, ctx.key).vent2 = { x: e.x, z: e.z };
    }
  };
  const lavaNearHouses = (): boolean => {
    const W = level.world.w;
    for (const b of level.buildings)
      for (let z = b.z - 2; z < b.z + b.d + 2; z++)
        for (let x = b.x - 2; x < b.x + b.w + 2; x++)
          if (x >= 0 && z >= 0 && x < W && z < level.world.d && g.terrain.topMat[x + z * W] === Mat.LAVA) return true;
    return false;
  };
  const cancel = (id: number): void => {
    g.orders.cancel(id);
    if (g.orders.orders[id].status === 'cancelled') cancelled++;
  };
  const evacuate = (): void => {
    if (evacTick >= 0) return;
    place({ kind: 'evacuate' });
    evacTick = g.world.tick;
  };
  let lastLook = g.world.tick;
  while (g.phase !== 'over') {
    const now = g.world.tick;
    if (evacDue >= 0 && now >= evacDue) evacuate();
    if (cancelDue >= 0 && now >= cancelDue) {
      cancel(wasted);
      cancelDue = -1;
    }
    if (g.phase === 'prepare') {
      if (g.phaseTick === panicAt) evacDue = decide(evacDue);
      if (early && g.phaseTick >= earlyAt && evacTick < 0) evacDue = decide(evacDue);
      if (readyDue >= 0 && now >= readyDue) {
        readyTick = g.phaseTick;
        rushed = mine.some((id) => g.orders.orders[id].status === 'open');
        g.startEruption();
      }
    }
    if (now - lastLook >= p.attention) {
      lastLook = now;
      const open = mine.filter((id) => g.orders.orders[id].status === 'open');
      if (open.some((id) => g.orders.orders[id].blocked)) broke = true;
      if (g.phase === 'prepare') {
        if (alarm && evacTick < 0 && rng.float() < p.panic * 3) evacDue = decide(evacDue);
        // Ready: everything finished (and the early evacuation home), or impatience with work still open.
        const waiting = early && (evacTick < 0 || g.villagers.some((v) => v.alive && v.evacuating && !v.evacuated));
        if (readyDue < 0 && !waiting && (open.length === 0 || (g.phaseTick > level.prepTicks / 3 && rng.float() > p.patience)))
          readyDue = decide(-1);
        // A stalled order with no money behind it is cancelled by a player who notices.
        if (g.broke && open.length > 0 && rng.float() < p.budgetSense) open.forEach(cancel);
      } else if (g.phase === 'eruption' && evacTick < 0 && (breached || lavaNearHouses() || !late))
        evacDue = decide(evacDue);
    }
    g.step();
    if (g.phase === 'eruption' && eruptAt < 0) {
      eruptAt = g.world.tick;
      if (readyTick < 0) readyTick = level.prepTicks;
    }
    for (const e of g.drainEvents()) read(e);
    if (!g.saved) {
      lossTick = g.world.tick;
      break;
    }
  }
  const o = g.outcome;
  return {
    saved: lossTick < 0 && o.saved,
    medal: lossTick < 0 ? medalFor(o, ctx.par, lavaOnly(level)) : 0,
    villagers: o.villagers,
    dead: o.dead,
    spent: o.spent,
    budget: o.budget,
    plan,
    specs,
    kinds,
    refused,
    cancelled,
    deaths,
    losses,
    seen: [...seen].sort(),
    readyTick: readyTick < 0 ? level.prepTicks : readyTick,
    rushed,
    broke,
    evacTick,
    lossTick,
    held: lossTick < 0 ? 1 : eruptAt < 0 ? 0 : clamp((lossTick - eruptAt) / level.eruptionTicks, 0, 1),
    breach,
    overtopped: breached,
  };
}

// Updates memory from an attempt: values per arm (here and, more slowly, everywhere), the best plan so far, the
// hazard measures that helped, what the loss taught (overtopped: higher; outflanked: face the damage and add
// returns), the causes, and the end screen's line after a loss.
export function learn(mem: BotMemory, ctx: AttemptContext, r: AttemptResult, rng: Rng): void {
  const p = ctx.profile;
  const lm = levelMemory(mem, ctx.key);
  const score = r.saved ? 1 + r.medal * 0.2 : r.held / 2;
  const reward = score - 1; // >= 0 for a win, -1 (lost at once) to -0.5 (held to the end) for a loss
  const arm = r.plan.arm;
  lm.arms[arm] = (lm.arms[arm] ?? PRIOR[arm]) + p.learnRate * (reward - (lm.arms[arm] ?? PRIOR[arm]));
  mem.arms[arm] = (mem.arms[arm] ?? PRIOR[arm]) + p.learnRate * 0.3 * (reward - (mem.arms[arm] ?? PRIOR[arm]));
  lm.last = r.plan;
  lm.rushed = r.rushed && !r.saved;
  lm.broke = r.broke && !r.saved;
  lm.higher = 0;
  lm.wider = 0;
  for (const [c, n] of Object.entries(r.deaths)) lm.deaths[c] = (lm.deaths[c] ?? 0) + n;
  for (const k of chips(ctx.level)) {
    for (const t of r.plan.extras) {
      const key = `${k}:${t}`;
      mem.tags[key] = clamp((mem.tags[key] ?? 0) + p.learnRate * (r.saved ? 0.5 : -0.2), 0, 1);
    }
    for (const c of Object.keys(r.deaths)) {
      const t = CAUSE_TAG[c];
      if (t && !r.saved) mem.tags[`${k}:${t}`] = clamp((mem.tags[`${k}:${t}`] ?? 0) + p.learnRate * 0.3, 0, 1);
    }
  }
  if (r.saved) {
    lm.wins++;
    lm.best = r.plan;
    lm.breach = null;
    return;
  }
  lm.fails[arm] = (lm.fails[arm] ?? 0) + 1;
  if (lm.best && r.plan.arm === lm.best.arm && rng.float() < p.learnRate) lm.best = null; // the winner failed: doubt it
  const wall = r.plan.arm === 'front' || r.plan.arm === 'ring';
  lm.breach = r.overtopped ? null : r.breach;
  if (wall && r.overtopped && rng.float() < 0.5 + p.learnRate / 2) lm.higher = 1;
  if (wall && r.breach && !r.overtopped && rng.float() < 0.5 + p.learnRate / 2) lm.wider = 3;
  // The end screen of a lost campaign level: "What works here: a wall 2 high about 3 columns out on the volcano side,
  // plus <counter>" (a diversion level names the cut, and a wall only when one also saves it within the budget).
  if (rng.float() < p.readsDebrief) {
    const told: string[] = ctx.counter ? ctx.counter.split(' + ').map((t) => COUNTER_TAG[t] ?? t) : [];
    if (!told.includes('divert') || ctx.wall) told.push('wall');
    for (const m of told) if (!lm.forced.includes(m)) lm.forced.push(m);
    if (told.includes('wall')) mem.tags['lava:wall'] = 1;
  }
}

// Plays a level up to `attempts` times, learning after each. Stops at the first win unless `afterWin` is set.
export function playLevel(ctx: AttemptContext, mem: BotMemory, seed: number, attempts: number, afterWin = false): AttemptResult[] {
  const rng = new Rng(seed);
  const out: AttemptResult[] = [];
  for (let a = 0; a < attempts; a++) {
    const r = playAttempt(ctx, mem, rng);
    learn(mem, ctx, r, rng);
    out.push(r);
    if (r.saved && !afterWin) break;
  }
  return out;
}
