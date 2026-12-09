import { Mat } from '../sim/materials';
import type { Game } from './game';
import { COSTS } from './economy';
import { FUSE_TICKS, MACHINE_CLAIM_BASE, PIT_MATS, isEarth, lineCols, type Order, type Task } from './orders';
import { findPathToAny, type Step } from './path';

export type MachineKind = 'excavator' | 'bulldozer' | 'drill' | 'pump';

interface MachineSpec {
  hire: number;
  fuelTank: number;
  fuelPerTick: number; // while moving or working
  speedTicks: number; // ticks per column
  capacity: number;
}

export const MACHINES: Record<MachineKind, MachineSpec> = {
  excavator: { hire: 400, fuelTank: 600, fuelPerTick: 1, speedTicks: 3, capacity: 4 },
  bulldozer: { hire: 300, fuelTank: 600, fuelPerTick: 1, speedTicks: 3, capacity: 6 },
  drill: { hire: 500, fuelTank: 400, fuelPerTick: 1, speedTicks: 5, capacity: 0 },
  pump: { hire: 250, fuelTank: 900, fuelPerTick: 1, speedTicks: 5, capacity: 0 },
};

const PUMP_TICKS = 6;
export const PUMP_DRY_LIMIT = 300; // ticks without source liquid before a pump order is done
const PIPE_TICKS = 8;
const BORE_TICKS = 10;
const LAVA_LIMIT = 30; // consecutive ticks with lava beside the machine's level before it dies
const PLACE_TICKS = 2;
const DIG_MACHINE = 2;
const DIG_MACHINE_ROCK = 6;

export interface Machine {
  id: number;
  kind: MachineKind;
  x: number;
  z: number;
  fuel: number;
  alive: boolean;
  load: number; // units carried
  loadMat: number; // material of the carried units
  task: number; // task ref (see orders.ts)
  work: number; // ticks left on the current dig, place, bore, pipe or pump step
  path: Int32Array | null;
  pathPos: number;
  cooldown: number; // ticks left in transit to the current column
  lavaTicks: number;
}

const KIND_ORDER: MachineKind[] = ['excavator', 'bulldozer', 'drill', 'pump'];

const claimOf = (m: Machine): number => MACHINE_CLAIM_BASE + m.id;
const liquid = (mat: number): boolean => mat === Mat.WATER || mat === Mat.OIL;
const freeCol = (task: number): number => -task - 2;

// Hired machines work the same order book as villagers. Each machine holds at most one claim, and it drives
// only on columns that are walkable, not held by another machine, and not an open task column.
export class Fleet {
  readonly machines: Machine[] = [];
  private readonly g: Game;
  private taskBlock: Uint8Array = new Uint8Array(0);

  constructor(g: Game) {
    this.g = g;
  }

  // Drive rule: equal tops, or a 1-high step with finished road on both columns.
  private readonly drive: Step = (t, x0, z0, x1, z1) => {
    if (Math.abs(x0 - x1) + Math.abs(z0 - z1) !== 1) return false;
    if (!t.walkable(x0, z0) || !t.walkable(x1, z1)) return false;
    const W = this.g.world.w;
    const c0 = x0 + z0 * W;
    const c1 = x1 + z1 * W;
    if (this.taskBlock[c1] === 1 || this.occupiedAt(x1, z1)) return false;
    const a = t.top[c0];
    const b = t.top[c1];
    if (a === b) return true;
    const road = this.g.orders.road;
    return Math.abs(a - b) <= 1 && road[c0] === 1 && road[c1] === 1;
  };

  hire(kind: MachineKind): Machine | null {
    if (!this.setup()) return null;
    const { world: w, terrain: t, depot } = this.g;
    const free = (x: number, z: number): boolean => t.walkable(x, z) && !this.occupiedAt(x, z);
    const path = findPathToAny(t, depot % w.w, Math.floor(depot / w.w), free, 8192, this.drive);
    if (!path) return null;
    if (!this.g.charge(MACHINES[kind].hire)) return null;
    const spawn = path.length ? path[path.length - 1] : depot;
    const m: Machine = {
      id: this.machines.length,
      kind,
      x: spawn % w.w,
      z: Math.floor(spawn / w.w),
      fuel: MACHINES[kind].fuelTank,
      alive: true,
      load: 0,
      loadMat: 0,
      task: -1,
      work: 0,
      path: null,
      pathPos: 0,
      cooldown: 0,
      lavaTicks: 0,
    };
    this.machines.push(m);
    this.g.emit('machine-hire', m.x, m.z, { cause: kind, id: m.id });
    return m;
  }

