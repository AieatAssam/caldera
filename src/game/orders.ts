import { Mat } from '../sim/materials';
import { explode } from '../sim/structural';
import type { Game, Villager } from './game';
import { findPathToAny } from './path';
import { DX, DZ } from './terrain';

export type OrderKind = 'trench' | 'berm' | 'dam' | 'road' | 'charge' | 'evacuate';

export type OrderSpec =
  | { kind: 'trench'; x0: number; z0: number; x1: number; z1: number; depth: number; priority?: number }
  | { kind: 'berm'; x0: number; z0: number; x1: number; z1: number; height: number; priority?: number }
  | { kind: 'dam'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  | { kind: 'road'; x0: number; z0: number; x1: number; z1: number; priority?: number }
  | { kind: 'charge'; x: number; z: number; radius: number; priority?: number }
  | { kind: 'evacuate' };

export interface Task {
  col: number; // x + z * world.w
  targetTop: number; // desired terrain.top for the column
  claimedBy: number; // villager id or -1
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
  radius: number;
}

export const PLACE_TICKS = 6;
export const FUSE_TICKS = 90;
export const DIG_TICKS: Partial<Record<number, number>> = {
  [Mat.ASH]: 6,
  [Mat.SAND]: 10,
  [Mat.GRAVEL]: 12,
  [Mat.SOIL]: 16,
  [Mat.WOOD]: 30,
  [Mat.ROCK]: 80,
};

const RETRY_TICKS = 15;
// Task refs: order id * SLOT + task index. Free refs (spoil dump or borrow pit) are -(column + 2).
const SLOT = 65536;
// Carrying token for dynamite; not a Mat.
const DYNAMITE = 255;
const PIT_MATS: number[] = [Mat.SOIL, Mat.SAND, Mat.GRAVEL];
const KINDS: OrderKind[] = ['trench', 'berm', 'dam', 'road', 'charge', 'evacuate'];
const STATUSES: Order['status'][] = ['open', 'done', 'cancelled'];

type Mode = 'dig' | 'fill';
type Reach = 'arrived' | 'moving' | 'lost';

function inRange(v: number, lo: number, hi: number): boolean {
  return Number.isInteger(v) && v >= lo && v <= hi;
}

// Integer Bresenham line, made 4-connected by adding the corner column of every diagonal step.
function lineCols(x0: number, z0: number, x1: number, z1: number, W: number): number[] {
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
  private readonly g: Game;
  private readonly index: Map<number, Task>[] = [];

  constructor(g: Game) {
    this.g = g;
    this.road = new Uint8Array(g.world.w * g.world.d);
  }

  add(spec: OrderSpec): Order | null {
    const { phase, terrain: t, world: w } = this.g;
    if (phase === 'over') return null;
    if (phase === 'eruption' && spec.kind !== 'charge' && spec.kind !== 'evacuate') return null;
    if (spec.kind === 'evacuate') {
      this.g.evacuate();
      const o = this.push('evacuate', 3, [], this.g.level.safe.x, this.g.level.safe.z, 0);
      o.status = 'done';
      return o;
    }
    const priority = spec.priority ?? 3;
    if (!inRange(priority, 1, 5)) return null;
    if (spec.kind === 'charge') {
      if (!this.inside(spec.x, spec.z) || !inRange(spec.radius, 1, 5)) return null;
      const col = spec.x + spec.z * w.w;
      const task = { col, targetTop: t.top[col], claimedBy: -1, done: false };
      return this.push('charge', priority, [task], spec.x, spec.z, spec.radius);
    }
    if (!this.inside(spec.x0, spec.z0) || !this.inside(spec.x1, spec.z1)) return null;
    const c0 = spec.x0 + spec.z0 * w.w;
    const c1 = spec.x1 + spec.z1 * w.w;
    const cols = lineCols(spec.x0, spec.z0, spec.x1, spec.z1, w.w);
    const top = t.top;
    let tops: number[];
    switch (spec.kind) {
      case 'trench':
        if (!inRange(spec.depth, 1, 6)) return null;
        tops = cols.map((c) => Math.max(0, top[c] - spec.depth));
        break;
      case 'berm':
        if (!inRange(spec.height, 1, 6)) return null;
        tops = cols.map((c) => Math.min(w.h, top[c] + spec.height));
        break;
      case 'dam': {
        const crest = Math.min(w.h, Math.max(top[c0], top[c1]) + 1);
        tops = cols.map(() => crest);
        break;
      }
      case 'road': {
        const a = top[c0];
        const b = top[c1];
        tops = cols.map((_, k) => (cols.length > 1 ? Math.round(a + ((b - a) * k) / (cols.length - 1)) : a));
        break;
      }
    }
    const tasks = cols.map((col, k) => ({ col, targetTop: tops[k], claimedBy: -1, done: false }));
    return this.push(spec.kind, priority, tasks, spec.x0, spec.z0, 0);
  }

  cancel(id: number): void {
    const o: Order | undefined = this.orders[id];
    if (!o || o.status !== 'open' || o.fuse >= 0) return; // a lit fuse cannot be cancelled
    o.status = 'cancelled';
    for (const tk of o.tasks) tk.claimedBy = -1;
  }

  setPriority(id: number, priority: number): void {
    const o: Order | undefined = this.orders[id];
    if (o && inRange(priority, 1, 5)) o.priority = priority;
  }

  update(): void {
    const { world: w, terrain: t, villagers } = this.g;
    for (const v of villagers) if (v.task >= 0 && (!v.alive || v.evacuated || v.evacuating)) this.drop(v);
    for (const o of this.orders) {
      if (o.status !== 'open') continue;
      if (o.kind === 'charge') {
        if (o.fuse > 0 && --o.fuse === 0) {
          explode(w, o.x, t.top[o.tasks[0].col] - 1, o.z, o.radius);
          o.tasks[0].done = true;
          o.status = 'done';
        }
        continue;
      }
      let finished = true;
      for (const tk of o.tasks) {
        const top = t.top[tk.col];
        tk.done = o.kind === 'dam' ? top >= tk.targetTop : top === tk.targetTop;
        if (!tk.done) finished = false;
      }
      if (finished) {
        o.status = 'done';
        if (o.kind === 'road') for (const tk of o.tasks) this.road[tk.col] = 1;
      }
    }
  }

  brain(_g: Game, v: Villager): boolean {
    if (v.exposure > 0) {
      this.drop(v);
      return false;
    }
    if (v.task === -1 && !(v.carrying === 0 ? this.seekWork(v) : this.seekDelivery(v))) return false;
    return this.run(v);
  }

  hashInto(mix: (n: number) => void): void {
    for (const o of this.orders) {
      mix(KINDS.indexOf(o.kind));
      mix(o.priority);
      mix(STATUSES.indexOf(o.status));
      mix(o.fuse);
      mix(o.x);
      mix(o.z);
      mix(o.radius);
      for (const tk of o.tasks) {
        mix(tk.col);
        mix(tk.targetTop);
        mix(tk.claimedBy);
        mix(+tk.done);
      }
    }
    for (const r of this.road) mix(r);
  }

  private push(kind: OrderKind, priority: number, tasks: Task[], x: number, z: number, radius: number): Order {
    const o: Order = { id: this.orders.length, kind, priority, tasks, status: 'open', fuse: -1, x, z, radius };
    this.orders.push(o);
    this.index.push(new Map(tasks.map((t) => [t.col, t] as const)));
    return o;
  }

  private inside(x: number, z: number): boolean {
    const w = this.g.world;
    return Number.isInteger(x) && Number.isInteger(z) && x >= 0 && z >= 0 && x < w.w && z < w.d;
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

  // Mode of a column task: fill when below target, dig when above and diggable, else none.
  private mode(tk: Task): Mode | null {
    const t = this.g.terrain;
    const top = t.top[tk.col];
    if (top < tk.targetTop) return 'fill';
    if (top > tk.targetTop && DIG_TICKS[t.topMat[tk.col]] !== undefined) return 'dig';
    return null;
  }

  private free(o: Order, tk: Task): boolean {
    if (tk.done || tk.claimedBy >= 0) return false;
    return o.kind === 'charge' ? o.fuse < 0 : this.mode(tk) !== null;
  }

  private openTask(c: number, want: Mode): [Order, Task] | null {
    for (const o of this.orders) {
      const tk = o.status === 'open' && o.kind !== 'charge' ? this.lookup(o, c) : undefined;
      if (tk && !tk.done && tk.claimedBy < 0 && this.mode(tk) === want) return [o, tk];
    }
    return null;
  }

  // Nearest standing column (by path) next to a column that satisfies ok; ties broken by low top, then index.
  private nearest(v: Villager, ok: (c: number) => boolean): { col: number; path: Int32Array } | null {
    const { world: w, terrain: t } = this.g;
    const path = findPathToAny(t, v.x, v.z, (x, z) => this.around(x + z * w.w).some(ok));
    if (!path) return null;
    const end = path.length ? path[path.length - 1] : v.x + v.z * w.w;
    let col = -1;
    let key = Infinity;
    for (const c of this.around(end)) {
      if (!ok(c)) continue;
      const k = t.top[c] * w.w * w.d + c;
      if (k < key) {
        key = k;
        col = c;
      }
    }
    return col < 0 ? null : { col, path };
  }

  private zones(): { spoil: Uint8Array; pit: Uint8Array } {
    const { world: w, buildings, villagers } = this.g;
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
    for (const u of villagers) {
      if (!u.alive || u.evacuated) continue;
      spoil[u.x + u.z * w.w] = 1;
      pit[u.x + u.z * w.w] = 1;
    }
    return { spoil, pit };
  }

  private occupied(c: number): boolean {
    const w = this.g.world.w;
    return this.g.villagers.some((u) => u.alive && !u.evacuated && u.x + u.z * w === c);
  }

  private adjacent(site: number): (x: number, z: number) => boolean {
    const W = this.g.world.w;
    const sx = site % W;
    const sz = Math.floor(site / W);
    return (x, z) => Math.abs(x - sx) + Math.abs(z - sz) === 1;
  }

  private drop(v: Villager): void {
    if (v.task >= 0) {
      const tk = this.taskOf(v.task);
      if (tk && tk.claimedBy === v.id) tk.claimedBy = -1;
    }
    if (v.carrying === DYNAMITE) v.carrying = 0;
    v.task = -1;
    v.work = 0;
    if (!v.evacuating) v.path = null;
  }

  private claim(v: Villager, o: Order, tk: Task, path: Int32Array | null): void {
    tk.claimedBy = v.id;
    v.task = o.id * SLOT + o.tasks.indexOf(tk);
    v.path = path;
    v.pathPos = 0;
    v.work = 0;
  }

  private seekWork(v: Villager): boolean {
    if ((this.g.world.tick + v.id) % RETRY_TICKS !== 0) return false;
    const open = this.orders
      .filter((o) => o.status === 'open')
      .sort((a, b) => b.priority - a.priority || a.id - b.id);
    for (const o of open) {
      const hit = this.nearest(v, (c) => {
        const tk = this.lookup(o, c);
        return tk !== undefined && this.free(o, tk);
      });
      if (!hit) continue;
      const tk = this.lookup(o, hit.col);
      if (tk) {
        this.claim(v, o, tk, o.kind === 'charge' ? null : hit.path);
        return true;
      }
    }
    return false;
  }

  // Carrying material: deliver to the nearest fill task, else dump on a spoil column.
  private seekDelivery(v: Villager): boolean {
    const fill = this.nearest(v, (c) => this.openTask(c, 'fill') !== null);
    if (fill) {
      const hit = this.openTask(fill.col, 'fill');
      if (hit) {
        this.claim(v, hit[0], hit[1], fill.path);
        return true;
      }
    }
    const z = this.zones();
    const dump = this.nearest(v, (c) => z.spoil[c] === 0 && this.walkable(c));
    if (!dump) return false;
    v.task = -(dump.col + 2);
    v.path = dump.path;
    v.pathPos = 0;
    v.work = 0;
    return true;
  }

  // Fill task with no material: take over a reachable dig task, else dig a borrow pit.
  private fetch(v: Villager): boolean {
    this.drop(v);
    const dig = this.nearest(v, (c) => this.openTask(c, 'dig') !== null);
    if (dig) {
      const hit = this.openTask(dig.col, 'dig');
      if (hit) {
        this.claim(v, hit[0], hit[1], dig.path);
        return this.run(v);
      }
    }
    const z = this.zones();
    const pit = this.nearest(v, (c) => z.pit[c] === 0 && this.walkable(c) && PIT_MATS.includes(this.g.terrain.topMat[c]));
    if (!pit) return false;
    v.task = -(pit.col + 2);
    v.path = pit.path;
    v.pathPos = 0;
    v.work = 0;
    return this.run(v);
  }

  private reach(v: Villager, goal: (x: number, z: number) => boolean): Reach {
    if (goal(v.x, v.z)) {
      v.path = null;
      return 'arrived';
    }
    if (!v.path || v.pathPos >= v.path.length) {
      const p = findPathToAny(this.g.terrain, v.x, v.z, goal);
      if (!p) return 'lost';
      v.path = p;
      v.pathPos = 0;
    }
    this.g.move(v);
    return 'moving';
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
    const m = this.mode(tk);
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
      if (this.occupied(site)) return true;
      if (v.work === 0) v.work = PLACE_TICKS;
      if (--v.work > 0) return true;
      const y = t.top[site];
      if (y >= w.h) {
        this.drop(v);
        return false;
      }
      w.set(x, y, z, v.task >= 0 ? Mat.SOIL : v.carrying);
      v.carrying = 0;
    } else {
      const ticks = DIG_TICKS[t.topMat[site]];
      if (ticks === undefined || t.top[site] === 0) {
        this.drop(v);
        return false;
      }
      if (v.work === 0) v.work = ticks;
      if (--v.work > 0) return true;
      const y = t.top[site] - 1;
      const m = w.get(x, y, z);
      w.set(x, y, z, Mat.AIR);
      v.carrying = m === Mat.ROCK ? Mat.GRAVEL : m;
    }
    this.drop(v);
    return true;
  }

  private runCharge(v: Villager, o: Order, tk: Task): boolean {
    if (v.carrying !== DYNAMITE) {
      const r = this.reach(v, (x, z) => x + z * this.g.world.w === this.g.depot);
      if (r === 'lost') {
        this.drop(v);
        return false;
      }
      if (r === 'moving') return true;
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
    o.fuse = FUSE_TICKS;
    this.drop(v);
    return true;
  }
}
