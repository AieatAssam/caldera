import { Mat, PROPS } from '../sim/materials';
import { hash as worldHash, step as simStep } from '../sim/sim';
import type { World } from '../sim/world';
import type { BuildingDef, Level } from './level';
import { OrderBook } from './orders';
import { CHEAPEST_ACTION, COSTS } from './economy';
import { Fleet, type MachineKind } from './machines';
import { runHazards } from './hazards';
import { findPathToAny } from './path';
import { DX, DZ, Terrain } from './terrain';

export type Phase = 'survey' | 'prepare' | 'eruption' | 'over';

export interface Villager {
  id: number;
  x: number;
  z: number;
  home: number; // building index
  alive: boolean;
  evacuated: boolean;
  exposure: number;
  path: Int32Array | null;
  pathPos: number;
  cooldown: number;
  evacuating: boolean;
  carrying: number; // Mat id, 0 = nothing
  task: number; // order task ref (see orders.ts), -1 = none
  work: number; // ticks left on the current dig or place
}

export interface Building {
  def: BuildingDef;
  cells: Int32Array; // grid indices of the WOOD cells captured at construction
  floor: number; // lowest WOOD y: the ground level of the footprint
  roof: number; // one above the highest WOOD y
  wet: number; // consecutive ticks flooded (see INUNDATION_TICKS)
  destroyed: boolean;
}

// Orders hook: returning true skips the default movement for this villager this tick.
export type VillagerBrain = (g: Game, v: Villager) => boolean;

export interface GameOptions {
  walkMul?: number; // villager ticks per step multiplier (0.75 = faster)
  digMul?: number; // villager dig ticks multiplier
  exposureMul?: number; // scales EXPOSURE_LIMIT
  machines?: readonly MachineKind[]; // machines that may be hired; undefined = all
  surfaceChargeRadius?: 1 | 2; // cap on depth-0 charge radius
  drilledCharges?: boolean; // false rejects depth >= 1 charges
}

export interface ResolvedOptions {
  walkMul: number;
  digMul: number;
  exposureMul: number;
  machines?: readonly MachineKind[];
  surfaceChargeRadius: 1 | 2;
  drilledCharges: boolean;
}

export const WALK_TICKS = 4;
export const EXPOSURE_LIMIT = 60;
// A vent's lava searches this many cells up from the vent for the first cell it can fill.
export const VENT_REACH = 12;
// Consecutive flooded ticks (water, mud or lava at ground level around, or inside, the footprint) that destroy a hut.
export const INUNDATION_TICKS = 45;
// Night walks this much slower (ticks per step, rounded up).
const NIGHT_WALK_MUL = 1.25;

function woodCells(w: World, def: BuildingDef): Int32Array {
  const cells: number[] = [];
  for (let y = 0; y < w.h; y++)
    for (let z = def.z; z < def.z + def.d; z++)
      for (let x = def.x; x < def.x + def.w; x++) {
        const i = w.idx(x, y, z);
        if (w.cells[i] === Mat.WOOD) cells.push(i);
      }
  return Int32Array.from(cells);
}

// Lowest and highest+1 WOOD y in the footprint.
function woodSpan(w: World, def: BuildingDef): { floor: number; roof: number } {
  let floor = w.h;
  let roof = 0;
  for (let y = 0; y < w.h; y++)
    for (let z = def.z; z < def.z + def.d; z++)
      for (let x = def.x; x < def.x + def.w; x++)
        if (w.cells[w.idx(x, y, z)] === Mat.WOOD) {
          floor = Math.min(floor, y);
          roof = Math.max(roof, y + 1);
        }
  return { floor, roof };
}

// Nearest walkable column in the ring just outside the footprint (scan order breaks ties).
export function spawnColumn(t: Terrain, def: BuildingDef): { x: number; z: number } {
  const cx = def.x + def.w / 2;
  const cz = def.z + def.d / 2;
  let best: { x: number; z: number } | null = null;
  let bestDist = Infinity;
  for (let z = def.z - 1; z <= def.z + def.d; z++)
    for (let x = def.x - 1; x <= def.x + def.w; x++) {
      if (x >= def.x && x < def.x + def.w && z >= def.z && z < def.z + def.d) continue;
      if (!t.walkable(x, z)) continue;
      const dist = Math.abs(x + 0.5 - cx) + Math.abs(z + 0.5 - cz);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x, z };
      }
    }
  if (!best) throw new Error(`no walkable column next to building at ${def.x},${def.z}`);
  return best;
}