  refuel(id: number): boolean {
    const m: Machine | undefined = this.machines[id];
    if (!m || !m.alive || !this.setup()) return false;
    // Fuel burnt since the last refuel is paid for here.
    if (!this.g.charge((MACHINES[m.kind].fuelTank - m.fuel) * COSTS.fuelPerUnit)) return false;
    m.fuel = MACHINES[m.kind].fuelTank;
    return true;
  }

  update(): void {
    this.taskBlock = this.g.orders.taskCols();
    for (const m of this.machines) this.tick(m);
  }

  hashInto(mix: (n: number) => void): void {
    for (const m of this.machines) {
      mix(KIND_ORDER.indexOf(m.kind));
      mix(m.x);
      mix(m.z);
      mix(m.fuel);
      mix(+m.alive);
      mix(m.load);
      mix(m.loadMat);
      mix(m.task);
      mix(m.work);
      mix(m.pathPos);
      mix(m.cooldown);
      mix(m.lavaTicks);
      mix(m.path ? m.path.length : -1);
      if (m.path) for (const c of m.path) mix(c);
    }
  }

  private setup(): boolean {
    return this.g.phase === 'survey' || this.g.phase === 'prepare';
  }

  private occupiedAt(x: number, z: number): boolean {
    return this.machines.some((m) => m.alive && m.x === x && m.z === z);
  }

  private tick(m: Machine): void {
    if (!m.alive) return;
    if (this.lavaKills(m)) {
      this.kill(m);
      return;
    }
    // Out of fuel: stop where we are and give the claim back. Load stays on board.
    if (m.fuel <= 0) {
      this.g.orders.release(m, claimOf(m));
      return;
    }
    if (m.cooldown > 0) {
      m.cooldown--;
      this.burn(m);
      return;
    }
    switch (m.kind) {
      case 'excavator':
        this.excavate(m);
        return;
      case 'bulldozer':
        this.doze(m);
        return;
      case 'drill':
        this.drill(m);
        return;
      case 'pump':
        this.pump(m);
        return;
    }
  }

  private lavaKills(m: Machine): boolean {
    const { world: w, terrain: t } = this.g;
    const col = m.x + m.z * w.w;
    if (t.topMat[col] === Mat.LAVA) return true;
    const y = t.top[col];
    const near =
      w.get(m.x + 1, y, m.z) === Mat.LAVA ||
      w.get(m.x - 1, y, m.z) === Mat.LAVA ||
      w.get(m.x, y, m.z + 1) === Mat.LAVA ||
      w.get(m.x, y, m.z - 1) === Mat.LAVA;
    m.lavaTicks = near ? m.lavaTicks + 1 : 0;
    return m.lavaTicks >= LAVA_LIMIT;
  }

  private kill(m: Machine): void {
    m.alive = false;
    m.load = 0;
    m.path = null;
    this.g.orders.release(m, claimOf(m));
    this.g.emit('machine-lost', m.x, m.z, { cause: m.kind, id: m.id });
  }

  private burn(m: Machine): void {
    const was = m.fuel;
    m.fuel = Math.max(0, m.fuel - MACHINES[m.kind].fuelPerTick);
    if (was > 0 && m.fuel === 0) this.g.emit('machine-fuel-out', m.x, m.z, { cause: m.kind, id: m.id });
  }

  // The claimed task, or null. A stale claim is released here.
  private held(m: Machine): [Order, Task] | null {
    if (m.task < 0) return null;
    const b = this.g.orders.bound(m, claimOf(m));
    if (!b) this.g.orders.release(m, claimOf(m));
    return b;
  }

  // One step along m.path, re-checking the drive rule live so two machines never enter one column.
  private go(m: Machine): void {
    const { world: w, terrain: t } = this.g;
    if (!m.path) return;
    const c = m.path[m.pathPos];
    const nx = c % w.w;
    const nz = (c - nx) / w.w;
    if (!this.drive(t, m.x, m.z, nx, nz)) {
      m.path = null; // blocked: repath next tick, nothing burnt
      return;
    }
    m.x = nx;
    m.z = nz;
    m.pathPos++;
    m.cooldown = MACHINES[m.kind].speedTicks - 1;
    this.burn(m);
  }

