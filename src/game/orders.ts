import { Mat } from '../sim/materials';
import type { Game, Villager } from './game';
import { findPathToAny, stepDefault, type Step } from './path';
import { DX, DZ } from './terrain';
import { COSTS } from './economy';

export type OrderKind = 'trench' | 'berm' | 'dam' | 'road' | 'charge' | 'evacuate' | 'pump' | 'clear' | 'shelter' | 'keep-clear';

export type OrderSpec =
  | { kind: 'trench'; x0: number; z0: number; x1: number; z1: number; depth: number; priority?: number }
  | { kind: 'berm'; x0: number; z0: number; x1: number; z1: number; height: number; priority?: number }
  | { kind: 'dam'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  | { kind: 'road'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  | { kind: 'charge'; x: number; z: number; radius: number; depth?: number; priority?: number }
  | { kind: 'pump'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  | { kind: 'clear'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  // A dug-in, earth-roofed bunker over the rectangle (SHELTER_MIN..SHELTER_MAX columns a side): every column is cut
  // SHELTER_DEPTH down. When finished, villagers take cover in it whenever the alarm is up (see Game.takeCover).
  | { kind: 'shelter'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  // A rectangle idle villagers never stand or muster in (workers still enter it for a job there). Free, no labour,
  // allowed in the eruption too; in force from placement (status 'done') until cancelled.
  | { kind: 'keep-clear'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  | { kind: 'evacuate'; wave?: boolean };

// What a spec resolves to: task columns, each column's target top, and the pump outlet (-1 otherwise).
export interface Plan {
  cols: number[];
  targets: number[];
  outlet: number;
}

export interface Task {
  col: number; // x + z * world.w
  targetTop: number; // desired terrain.top for the column
  claimedBy: number; // worker claim id (villager id, or MACHINE_CLAIM_BASE + machine id) or -1
  done: boolean;
}

export interface Order {
  id: number;
  kind: OrderKind;
  priority: number; // 1..5, higher first
  tasks: Task[];
  status: 'open' | 'done' | 'cancelled';
  fuse: number; // charge only: ticks left once placed, -1 before
  x: number;
  z: number;
  x1: number; // keep-clear: the rectangle's far corner (x, z otherwise)
  z1: number;
  radius: number;
  depth: number; // charge: bore depth, 0 = surface charge placed by villagers
  bored: number; // charge: cells a drill has removed so far
  boreY: number; // charge: y of the bore bottom, -1 before the drill finishes
  outlet: number; // pump: outlet column, -1 otherwise
  liquid: number; // pump: liquid Mat drawn, fixed at the first claim (0 before)
  pipe: number[]; // pump: columns of the pipe laid so far
  dry: number; // pump: ticks in a row without source liquid
  blocked: string | null; // why the order cannot progress right now (e.g. 'out of funds'), else null
}

// What the shared labour code needs from a worker. Villagers and machines both satisfy it.
export interface Worker {
  x: number;
  z: number;
  path: Int32Array | null;
  pathPos: number;
  task: number; // task ref (order id * SLOT + task index), -(column + 2) for a free walk, -1 none
  work: number;
}

export type Mode = 'dig' | 'fill';
export type Reach = 'arrived' | 'moving' | 'lost';

export const PLACE_TICKS = 6;
export const FUSE_TICKS = 90;
export const DIG_TICKS: Partial<Record<number, number>> = {
  [Mat.ASH]: 6,
  [Mat.SAND]: 10,
  [Mat.GRAVEL]: 12,
  [Mat.SOIL]: 16,
  [Mat.WOOD]: 30,
  [Mat.LEAF]: 4,
  [Mat.ROCK]: 80,
};
export const PIT_MATS: number[] = [Mat.SOIL, Mat.SAND, Mat.GRAVEL];
// Machines claim tasks in the same book; their claim ids sit above every villager id.
export const MACHINE_CLAIM_BASE = 10000;

const RETRY_TICKS = 15;
// An idle villager whose search found nothing waits 15, 30, 60 ... ticks before the next one, capped here.
const RETRY_MAX = 8 * RETRY_TICKS;
const SAFE_KEEP = 2; // no borrow pit or spoil within this many columns of the safe point
// Task refs: order id * SLOT + task index. Free refs (spoil dump or borrow pit) are -(column + 2).
const SLOT = 65536;
// Carrying token for dynamite; not a Mat.
const DYNAMITE = 255;
const KINDS: OrderKind[] = ['trench', 'berm', 'dam', 'road', 'charge', 'evacuate', 'pump', 'clear', 'shelter', 'keep-clear'];
export const SHELTER_MIN = 2;
export const SHELTER_MAX = 4;
export const SHELTER_DEPTH = 1; // one step down, so villagers can walk in
const STATUSES: Order['status'][] = ['open', 'done', 'cancelled'];
// An idle villager walks to the muster point after this many ticks without a job (between hauls it is idle for at
// most a work search interval, so the crew does not drift off mid-job).
export const MUSTER_AFTER = 60;
// Idle villagers stop within this many columns (Chebyshev) of the muster column (Game.musterCol).
export const MUSTER_SPREAD = 2;

// The cell an order is reported at (the safe point for an evacuation).
function anchorOf(g: Game, spec: OrderSpec): [number, number] {
  if (spec.kind === 'evacuate') return [g.level.safe.x, g.level.safe.z];
  if (spec.kind === 'charge') return [spec.x, spec.z];
  return [spec.x0, spec.z0];
}

function inRange(v: number, lo: number, hi: number): boolean {
  return Number.isInteger(v) && v >= lo && v <= hi;
}

// Earthworks: the orders that cut or fill the ground and so have dig/fill modes.
export function isEarth(o: Order): boolean {
  return o.kind === 'trench' || o.kind === 'berm' || o.kind === 'dam' || o.kind === 'road' || o.kind === 'shelter';
}

function insideWorld(w: { w: number; d: number }, x: number, z: number): boolean {
  return Number.isInteger(x) && Number.isInteger(z) && x >= 0 && z >= 0 && x < w.w && z < w.d;
}

// Checks a spec against the game and works out its task columns and targets. Pure: add() and estimateCost() share it.
export function planOrder(g: Game, spec: OrderSpec): Plan | null {
  const { phase, terrain: t, world: w } = g;
  if (phase === 'over') return null;
  if (phase === 'eruption' && spec.kind !== 'charge' && spec.kind !== 'evacuate' && spec.kind !== 'keep-clear') return null;
  if (spec.kind === 'evacuate') return { cols: [], targets: [], outlet: -1 };
  if (!inRange(spec.priority ?? 3, 1, 5)) return null;
  if (spec.kind === 'charge') {
    const depth = spec.depth ?? 0;
    if (!insideWorld(w, spec.x, spec.z) || !inRange(depth, 0, 6)) return null;
    if (depth > 0 && !g.options.drilledCharges) return null;
    // Surface charges are small (capped by the game options); drilled charges may reach radius 5.
    if (!inRange(spec.radius, 1, depth === 0 ? g.options.surfaceChargeRadius : 5)) return null;
    const col = spec.x + spec.z * w.w;
    return { cols: [col], targets: [t.top[col]], outlet: -1 };
  }
  if (spec.kind === 'clear') return clearPlan(g, spec);
  if (spec.kind === 'keep-clear')
    return insideWorld(w, spec.x0, spec.z0) && insideWorld(w, spec.x1, spec.z1) ? { cols: [], targets: [], outlet: -1 } : null;
  if (spec.kind === 'shelter') {
    if (!insideWorld(w, spec.x0, spec.z0) || !insideWorld(w, spec.x1, spec.z1)) return null;
    const [xa, xb] = [Math.min(spec.x0, spec.x1), Math.max(spec.x0, spec.x1)];
    const [za, zb] = [Math.min(spec.z0, spec.z1), Math.max(spec.z0, spec.z1)];
    if (!inRange(xb - xa + 1, SHELTER_MIN, SHELTER_MAX) || !inRange(zb - za + 1, SHELTER_MIN, SHELTER_MAX)) return null;
    const cols: number[] = [];
    for (let z = za; z <= zb; z++) for (let x = xa; x <= xb; x++) cols.push(x + z * w.w);
    return { cols, targets: cols.map((c) => Math.max(0, groundUnder(g, c) - SHELTER_DEPTH)), outlet: -1 };
  }
  if (spec.kind === 'pump') {
    if (!insideWorld(w, spec.x0, spec.z0) || !insideWorld(w, spec.x1, spec.z1)) return null;
    const c0 = spec.x0 + spec.z0 * w.w;
    const c1 = spec.x1 + spec.z1 * w.w;
    if (c0 === c1) return null;
    return { cols: [c0], targets: [t.top[c0]], outlet: c1 };
  }
  if (!insideWorld(w, spec.x0, spec.z0) || !insideWorld(w, spec.x1, spec.z1)) return null;
  const c0 = spec.x0 + spec.z0 * w.w;
  const c1 = spec.x1 + spec.z1 * w.w;
  const cols = lineCols(spec.x0, spec.z0, spec.x1, spec.z1, w.w);
  const top = t.top;
  let targets: number[];
  switch (spec.kind) {
    case 'trench':
      if (!inRange(spec.depth, 1, 6)) return null;
      targets = cols.map((c) => Math.max(0, top[c] - spec.depth));
      break;
    case 'berm':
      if (!inRange(spec.height, 1, 6)) return null;
      // Height above the ground, under any vegetation (which is cut first, see modeOf).
      targets = cols.map((c) => Math.min(w.h, groundUnder(g, c) + spec.height));
      break;
    case 'dam': {
      const crest = Math.min(w.h, Math.max(top[c0], top[c1]) + 1);
      targets = cols.map(() => crest);
      break;
    }
    case 'road': {
      const a = top[c0];
      const b = top[c1];
      targets = cols.map((_, k) => (cols.length > 1 ? Math.round(a + ((b - a) * k) / (cols.length - 1)) : a));
      break;
    }
  }
  return { cols, targets, outlet: -1 };
}

// Firebreak: every column within Chebyshev 1 of the line that stands under WOOD or LEAF, outside building footprints.
// Each task's target is the ground under the trees, so the dig loop cuts from the top down until it reaches it.
function clearPlan(g: Game, spec: Extract<OrderSpec, { kind: 'clear' }>): Plan | null {
  const { terrain: t, world: w } = g;
  if (!insideWorld(w, spec.x0, spec.z0) || !insideWorld(w, spec.x1, spec.z1)) return null;
  const seen = new Set<number>();
  const cols: number[] = [];
  const targets: number[] = [];
  for (const line of lineCols(spec.x0, spec.z0, spec.x1, spec.z1, w.w)) {
    const lx = line % w.w;
    const lz = Math.floor(line / w.w);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = lx + dx;
        const z = lz + dz;
        if (!insideWorld(w, x, z) || seen.has(x + z * w.w)) continue;
        seen.add(x + z * w.w);
        if (g.buildings.some((b) => x >= b.def.x && x < b.def.x + b.def.w && z >= b.def.z && z < b.def.z + b.def.d))
          continue;
        const col = x + z * w.w;
        const y = groundUnder(g, col);
        if (y === t.top[col] || !isTree(t.topMat[col])) continue;
        cols.push(col);
        targets.push(y);
      }
  }
  return { cols, targets, outlet: -1 };
}

// The column's top below any WOOD/LEAF resting on it (the column top itself when it is not vegetation).
export function groundUnder(g: Game, col: number): number {
  const { terrain: t, world: w } = g;
  const x = col % w.w;
  const z = (col - x) / w.w;
  let y = t.top[col];
  while (y > 0 && isTree(w.get(x, y - 1, z))) y--;
  return y;
}

function isTree(m: number): boolean {
  return m === Mat.WOOD || m === Mat.LEAF;
}

// Integer Bresenham line, made 4-connected by adding the corner column of every diagonal step.
export function lineCols(x0: number, z0: number, x1: number, z1: number, W: number): number[] {
  const out: number[] = [];
  const dx = Math.abs(x1 - x0);
  const dz = -Math.abs(z1 - z0);
  const sx = x0 < x1 ? 1 : -1;
  const sz = z0 < z1 ? 1 : -1;
  let x = x0;
  let z = z0;
  let err = dx + dz;
  for (;;) {
    out.push(x + z * W);
    if (x === x1 && z === z1) return out;
    const e2 = 2 * err;
    const mx = e2 >= dz;
    const mz = e2 <= dx;
    if (mx) {
      err += dz;
      x += sx;
      if (mz) out.push(x + z * W);
    }
    if (mz) {
      err += dx;
      z += sz;
    }
  }
}

export class OrderBook {
  readonly orders: Order[] = [];
  readonly road: Uint8Array;
  // The surface material each road column had when it was stamped (see update).
  private readonly roadMat: Uint8Array;
  private readonly g: Game;
  private readonly index: Map<number, Task>[] = [];
  // Columns of unfinished earthwork tasks. Villagers never step onto one (they may step off), so nobody walks
  // across a half-built berm or trench and strands on the far side.
  private block: Uint8Array;
  // Villager labour step rule.
  // Labour walks also keep off dangerous columns (see Game.danger).
  private readonly walk: Step = (t, x0, z0, x1, z1) =>
    this.block[x1 + z1 * t.world.w] === 0 && this.g.danger[x1 + z1 * t.world.w] === 0 && t.canStep(x0, z0, x1, z1);
  // Idle villagers whose last work search found nothing: next tick they may search again, and the gap doubles.
  private readonly retry = new WeakMap<Worker, { at: number; gap: number }>();
  // Set when a search for work found no reachable task (reset before each seekWork).
  private missed = false;
  // The claim on each column (-1 = none), across every order: two tasks on one column are never worked at once.
  private readonly colClaim: Int32Array;
  // Why the latest add() returned null, in words for the player; null after an accepted order.
  lastRejection: string | null = null;
  // Bumped when a keep-clear zone is added or cancelled (Game.keepClear caches the zone mask against it).
  zoneRev = 0;

  constructor(g: Game) {
    this.g = g;
    this.road = new Uint8Array(g.world.w * g.world.d);
    this.roadMat = new Uint8Array(g.world.w * g.world.d);
    this.block = new Uint8Array(g.world.w * g.world.d);
    this.colClaim = new Int32Array(g.world.w * g.world.d).fill(-1);
  }

  add(spec: OrderSpec): Order | null {
    if (spec.kind === 'evacuate') {
      if (this.g.phase === 'over') return this.reject(spec, 'the eruption is over');
      this.g.evacuate(spec.wave);
      const o = this.push('evacuate', 3, [], this.g.level.safe.x, this.g.level.safe.z, 0);
      o.status = 'done';
      this.accept(o);
      return o;
    }
    const plan = planOrder(this.g, spec);
    if (!plan) return this.reject(spec, this.reasonFor(spec));
    if (spec.kind === 'keep-clear') {
      const o = this.push('keep-clear', spec.priority ?? 3, [], spec.x0, spec.z0, 0);
      o.x1 = spec.x1;
      o.z1 = spec.z1;
      o.status = 'done';
      this.zoneRev++;
      this.accept(o);
      return o;
    }
    const priority = spec.priority ?? 3;
    const tasks = plan.cols.map((col, k) => ({ col, targetTop: plan.targets[k], claimedBy: -1, done: false }));
    if (spec.kind !== 'charge' && spec.kind !== 'pump' && spec.kind !== 'clear') for (const tk of tasks) this.block[tk.col] = 1;
    let o: Order;
    switch (spec.kind) {
      case 'charge':
        o = this.push('charge', priority, tasks, spec.x, spec.z, spec.radius, spec.depth ?? 0, -1);
        break;
      case 'pump':
        o = this.push('pump', priority, tasks, spec.x0, spec.z0, 0, 0, plan.outlet);
        break;
      default:
        o = this.push(spec.kind, priority, tasks, spec.x0, spec.z0, 0);
    }
    this.accept(o);
    return o;
  }

  cancel(id: number): void {
    const o: Order | undefined = this.orders[id];
    const zone = o?.kind === 'keep-clear' && o.status === 'done';
    if (!o || (o.status !== 'open' && !zone) || o.fuse >= 0) return; // a lit fuse cannot be cancelled
    o.status = 'cancelled';
    if (zone) this.zoneRev++;
    for (const tk of o.tasks) this.unclaim(tk);
    this.g.emit('order-cancelled', o.x, o.z, { cause: o.kind, id });
  }

  setPriority(id: number, priority: number): void {
    const o: Order | undefined = this.orders[id];
    if (o && inRange(priority, 1, 5)) o.priority = priority;
  }

  update(): void {
    const { terrain: t, villagers } = this.g;
    for (const v of villagers) if (v.task >= 0 && (!v.alive || v.evacuated || v.evacuating)) this.drop(v);
    // An earthwork that still has work is blocked while the budget cannot pay for one dig and its placement.
    const broke = this.g.budget > 0 && this.g.remaining < COSTS.wageDig + COSTS.wagePlace;
    for (const o of this.orders) {
      if (o.status !== 'open' || o.kind === 'pump') continue; // pumps finish themselves
      if (o.kind === 'charge') {
        if (o.fuse > 0 && --o.fuse === 0) {
          this.g.explodeAt(o.x, o.boreY, o.z, o.radius, 'charge');
          o.tasks[0].done = true;
          o.status = 'done';
          this.g.emit('order-done', o.x, o.z, { cause: o.kind, id: o.id });
        }
        continue;
      }
      let finished = true;
      for (const tk of o.tasks) {
        const top = t.top[tk.col];
        tk.done = o.kind === 'dam' ? top >= tk.targetTop : top === tk.targetTop;
        if (!tk.done) finished = false;
      }
      o.blocked = broke && isEarth(o) && o.tasks.some((tk) => !tk.done) ? 'out of funds' : null;
      if (finished) {
        o.status = 'done';
        o.blocked = null;
        if (o.kind === 'road')
          for (const tk of o.tasks) {
            this.road[tk.col] = 1;
            this.roadMat[tk.col] = t.topMat[tk.col];
          }
        this.g.emit('order-done', o.x, o.z, { cause: o.kind, id: o.id });
      }
    }
    // A road stays valid only while the surface it was built to is still there: a later cut or blast removes it.
    for (const o of this.orders)
      if (o.status === 'done' && o.kind === 'road')
        for (const tk of o.tasks)
          if (this.road[tk.col] === 1 && (t.top[tk.col] !== tk.targetTop || t.topMat[tk.col] !== this.roadMat[tk.col]))
            this.road[tk.col] = 0;
    this.block.fill(0);
    for (const o of this.orders) if (o.status === 'open' && isEarth(o)) for (const tk of o.tasks) if (!tk.done) this.block[tk.col] = 1;
  }

  brain(_g: Game, v: Villager): boolean {
    const danger = this.g.danger;
    if (v.exposure > 0 || (v.task >= 0 && danger[this.taskOf(v.task)?.col ?? 0] > 0)) {
      this.drop(v);
      return false;
    }
    if (v.task === -1 && !(v.carrying === 0 ? this.seekWork(v) : this.seekDelivery(v, v.id, this.walk))) {
      if (!v.path) this.clearSite(v);
      if (v.carrying === 0 && ++v.idle >= MUSTER_AFTER && !v.path && this.due(v.id)) this.muster(v);
      return false;
    }
    v.idle = 0;
    return this.run(v);
  }

  // An idle villager away from the muster point (or standing in a keep-clear zone) walks to a musterable column near
  // it. A failed search waits another MUSTER_AFTER ticks.
  private muster(v: Villager): void {
    const g = this.g;
    const m = g.musterCol();
    if (m < 0) return;
    const W = g.world.w;
    const mx = m % W;
    const mz = Math.floor(m / W);
    // Around a fallback column (nothing musterable left) any gatherable column will do.
    const fit = g.musterable(m) ? (c: number) => g.musterable(c) : (c: number) => g.gatherable(c);
    const goal = (x: number, z: number): boolean => Math.max(Math.abs(x - mx), Math.abs(z - mz)) <= MUSTER_SPREAD && fit(x + z * W);
    if (goal(v.x, v.z)) return;
    // The way there never heads toward a slow hazard, when it can (a short cut past the fire is how people die).
    const wide: Step = (t, x0, z0, x1, z1) => g.awayStep(x0 + z0 * t.world.w, x1 + z1 * t.world.w) && this.walk(t, x0, z0, x1, z1);
    const p = findPathToAny(g.terrain, v.x, v.z, goal, 8192, wide) ?? findPathToAny(g.terrain, v.x, v.z, goal, 8192, this.walk);
    if (!p) {
      v.idle = 0;
      return;
    }
    v.path = p;
    v.pathPos = 0;
  }

  // An idle villager standing where an open task must fill would block that placement forever: step off to the
  // nearest walkable column no open task needs (BFS order breaks ties).
  private clearSite(v: Villager): void {
    const W = this.g.world.w;
    const c = v.x + v.z * W;
    const needed = this.orders.some((o) => {
      const tk = o.status === 'open' && isEarth(o) ? this.lookup(o, c) : undefined;
      return tk !== undefined && !tk.done && this.modeOf(tk) === 'fill';
    });
    if (!needed) return;
    const p = findPathToAny(this.g.terrain, v.x, v.z, (x, z) => this.block[x + z * W] === 0);
    if (p) {
      v.path = p;
      v.pathPos = 0;
    }
  }

  hashInto(mix: (n: number) => void): void {
    for (const o of this.orders) {
      mix(KINDS.indexOf(o.kind));
      mix(o.priority);
      mix(STATUSES.indexOf(o.status));
      mix(o.fuse);
      mix(o.x);
      mix(o.z);
      mix(o.x1);
      mix(o.z1);
      mix(o.radius);
      mix(o.depth);
      mix(o.bored);
      mix(o.boreY);
      mix(o.outlet);
      mix(o.liquid);
      mix(o.dry);
      mix(o.pipe.length);
      for (const c of o.pipe) mix(c);
      for (const tk of o.tasks) {
        mix(tk.col);
        mix(tk.targetTop);
        mix(tk.claimedBy);
        mix(+tk.done);
      }
    }
    for (const r of this.road) mix(r);
  }

  // --- Shared labour API (villagers and machines). Claim ids are passed in; see MACHINE_CLAIM_BASE. ---

  private due(claim: number): boolean {
    return (this.g.world.tick + claim) % RETRY_TICKS === 0;
  }

  // Claims the highest-priority, nearest free task that accept() allows. Returns false when none is reachable.
  seek(w: Worker, claim: number, accept: (o: Order, tk: Task) => boolean, step: Step = stepDefault): boolean {
    const open = this.orders
      .filter((o) => o.status === 'open')
      .sort((a, b) => b.priority - a.priority || a.id - b.id);
    for (const o of open) {
      // No free task at all: the search below would explore its whole node budget and find nothing.
      if (!o.tasks.some((tk) => this.free(o, tk) && accept(o, tk))) continue;
      const hit = this.nearest(w, step, (c) => {
        const tk = this.lookup(o, c);
        return tk !== undefined && this.free(o, tk) && accept(o, tk);
      });
      if (!hit) continue;
      const tk = this.lookup(o, hit.col);
      if (tk) {
        // Depth-0 charges walk to the depot first, so they take no cached path.
        this.claimTask(w, claim, o, tk, o.kind === 'charge' && o.depth === 0 ? null : hit.path);
        return true;
      }
    }
    return false;
  }

  // Carrying material: deliver to the nearest fill task, else dump on a spoil column.
  seekDelivery(w: Worker, claim: number, step: Step = stepDefault): boolean {
    const fill = this.anyOpen('fill') ? this.nearest(w, step, (c) => this.openTask(c, 'fill') !== null) : null;
    if (fill) {
      const hit = this.openTask(fill.col, 'fill');
      if (hit) {
        this.claimTask(w, claim, hit[0], hit[1], fill.path);
        return true;
      }
    }
    const z = this.zones();
    const dump = this.nearest(w, step, (c) => z.spoil[c] === 0 && this.walkable(c));
    if (!dump) return false;
    w.task = -(dump.col + 2);
    w.path = dump.path;
    w.pathPos = 0;
    w.work = 0;
    return true;
  }

  // Walks to a borrow pit (a free walk, not a task). Fills need material; this is the source.
  borrowPit(w: Worker, step: Step = stepDefault): boolean {
    const z = this.zones();
    const pit = this.nearest(
      w,
      step,
      (c) => z.pit[c] === 0 && this.walkable(c) && PIT_MATS.includes(this.g.terrain.topMat[c]) && this.shallow(c),
    );
    if (!pit) return false;
    w.task = -(pit.col + 2);
    w.path = pit.path;
    w.pathPos = 0;
    w.work = 0;
    return true;
  }

  // A borrow pit only takes a column no lower than any neighbour, so a pit field stays walkable (no moats).
  private shallow(c: number): boolean {
    const top = this.g.terrain.top;
    return this.around(c).every((n) => top[n] <= top[c]);
  }

  // The task a worker holds, or null (also null when the claim has gone stale).
  bound(w: Worker, claim: number): [Order, Task] | null {
    if (w.task < 0) return null;
    const o = this.orders[Math.floor(w.task / SLOT)];
    const tk = o?.tasks[w.task % SLOT];
    if (!o || !tk || o.status !== 'open' || tk.done || tk.claimedBy !== claim) return null;
    return [o, tk];
  }

  release(w: Worker, claim: number): void {
    if (w.task >= 0) {
      const tk = this.taskOf(w.task);
      if (tk && tk.claimedBy === claim) this.unclaim(tk);
    }
    w.task = -1;
    w.work = 0;
  }

  // Mode of an earthwork task: fill when below target, dig when above and diggable, else none.
  modeOf(tk: Task): Mode | null {
    const t = this.g.terrain;
    const top = t.top[tk.col];
    // Vegetation on a task column is cut before anything is built on it: soil on grass or a crown would sit on fuel
    // that later burns away under it and leaves the earthwork hollow.
    if (isTree(t.topMat[tk.col])) return 'dig';
    if (top < tk.targetTop) return 'fill';
    if (top > tk.targetTop && DIG_TICKS[t.topMat[tk.col]] !== undefined) return 'dig';
    return null;
  }

  // Columns a worker must stand next to to work site: the four neighbours.
  adjacent(site: number): (x: number, z: number) => boolean {
    const W = this.g.world.w;
    const sx = site % W;
    const sz = Math.floor(site / W);
    return (x, z) => Math.abs(x - sx) + Math.abs(z - sz) === 1;
  }

  // Whether a worker or machine stands on column c.
  occupied(c: number): boolean {
    const W = this.g.world.w;
    return (
      this.g.villagers.some((u) => u.alive && !u.evacuated && u.x + u.z * W === c) ||
      this.g.fleet.machines.some((m) => m.alive && m.x + m.z * W === c)
    );
  }

  // Columns that belong to an open order's task list (machines keep off them).
  taskCols(): Uint8Array {
    const out = new Uint8Array(this.g.world.w * this.g.world.d);
    for (const o of this.orders) if (o.status === 'open') for (const tk of o.tasks) if (!tk.done) out[tk.col] = 1;
    return out;
  }

  // Walks one step toward a goal. go() moves the worker along w.path; the step rule is the worker's own.
  reachWith(w: Worker, goal: (x: number, z: number) => boolean, go: () => void, step: Step = stepDefault): Reach {
    if (goal(w.x, w.z)) {
      w.path = null;
      return 'arrived';
    }
    if (!w.path || w.pathPos >= w.path.length) {
      const p = findPathToAny(this.g.terrain, w.x, w.z, goal, 8192, step);
      if (!p) return 'lost';
      w.path = p;
      w.pathPos = 0;
    }
    go();
    return 'moving';
  }

  private unclaim(tk: Task): void {
    tk.claimedBy = -1;
    this.colClaim[tk.col] = -1;
  }

  private accept(o: Order): void {
    this.lastRejection = null;
    this.g.emit('order-added', o.x, o.z, { cause: o.kind, id: o.id });
  }

  private reject(spec: OrderSpec, reason: string): null {
    const [x, z] = anchorOf(this.g, spec);
    this.lastRejection = reason;
    this.g.emit('order-rejected', x, z, { cause: reason });
    return null;
  }

  // The reason planOrder refused a spec (only called when it did).
  private reasonFor(spec: OrderSpec): string {
    const g = this.g;
    if (g.phase === 'over') return 'the eruption is over';
    if (g.phase === 'eruption' && spec.kind !== 'charge') return 'only charges, keep-clear zones and evacuation during the eruption';
    if ('priority' in spec && spec.priority !== undefined && !inRange(spec.priority, 1, 5)) return 'priority must be 1 to 5';
    if (spec.kind === 'charge' && (spec.depth ?? 0) > 0 && !g.options.drilledCharges) return 'drilled charges are not unlocked';
    return 'the order does not fit the ground here';
  }

  private push(
    kind: OrderKind,
    priority: number,
    tasks: Task[],
    x: number,
    z: number,
    radius: number,
    depth = 0,
    outlet = -1,
  ): Order {
    const o: Order = {
      id: this.orders.length,
      kind,
      priority,
      tasks,
      status: 'open',
      fuse: -1,
      x,
      z,
      x1: x,
      z1: z,
      radius,
      depth,
      bored: 0,
      boreY: -1,
      outlet,
      liquid: 0,
      pipe: [],
      dry: 0,
      blocked: null,
    };
    this.orders.push(o);
    this.index.push(new Map(tasks.map((t) => [t.col, t] as const)));
    return o;
  }

  private lookup(o: Order, col: number): Task | undefined {
    return this.index[o.id].get(col);
  }

  private taskOf(ref: number): Task | undefined {
    return this.orders[Math.floor(ref / SLOT)]?.tasks[ref % SLOT];
  }

  private walkable(c: number): boolean {
    const w = this.g.world.w;
    return this.g.terrain.walkable(c % w, Math.floor(c / w));
  }

  private around(c: number): number[] {
    const W = this.g.world.w;
    const D = this.g.world.d;
    const x = c % W;
    const z = Math.floor(c / W);
    const out: number[] = [];
    for (let k = 0; k < 4; k++) {
      const nx = x + DX[k];
      const nz = z + DZ[k];
      if (nx >= 0 && nz >= 0 && nx < W && nz < D) out.push(nx + nz * W);
    }
    return out;
  }

  private free(o: Order, tk: Task): boolean {
    if (tk.done || tk.claimedBy >= 0 || this.colClaim[tk.col] >= 0) return false;
    if (o.kind === 'charge') return o.fuse < 0;
    if (o.kind === 'pump') return true;
    return this.modeOf(tk) !== null;
  }

  // Whether openTask(c, want) can succeed for any column (a cheap guard before a search for one).
  private anyOpen(want: Mode): boolean {
    return this.orders.some(
      (o) => o.status === 'open' && isEarth(o) && o.tasks.some((tk) => !tk.done && tk.claimedBy < 0 && this.modeOf(tk) === want),
    );
  }

  private openTask(c: number, want: Mode): [Order, Task] | null {
    for (const o of this.orders) {
      const tk = o.status === 'open' && isEarth(o) ? this.lookup(o, c) : undefined;
      if (tk && !tk.done && tk.claimedBy < 0 && this.colClaim[c] < 0 && this.modeOf(tk) === want) return [o, tk];
    }
    return null;
  }

  // Nearest standing column (by path) next to a column that satisfies ok; ties broken by low top, then index.
  private nearest(w: Worker, step: Step, ok: (c: number) => boolean): { col: number; path: Int32Array } | null {
    const { world: wd, terrain: t } = this.g;
    const path = findPathToAny(t, w.x, w.z, (x, z) => this.around(x + z * wd.w).some(ok), 8192, step);
    if (!path) {
      this.missed = true;
      return null;
    }
    const end = path.length ? path[path.length - 1] : w.x + w.z * wd.w;
    let col = -1;
    let key = Infinity;
    for (const c of this.around(end)) {
      if (!ok(c)) continue;
      const k = t.top[c] * wd.w * wd.d + c;
      if (k < key) {
        key = k;
        col = c;
      }
    }
    return col < 0 ? null : { col, path };
  }

  private zones(): { spoil: Uint8Array; pit: Uint8Array } {
    const { world: w, buildings, villagers, fleet } = this.g;
    const spoil = new Uint8Array(w.w * w.d);
    const pit = new Uint8Array(w.w * w.d);
    const box = (arr: Uint8Array, x0: number, z0: number, x1: number, z1: number): void => {
      for (let z = Math.max(0, z0); z <= Math.min(w.d - 1, z1); z++)
        for (let x = Math.max(0, x0); x <= Math.min(w.w - 1, x1); x++) arr[x + z * w.w] = 1;
    };
    for (const o of this.orders) {
      if (o.status === 'cancelled') continue;
      for (const tk of o.tasks) {
        const x = tk.col % w.w;
        const z = Math.floor(tk.col / w.w);
        box(spoil, x - 1, z - 1, x + 1, z + 1);
        box(pit, x - 2, z - 2, x + 2, z + 2);
      }
    }
    for (const b of buildings) {
      const d = b.def;
      box(spoil, d.x - 1, d.z - 1, d.x + d.w, d.z + d.d);
      box(pit, d.x - 1, d.z - 1, d.x + d.w, d.z + d.d);
    }
    // The evacuation point and its approach stay untouched.
    const safe = this.g.level.safe;
    box(spoil, safe.x - SAFE_KEEP, safe.z - SAFE_KEEP, safe.x + SAFE_KEEP, safe.z + SAFE_KEEP);
    box(pit, safe.x - SAFE_KEEP, safe.z - SAFE_KEEP, safe.x + SAFE_KEEP, safe.z + SAFE_KEEP);
    for (const u of villagers) {
      if (!u.alive || u.evacuated) continue;
      spoil[u.x + u.z * w.w] = 1;
      pit[u.x + u.z * w.w] = 1;
    }
    for (const m of fleet.machines) {
      if (!m.alive) continue;
      spoil[m.x + m.z * w.w] = 1;
      pit[m.x + m.z * w.w] = 1;
    }
    return { spoil, pit };
  }

  // Releases the villager's task and anything it was doing for it.
  drop(v: Villager): void {
    this.release(v, v.id);
    if (v.carrying === DYNAMITE) v.carrying = 0;
    if (!v.evacuating) v.path = null;
  }

  private claimTask(w: Worker, claim: number, o: Order, tk: Task, path: Int32Array | null): void {
    tk.claimedBy = claim;
    this.colClaim[tk.col] = claim;
    w.task = o.id * SLOT + o.tasks.indexOf(tk);
    w.path = path;
    w.pathPos = 0;
    w.work = 0;
  }

  // Work search for an idle villager. A search that finds no reachable task (orders over unreachable ground) backs
  // off exponentially, so the search cost stays bounded however long the order is left unworked.
  private seekWork(v: Villager): boolean {
    if (!this.due(v.id)) return false;
    const r = this.retry.get(v);
    if (r && this.g.world.tick < r.at) return false;
    this.missed = false;
    const safe = (o: Order, tk: Task): boolean =>
      o.kind !== 'pump' && !(o.kind === 'charge' && o.depth > 0) && this.g.danger[tk.col] === 0;
    if (this.seek(v, v.id, safe, this.walk)) {
      this.retry.delete(v);
      return true;
    }
    if (this.missed) {
      const gap = Math.min(RETRY_MAX, r ? 2 * r.gap : RETRY_TICKS);
      this.retry.set(v, { at: this.g.world.tick + gap, gap });
    }
    return false;
  }

  // Fill task with no material: take over a reachable dig task, else dig a borrow pit.
  private fetch(v: Villager): boolean {
    this.drop(v);
    const dig = this.anyOpen('dig') ? this.nearest(v, this.walk, (c) => this.openTask(c, 'dig') !== null) : null;
    if (dig) {
      const hit = this.openTask(dig.col, 'dig');
      if (hit) {
        this.claimTask(v, v.id, hit[0], hit[1], dig.path);
        return this.run(v);
      }
    }
    if (!this.borrowPit(v, this.walk)) return false;
    return this.run(v);
  }

  private reach(v: Villager, goal: (x: number, z: number) => boolean): Reach {
    return this.reachWith(v, goal, () => this.g.move(v), this.walk);
  }

  private run(v: Villager): boolean {
    if (v.task < 0) return this.act(v, -v.task - 2);
    const o = this.orders[Math.floor(v.task / SLOT)];
    const tk = o.tasks[v.task % SLOT];
    if (o.status !== 'open' || tk.done || tk.claimedBy !== v.id) {
      this.drop(v);
      return false;
    }
    if (o.kind === 'charge') return this.runCharge(v, o, tk);
    const m = this.modeOf(tk);
    if (m === 'fill' && v.carrying === 0) return this.fetch(v);
    if (m === null || (m === 'dig' && v.carrying > 0)) {
      this.drop(v);
      return false;
    }
    return this.act(v, tk.col);
  }

  // Walk to the site's neighbour, then dig its top cell (carrying 0) or place onto it (carrying > 0).
  private act(v: Villager, site: number): boolean {
    const { world: w, terrain: t } = this.g;
    const r = this.reach(v, this.adjacent(site));
    if (r === 'lost') {
      this.drop(v);
      return false;
    }
    if (r === 'moving') return true;
    const x = site % w.w;
    const z = Math.floor(site / w.w);
    if (v.carrying > 0) {
      // The placement wage was reserved when the cut started (see digCost).
      if (this.occupied(site)) return true;
      if (v.work === 0) v.work = PLACE_TICKS;
      if (--v.work > 0) return true;
      const y = t.top[site];
      if (y >= w.h) {
        this.drop(v);
        return false;
      }
      w.set(x, y, z, v.task >= 0 ? Mat.SOIL : v.carrying);
      t.rescan(x, z);
      this.g.emit('place', x, z, { y, cause: 'villager', id: v.id });
      v.carrying = 0;
    } else {
      const base = DIG_TICKS[t.topMat[site]];
      if (base === undefined || t.top[site] === 0) {
        this.drop(v);
        return false;
      }
      if (v.work === 0) {
        // One rule for a cut that feeds a delivery: the dig wage and the placement wage are reserved together, so a
        // cut that starts is always paid for through to its placement. Neither is charged when the budget cannot.
        if (!this.g.charge(this.digCost(t.topMat[site]))) {
          this.drop(v);
          return false;
        }
        v.work = Math.max(1, Math.ceil(base * this.g.options.digMul));
      }
      if (--v.work > 0) return true;
      const y = t.top[site] - 1;
      const m = w.get(x, y, z);
      w.set(x, y, z, Mat.AIR);
      t.rescan(x, z);
      v.carrying = m === Mat.ROCK ? Mat.GRAVEL : m === Mat.LEAF ? 0 : m; // leaves vanish when cut
      this.g.emit('dig', x, z, { y, cause: 'villager', id: v.id });
    }
    this.drop(v);
    return true;
  }

  // What a villager pays to start cutting a column whose top is mat: the dig wage, plus the placement wage unless
  // the cut is leaves (they vanish, so nothing is carried).
  digCost(mat: number): number {
    return COSTS.wageDig + (mat === Mat.LEAF ? 0 : COSTS.wagePlace);
  }

  private runCharge(v: Villager, o: Order, tk: Task): boolean {
    if (v.carrying !== DYNAMITE) {
      const r = this.reach(v, (x, z) => x + z * this.g.world.w === this.g.depot);
      if (r === 'lost') {
        this.drop(v);
        return false;
      }
      if (r === 'moving') return true;
      if (!this.g.charge(COSTS.explosive)) {
        this.drop(v);
        return false;
      }
      v.carrying = DYNAMITE;
      return true;
    }
    const r = this.reach(v, this.adjacent(tk.col));
    if (r === 'lost') {
      this.drop(v);
      return false;
    }
    if (r === 'moving') return true;
    if (v.work === 0) v.work = PLACE_TICKS;
    if (--v.work > 0) return true;
    // The fuse keeps the placed height: the blast goes off where the charge was set, not on the column's later top.
    o.boreY = this.g.terrain.top[tk.col] - 1;
    o.fuse = FUSE_TICKS;
    this.g.emit('charge-placed', o.x, o.z, { y: o.boreY, id: o.id });
    this.drop(v);
    return true;
  }
}