// Lava in the cell or next to it at feet height, or directly below.
function lavaTouching(w: World, x: number, y: number, z: number): boolean {
  return (
    w.get(x, y, z) === Mat.LAVA ||
    w.get(x + 1, y, z) === Mat.LAVA ||
    w.get(x - 1, y, z) === Mat.LAVA ||
    w.get(x, y, z + 1) === Mat.LAVA ||
    w.get(x, y, z - 1) === Mat.LAVA ||
    w.get(x, y - 1, z) === Mat.LAVA
  );
}

function isHot(m: number): boolean {
  return m === Mat.LAVA || m === Mat.FIRE;
}

// Liquids that flood a building (water from a burst or rain, mud from a lahar, lava).
function isFlood(m: number): boolean {
  return m === Mat.WATER || m === Mat.MUD || m === Mat.LAVA;
}

// Materials that load a roof until it collapses.
function isRoofLoad(m: number): boolean {
  return m === Mat.ASH || m === Mat.MUD || m === Mat.GRAVEL || m === Mat.SAND;
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

export class Game {
  readonly level: Level;
  readonly world: World;
  readonly terrain: Terrain;
  readonly options: ResolvedOptions;
  phase: Phase = 'survey';
  phaseTick = 0;
  villagers: Villager[] = [];
  buildings: Building[];
  brain: VillagerBrain | null = null;
  readonly orders: OrderBook;
  readonly fleet: Fleet;
  readonly depot: number; // column the charge crews fetch dynamite from
  budget: number; // 0 = unlimited
  spent = 0;
  private readonly walkTicks: number;
  private readonly exposureLimit: number;

  constructor(level: Level, options: GameOptions = {}) {
    this.level = level;
    this.world = level.world;
    this.terrain = new Terrain(level.world);
    this.options = {
      walkMul: options.walkMul ?? 1,
      digMul: options.digMul ?? 1,
      exposureMul: options.exposureMul ?? 1,
      machines: options.machines,
      surfaceChargeRadius: options.surfaceChargeRadius ?? 2,
      drilledCharges: options.drilledCharges ?? true,
    };
    this.walkTicks = Math.ceil(WALK_TICKS * (level.modifiers?.includes('night') ? NIGHT_WALK_MUL : 1) * this.options.walkMul);
    this.exposureLimit = EXPOSURE_LIMIT * this.options.exposureMul;
    this.buildings = level.buildings.map((def) => ({
      def,
      cells: woodCells(level.world, def),
      ...woodSpan(level.world, def),
      wet: 0,
      destroyed: false,
    }));
    this.budget = level.budget;
    this.orders = new OrderBook(this);
    this.fleet = new Fleet(this);
    const allowed = this.options.machines;
    if (allowed) {
      // Hire is the only way a machine enters the fleet, so the restriction wraps it.
      const hire = this.fleet.hire.bind(this.fleet);
      this.fleet.hire = (kind) => (allowed.includes(kind) ? hire(kind) : null);
    }
    this.brain = (g, v) => this.orders.brain(g, v);
    const first = spawnColumn(this.terrain, level.buildings[0]);
    this.depot = first.x + first.z * level.world.w;
    let id = 0;
    level.buildings.forEach((def, home) => {
      const s = spawnColumn(this.terrain, def);
      for (let r = 0; r < def.residents; r++)
        this.villagers.push({
          id: id++,
          x: s.x,
          z: s.z,
          home,
          alive: true,
          evacuated: false,
          exposure: 0,
          path: null,
          pathPos: 0,
          cooldown: 0,
          evacuating: false,
          carrying: 0,
          task: -1,
          work: 0,
        });
    });
  }

  startPrepare(): void {
    if (this.phase === 'survey') this.setPhase('prepare');
  }

  startEruption(): void {
    if (this.phase === 'prepare') this.setPhase('eruption');
  }

  evacuate(): void {
    for (const v of this.villagers) {
      if (!v.alive || v.evacuated) continue;
      v.evacuating = true;
      v.path = this.pathToSafe(v);
      v.pathPos = 0;
    }
  }

  // Arrival counts within distance 1 of the safe point, so the path may end at any of those columns (the safe
  // column itself can be flooded or built on).
  private pathToSafe(v: Villager): Int32Array | null {
    const safe = this.level.safe;
    return findPathToAny(this.terrain, v.x, v.z, (x, z) => Math.abs(x - safe.x) + Math.abs(z - safe.z) <= 1);
  }

  step(): void {
    if (this.phase === 'survey' || this.phase === 'over') return;
    if (this.phase === 'eruption') this.emitVents();
    runHazards(this);
    simStep(this.world);
    this.terrain.refreshAwake();
    this.orders.update();
    for (const v of this.villagers) this.updateVillager(v);
    this.fleet.update();
    for (const b of this.buildings) this.updateBuilding(b);
    this.phaseTick++;
    if (this.phase === 'prepare' && this.phaseTick >= this.level.prepTicks) this.startEruption();
    else if (this.phase === 'eruption' && this.phaseTick >= this.level.eruptionTicks)
      this.setPhase('over');
  }

  get remaining(): number {
    return this.budget === 0 ? Infinity : this.budget - this.spent;
  }

  // Whether the budget (if limited) still covers cost.
  canAfford(cost: number): boolean {
    return cost <= this.remaining;
  }

  // Pays cost if affordable. Returns false and charges nothing otherwise.
  charge(cost: number): boolean {
    if (!this.canAfford(cost)) return false;
    this.spent += cost;
    return true;
  }

  // A limited budget that can no longer pay for the cheapest action.
  get broke(): boolean {
    return this.budget > 0 && this.remaining < CHEAPEST_ACTION;
  }

  hash(): string {
    const parts = [worldHash(this.world), this.phase, String(this.phaseTick), String(this.budget), String(this.spent)];
    const o = this.options;
    if (o.walkMul !== 1 || o.digMul !== 1 || o.exposureMul !== 1 || o.machines || o.surfaceChargeRadius !== 2 || !o.drilledCharges)
      parts.push(
        `opt ${o.walkMul} ${o.digMul} ${o.exposureMul} ${o.surfaceChargeRadius} ${+o.drilledCharges} ${o.machines?.join(',') ?? '*'}`,
      );
    for (const v of this.villagers)
      parts.push(
        [
          v.id,
          v.x,
          v.z,
          v.home,
          +v.alive,
          +v.evacuated,
          v.exposure,
          v.path ? v.path.join(',') : '-',
          v.pathPos,
          v.cooldown,
          +v.evacuating,
          v.carrying,
          v.task,
          v.work,
        ].join(' '),
      );
    for (const b of this.buildings)
      parts.push(`${+b.destroyed} ${b.cells.join(',')}${b.wet > 0 ? ` wet ${b.wet}` : ''}`);
    const orderNums: number[] = [];
    this.orders.hashInto((n) => orderNums.push(n));
    parts.push(orderNums.join(','));
    const fleetNums: number[] = [];
    this.fleet.hashInto((n) => fleetNums.push(n));
    parts.push(fleetNums.join(','));
    return fnv1a(parts.join('|'));
  }

  get alive(): number {
    return this.villagers.filter((v) => v.alive).length;
  }

  get evacuated(): number {
    return this.villagers.filter((v) => v.evacuated).length;
  }

  get dead(): number {
    return this.villagers.length - this.alive;
  }

  get buildingValueStanding(): number {
    return this.buildings.reduce((sum, b) => (b.destroyed ? sum : sum + b.def.value), 0);
  }

  get buildingValueTotal(): number {
    return this.buildings.reduce((sum, b) => sum + b.def.value, 0);
  }

  get saved(): boolean {
    return (
      this.buildingValueStanding >= 0.6 * this.buildingValueTotal &&
      this.alive >= 0.6 * this.villagers.length
    );
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.phaseTick = 0;
  }

  // Each vent draws one rng value per tick. A firing vent walks up from its cell past LAVA and turns the first
  // other cell (gas, or a solid plug that cooled over it) into LAVA, searching VENT_REACH cells up.
  private emitVents(): void {
    const w = this.world;
    for (const v of this.level.vents) {
      if (w.rng.float() >= v.rate) continue;
      for (let k = 0; k <= VENT_REACH && v.y + k < w.h; k++) {
        if (w.get(v.x, v.y + k, v.z) === Mat.LAVA) continue;
        w.set(v.x, v.y + k, v.z, Mat.LAVA);
        break;
      }
    }
  }

  private kill(v: Villager): void {
    v.alive = false;
    v.path = null;
  }

  private updateVillager(v: Villager): void {
    if (!v.alive || v.evacuated) return;
    const w = this.world;
    const t = this.terrain;
    const col = v.x + v.z * w.w;
    const feetY = t.top[col];
    if (isHot(w.get(v.x, feetY, v.z)) || isHot(w.get(v.x, feetY + 1, v.z))) {
      this.kill(v);
      return;
    }
    let add = 0;
    if (lavaTouching(w, v.x, feetY, v.z)) add += 4;
    const head = w.get(v.x, feetY + 1, v.z);
    if (head === Mat.GAS || head === Mat.FUMES) add += 2;
    if (w.get(v.x, feetY, v.z) === Mat.FUMES) add += 2;
    if (PROPS[t.topMat[col]].phase === 'liquid') add += 1; // swimming
    v.exposure = add > 0 ? v.exposure + add : Math.max(0, v.exposure - 1);
    if (v.exposure >= this.exposureLimit) {
      this.kill(v);
      return;
    }
    if (this.brain && !v.evacuating && this.brain(this, v)) return;
    this.move(v);
  }

  // Public so the orders brain can walk villagers along a path it set.
  move(v: Villager): void {
    const w = this.world;
    const t = this.terrain;
    const safe = this.level.safe;
    if (v.evacuating && Math.abs(v.x - safe.x) + Math.abs(v.z - safe.z) <= 1) {
      v.evacuated = true;
      v.evacuating = false;
      v.path = null;
      return;
    }
    if (v.cooldown > 0) {
      v.cooldown--;
      return;
    }
    if (v.path && v.pathPos >= v.path.length) v.path = null;
    if (v.path) {
      const c = v.path[v.pathPos];
      const nx = c % w.w;
      const nz = (c - nx) / w.w;
      if (t.canStep(v.x, v.z, nx, nz)) {
        this.enter(v, nx, nz);
        v.pathPos++;
      } else if (v.evacuating) {
        v.path = this.pathToSafe(v);
        v.pathPos = 0;
      } else {
        v.path = null;
      }
      return;
    }
    if (v.exposure === 0) return;
    for (let k = 0; k < 4; k++) {
      const nx = v.x + DX[k];
      const nz = v.z + DZ[k];
      if (!t.canStep(v.x, v.z, nx, nz)) continue;
      if (lavaTouching(w, nx, t.top[nx + nz * w.w], nz)) continue;
      this.enter(v, nx, nz);
      return;
    }
  }

  private enter(v: Villager, x: number, z: number): void {
    if (v.carrying > 0) this.charge(COSTS.wageHaulPerStep);
    v.x = x;
    v.z = z;
    v.cooldown = this.orders.road[x + z * this.world.w] ? Math.ceil(this.walkTicks / 2) : this.walkTicks;
  }

  // A hut falls when its ground is under water, mud or lava for INUNDATION_TICKS in a row, or when ash, mud, gravel or
  // sand stacks 3 high on half its roof.
  private updateBuilding(b: Building): void {
    if (b.destroyed) return;
    const w = this.world;
    let standing = 0;
    for (const i of b.cells) if (w.cells[i] === Mat.WOOD && w.meta[i] === 0) standing++;
    if (standing * 2 < b.cells.length) {
      b.destroyed = true;
      return;
    }
    b.wet = this.flooded(b) ? b.wet + 1 : 0;
    if (b.wet >= INUNDATION_TICKS || this.roofLoaded(b)) b.destroyed = true;
  }

  // Half the ground-level ring around the footprint, or half the footprint at ground+1, is flood.
  private flooded(b: Building): boolean {
    const { def, floor } = b;
    const w = this.world;
    const t = this.terrain;
    let ring = 0;
    let ringWet = 0;
    for (let z = def.z - 1; z <= def.z + def.d; z++)
      for (let x = def.x - 1; x <= def.x + def.w; x++) {
        const inside = x >= def.x && x < def.x + def.w && z >= def.z && z < def.z + def.d;
        if (inside || x < 0 || z < 0 || x >= w.w || z >= w.d) continue;
        ring++;
        // The ground-level cell of a column is the one just below its top, which is the liquid itself when submerged.
        if (isFlood(w.get(x, t.top[x + z * w.w] - 1, z))) ringWet++;
      }
    let inside = 0;
    let insideWet = 0;
    for (let z = def.z; z < def.z + def.d; z++)
      for (let x = def.x; x < def.x + def.w; x++) {
        inside++;
        if (isFlood(w.get(x, floor + 1, z))) insideWet++;
      }
    return (ring > 0 && ringWet * 2 >= ring) || insideWet * 2 >= inside;
  }

  private roofLoaded(b: Building): boolean {
    const { def, roof } = b;
    const w = this.world;
    let loaded = 0;
    for (let z = def.z; z < def.z + def.d; z++)
      for (let x = def.x; x < def.x + def.w; x++) {
        let stacked = true;
        for (let k = 0; k < 3 && stacked; k++) stacked = isRoofLoad(w.get(x, roof + k, z));
        if (stacked) loaded++;
      }
    return loaded * 2 >= def.w * def.d;
  }
}