  // True once the machine stands next to the goal. A lost route releases the claim.
  private walkTo(m: Machine, goal: (x: number, z: number) => boolean): boolean {
    const r = this.g.orders.reachWith(m, goal, () => this.go(m), this.drive);
    if (r === 'lost') this.g.orders.release(m, claimOf(m));
    return r === 'arrived';
  }

  private digAt(m: Machine, site: number): void {
    const { world: w, terrain: t } = this.g;
    if (!this.walkTo(m, this.g.orders.adjacent(site))) return;
    if (t.top[site] === 0) {
      this.g.orders.release(m, claimOf(m));
      return;
    }
    if (m.work === 0) m.work = t.topMat[site] === Mat.ROCK ? DIG_MACHINE_ROCK : DIG_MACHINE;
    this.burn(m);
    if (--m.work > 0) return;
    const W = w.w;
    const x = site % W;
    const z = Math.floor(site / W);
    const y = t.top[site] - 1;
    const mat = w.get(x, y, z);
    w.set(x, y, z, Mat.AIR);
    this.g.terrain.rescan(x, z);
    m.load++;
    m.loadMat = mat === Mat.ROCK ? Mat.GRAVEL : mat;
    this.g.emit('dig', x, z, { y, cause: 'machine', id: m.id });
  }

  // Places one unit on site (a fill task when claimed, a spoil column when free). The machine releases when empty.
  private placeAt(m: Machine, site: number, mat: number): void {
    const { world: w, terrain: t } = this.g;
    if (!this.walkTo(m, this.g.orders.adjacent(site))) return;
    if (this.g.orders.occupied(site)) return;
    if (m.work === 0) m.work = PLACE_TICKS;
    this.burn(m);
    if (--m.work > 0) return;
    const y = t.top[site];
    if (y >= w.h) {
      this.g.orders.release(m, claimOf(m));
      return;
    }
    const x = site % w.w;
    const z = Math.floor(site / w.w);
    w.set(x, y, z, mat);
    this.g.terrain.rescan(x, z);
    this.g.emit('place', x, z, { y, cause: 'machine', id: m.id });
    m.load--;
    if (m.load === 0) this.g.orders.release(m, claimOf(m));
  }

  private excavate(m: Machine): void {
    const orders = this.g.orders;
    const claim = claimOf(m);
    const cap = MACHINES.excavator.capacity;
    const b = this.held(m);
    if (b) {
      const mode = orders.modeOf(b[1]);
      if (mode === 'dig' && m.load < cap) {
        this.digAt(m, b[1].col);
        return;
      }
      if (mode === 'fill' && m.load > 0) {
        this.placeAt(m, b[1].col, Mat.SOIL);
        return;
      }
      orders.release(m, claim);
    }
    if (m.task <= -2) {
      if (m.load > 0) this.placeAt(m, freeCol(m.task), m.loadMat);
      else orders.release(m, claim);
      return;
    }
    // Keep digging (here or at the next claimable cut) until full; deliver only when nothing is left to dig.
    if (m.load < cap && orders.seek(m, claim, (o, tk) => isEarth(o) && orders.modeOf(tk) === 'dig', this.drive)) return;
    if (m.load > 0) orders.seekDelivery(m, claim, this.drive);
  }

  private doze(m: Machine): void {
    const orders = this.g.orders;
    const claim = claimOf(m);
    const cap = MACHINES.bulldozer.capacity;
    const b = this.held(m);
    if (b) {
      if (orders.modeOf(b[1]) === 'fill') {
        if (m.load > 0) {
          this.placeAt(m, b[1].col, Mat.SOIL);
          return;
        }
        orders.release(m, claim); // empty: go and borrow, then come back for this fill
        orders.borrowPit(m, this.drive);
        return;
      }
      orders.release(m, claim);
    }
    if (m.task <= -2) {
      const pit = freeCol(m.task);
      const t = this.g.terrain;
      if (m.load >= cap || !PIT_MATS.includes(t.topMat[pit]) || t.top[pit] === 0) orders.release(m, claim);
      else this.digAt(m, pit);
      return;
    }
    orders.seek(m, claim, (o, tk) => isEarth(o) && orders.modeOf(tk) === 'fill', this.drive);
  }

  private drill(m: Machine): void {
    const orders = this.g.orders;
    const claim = claimOf(m);
    const b = this.held(m);
    if (b) {
      const [o, tk] = b;
      if (!this.walkTo(m, orders.adjacent(tk.col))) return;
      const { world: w, terrain: t } = this.g;
      if (t.top[tk.col] === 0) {
        orders.cancel(o.id);
        orders.release(m, claimOf(m));
        return;
      }
      if (m.work === 0) m.work = BORE_TICKS;
      this.burn(m);
      if (--m.work > 0) return;
      if (o.bored + 1 >= o.depth && !this.g.charge(COSTS.explosive)) {
        orders.release(m, claimOf(m));
        return;
      }
      const W = w.w;
      const y = t.top[tk.col] - 1;
      // The cuttings leave the world: the bored material is removed, not carried. Mass is lost by design.
      w.set(tk.col % W, y, Math.floor(tk.col / W), Mat.AIR);
      t.rescan(tk.col % W, Math.floor(tk.col / W));
      this.g.emit('machine-work', tk.col % W, Math.floor(tk.col / W), { y, cause: 'bore', id: m.id });
      o.bored++;
      o.boreY = y;
      if (o.bored >= o.depth) {
        o.fuse = FUSE_TICKS;
        orders.release(m, claimOf(m));
      }
      return;
    }
    orders.seek(m, claim, (o) => o.kind === 'charge' && o.depth > 0, this.drive);
  }

  private pump(m: Machine): void {
    const orders = this.g.orders;
    const claim = claimOf(m);
    const { world: w, terrain: t } = this.g;
    const b = this.held(m);
    if (!b) {
      const ok = orders.seek(
        m,
        claim,
        (o, tk) => o.kind === 'pump' && liquid(t.topMat[tk.col]) && (o.liquid === 0 || o.liquid === t.topMat[tk.col]),
        this.drive,
      );
      const got = ok ? orders.bound(m, claim) : null;
      if (got && got[0].liquid === 0) got[0].liquid = t.topMat[got[1].col];
      return;
    }
    const [o, tk] = b;
    if (!this.walkTo(m, orders.adjacent(tk.col))) return;
    const W = w.w;
    const line = lineCols(o.x, o.z, o.outlet % W, Math.floor(o.outlet / W), W);
    if (o.pipe.length < line.length) {
      if (m.work === 0) m.work = PIPE_TICKS;
      this.burn(m);
      if (--m.work > 0) return;
      if (!this.g.charge(COSTS.pipePerColumn)) {
        orders.release(m, claimOf(m));
        return;
      }
      const laid = line[o.pipe.length];
      o.pipe.push(laid);
      this.g.emit('machine-work', laid % W, Math.floor(laid / W), { cause: 'pipe', id: m.id });
      return;
    }
    if (m.work === 0) m.work = PUMP_TICKS;
    this.burn(m);
    if (--m.work > 0) return;
    this.transfer(m, o);
  }

  // One cell of source liquid goes from the suction column to the first AIR cell above the outlet.
  private transfer(m: Machine, o: Order): void {
    const { world: w, terrain: t } = this.g;
    const src = this.source(o);
    if (src < 0) {
      o.dry += PUMP_TICKS;
      if (o.dry >= PUMP_DRY_LIMIT) {
        o.status = 'done';
        this.g.orders.release(m, claimOf(m));
      }
      return;
    }
    const W = w.w;
    const ox = o.outlet % W;
    const oz = Math.floor(o.outlet / W);
    let oy = -1;
    for (let y = t.top[o.outlet]; y < w.h; y++) {
      if (w.get(ox, y, oz) === Mat.AIR) {
        oy = y;
        break;
      }
    }
    if (oy < 0) return; // outlet blocked: wait
    const sx = src % W;
    const sz = Math.floor(src / W);
    w.set(sx, t.top[src] - 1, sz, Mat.AIR);
    w.set(ox, oy, oz, o.liquid);
    t.rescan(sx, sz);
    t.rescan(ox, oz);
    this.g.emit('machine-work', ox, oz, { y: oy, cause: 'pump', id: m.id });
    o.dry = 0;
  }

  // Column to draw from: the suction column first, then the 5x5 block around it in scan order.
  private source(o: Order): number {
    const { world: w, terrain: t } = this.g;
    const check = (x: number, z: number): number => {
      if (x < 0 || z < 0 || x >= w.w || z >= w.d) return -1;
      const c = x + z * w.w;
      return c !== o.outlet && t.topMat[c] === o.liquid && t.top[c] > 0 ? c : -1;
    };
    const centre = check(o.x, o.z);
    if (centre >= 0) return centre;
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const c = check(o.x + dx, o.z + dz);
        if (c >= 0) return c;
      }
    return -1;
  }
}
