import { Mat, PROPS } from '../sim/materials';
import { hash as worldHash, step as simStep } from '../sim/sim';
import { explode } from '../sim/structural';
import type { SimEventKind, World } from '../sim/world';
import type { BuildingDef, Level } from './level';
import { OrderBook } from './orders';
import { CHEAPEST_ACTION, COSTS } from './economy';
import { Fleet, type MachineKind } from './machines';
import { runHazards } from './hazards';
import { findPathToAny } from './path';
import { DX, DZ, Terrain } from './terrain';
import { EVENT_CAP, type GameEvent, type GameEventKind } from './events';
import { CAUSES, Currents, DENSE, P_DAMAGE, P_DESTROY } from './pdc';

export type Phase = 'survey' | 'prepare' | 'eruption' | 'over';
// Where an evacuating villager is: on its way, stuck with no route to the safe point, or safe.
export type EvacState = 'en-route' | 'blocked' | 'safe';

// What a finished run did, for scoring, medals and achievements. Pure reads of the game; nothing here is hashed.
export interface RunOutcome {
  saved: boolean;
  villagers: number;
  alive: number;
  dead: number;
  evacuated: number;
  buildingValueStanding: number;
  buildingValueTotal: number;
  spent: number;
  budget: number; // 0 = unlimited
  trenchLava: boolean; // lava reached a completed trench column during the eruption
}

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
  // Evacuation retry (see Game.setEvacPath): the walkability revision of the last search, the tick of the next allowed
  // search, the current backoff gap, and whether this villager's current blocked spell has been reported.
  evacRev: number;
  evacAt: number;
  evacGap: number;
  evacReported: boolean;
  // Taking cover: heading for, or inside, a finished shelter while the alarm is up (see Game.alarm).
  sheltering: boolean;
  // Self-preservation (see Game.danger): ticks spent on a dangerous column before reacting (the villager runs once it
  // reaches reactTicks), and consecutive ticks without a job (an idle villager walks to the muster point, orders.ts).
  alert: number;
  idle: number;
}

export interface Building {
  def: BuildingDef;
  cells: Int32Array; // grid indices of the WOOD cells captured at construction
  floor: number; // lowest WOOD y: the ground level of the footprint
  roof: number; // one above the highest WOOD y
  wet: number; // consecutive ticks flooded (see INUNDATION_TICKS)
  destroyed: boolean;
}

// A completed berm or dam and the columns on its village side, with their tops when the eruption began (or when the
// order completed, if later). A breach is the first tick one of them holds lava, mud or water above that top.
interface Wall {
  order: number;
  cols: number[];
  tops: number[];
  breached: boolean;
}

// Eruption ticks a stranded evacuee waits before it searches again (doubling up to EVAC_RETRY_MAX).
export const EVAC_RETRY_TICKS = 15;
export const EVAC_RETRY_MAX = 240;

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
// Self-preservation. The danger field is rebuilt every DANGER_EVERY ticks: each slow hazard column (lava, mud, fire,
// hot deposit, water that rose since the last rebuild) seeds a value, which falls by one per column outward and only
// spreads onto ground no higher than the source's surface (fire: two above it), so a wall shields the columns behind
// it. Lava reaches furthest because it keeps coming. Not in it: surges, blasts and ballistics, which arrive faster
// than anyone can run (see Game.applyCurrents), and gas, which villagers do not notice (volcanic CO2 and H2S pooling
// in hollows kill unseen, as at Dieng in 1979); the fumarole is answered by an early evacuation.
export const DANGER_EVERY = 6;
export const LAVA_REACH = 4;
const FIRE_REACH = 2;
// On a wildfire level the fire runs through the dry grass as fast as anyone walks, so it is felt as far off as lava.
const GRASS_FIRE_REACH = LAVA_REACH;
const NEAR_REACH = 1; // mud, hot deposit, rising water
// A villager reacts after REACT_MIN + (0..REACT_SPREAD-1) ticks in danger, fixed per villager from the level seed.
export const REACT_MIN = 3;
const REACT_SPREAD = 8;
// Muster point: in the village, this many columns from its centre on the side away from the main vent (orders.ts
// walks idle villagers there). It stays among the houses: people gather at home, not out in the fields, until a slow
// hazard comes within MUSTER_THREAT columns of it; then it moves to the nearest column that is not threatened (and
// while a wildfire burns, to bare ground: see Game.musterable).
const MUSTER_OUT = 3;
export const MUSTER_THREAT = 8;
const MUSTER_ROUTE = 3 * MUSTER_THREAT; // ... and the walk there does not head toward it within this, where it can
// Flee field (Game.flow): steps from each column to the nearest refuge, rebuilt with the danger field while a slow
// hazard exists. A refuge is walkable, out of danger and outside the houses; while a wildfire burns it must also be
// bare (nothing that burns on it or beside it): rock, sand, the shore, a cleared yard, the safe point.
export const UNREACHED = 0xffff;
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

// Liquids that count as a breach of a wall (see Wall).
function isBreachLiquid(m: number): boolean {
  return m === Mat.LAVA || m === Mat.MUD || m === Mat.WATER;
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

// Sim transition kinds, indexed into the aggregation key (they are also GameEventKinds).
const SIM_KINDS: SimEventKind[] = ['ignite', 'quench', 'chunk-land'];

export class Game {
  readonly level: Level;
  readonly world: World;
  readonly terrain: Terrain;
  readonly options: ResolvedOptions;
  phase: Phase = 'survey';
  phaseTick = 0;
  prepUsed = 0; // preparation ticks played before the eruption began (hazards.pyroClock)
  villagers: Villager[] = [];
  buildings: Building[];
  brain: VillagerBrain | null = null;
  readonly orders: OrderBook;
  readonly fleet: Fleet;
  readonly depot: number; // column the charge crews fetch dynamite from
  budget: number; // 0 = unlimited
  spent = 0;
  trenchLava = false; // lava has reached a completed trench column (see RunOutcome)
  blastTick = -1; // world tick of the latest blast (building damage cause)
  // Pyroclastic currents and blasts in flight (pdc.ts), and the alarm a collapse or blast warning raises: while it is
  // up, villagers who are not evacuating take cover in the nearest finished shelter order, then go back to work.
  readonly currents: Currents;
  alarm = false;
  // Building index + 1 for every column of a footprint (0 = none): where blasts and currents hit buildings.
  private readonly owner: Int16Array;
  // Columns of finished shelters, rebuilt when their count changes (orders only ever finish, never un-finish).
  private readonly shelterCols: Uint8Array;
  private shelterCount = 0;
  // Danger per column (0 = safe; higher = closer to a slow hazard), and the tops at the last rebuild (rising water).
  readonly danger: Uint8Array;
  private readonly lastTop: Int16Array;
  // Rebuilt with danger while any slow hazard exists (hazardous = true): the flee field (UNREACHED where no refuge can be
  // reached) and the distance in columns to the nearest hazard column (capped at 255), and whether a wildfire burns.
  readonly flow: Uint16Array;
  private readonly threat: Uint8Array;
  private readonly queue: Int32Array;
  hazardous = false;
  private wildfire = false; // a wildfire level in eruption, or one where fire burns: refuges and musters must be bare
  private dangerRev = 0; // danger rebuilds so far; a fallback muster column is only searched again after one
  private musterRev = -1;
  // Keep-clear zones (OrderBook.zoneRev tracks their changes) and the cached muster column (-1 = recompute).
  private readonly zoneCols: Uint8Array;
  private zoneRev = -1;
  private muster = -1;
  private readonly walkTicks: number;
  private readonly exposureLimit: number;
  private events: GameEvent[] = [];
  // Sim transitions of this step, aggregated per (kind, 8^3 block); flushed at the end of step.
  private simAgg = new Map<number, GameEvent>();
  private walls: Wall[] = [];
  // Huts that have raised a building-damaged event (once per hut).
  private readonly hurtHuts = new Set<Building>();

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
    this.currents = new Currents(level.world.w, level.world.d);
    this.owner = new Int16Array(level.world.w * level.world.d);
    this.shelterCols = new Uint8Array(level.world.w * level.world.d);
    this.danger = new Uint8Array(level.world.w * level.world.d);
    this.lastTop = Int16Array.from(this.terrain.top);
    this.flow = new Uint16Array(level.world.w * level.world.d);
    this.threat = new Uint8Array(level.world.w * level.world.d);
    this.queue = new Int32Array(level.world.w * level.world.d);
    this.zoneCols = new Uint8Array(level.world.w * level.world.d);
    level.buildings.forEach((b, k) => {
      for (let z = b.z; z < b.z + b.d; z++) for (let x = b.x; x < b.x + b.w; x++) this.owner[x + z * level.world.w] = k + 1;
    });
    this.orders = new OrderBook(this);
    this.fleet = new Fleet(this);
    const allowed = this.options.machines;
    if (allowed) {
      // Hire is the only way a machine enters the fleet, so the restriction wraps it.
      const hire = this.fleet.hire.bind(this.fleet);
      this.fleet.hire = (kind) => (allowed.includes(kind) ? hire(kind) : null);
    }
    this.brain = (g, v) => this.orders.brain(g, v);
    this.world.onSim = (kind, i) => this.simEvent(kind, i);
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
          evacRev: -1,
          evacAt: 0,
          evacGap: 0,
          evacReported: false,
          sheltering: false,
          alert: 0,
          idle: 0,
        });
    });
  }

  startPrepare(): void {
    if (this.phase === 'survey') this.setPhase('prepare');
  }

  startEruption(): void {
    if (this.phase === 'prepare') this.setPhase('eruption');
  }

  get crewSize(): number {
    return this.villagers.reduce((n, v) => n + Number(v.alive && !v.evacuated && !v.evacuating), 0);
  }

  evacuate(wave = false): void {
    // Leave active jobs staffed where possible. Among equally busy villagers give
    // those with the longest walk a head start. Never reorder the simulation array.
    const { x, z } = this.level.safe;
    const distance = (v: Villager) => Math.abs(v.x - x) + Math.abs(v.z - z);
    const crew = this.villagers.filter(v => v.alive && !v.evacuated && !v.evacuating);
    if (wave) {
      const busy = (v: Villager) => Number(v.task !== -1 || v.carrying !== 0);
      crew.sort((a, b) => busy(a) - busy(b) || distance(b) - distance(a) || a.id - b.id);
      crew.length = Math.ceil(crew.length / 2);
    }
    let n = 0;
    for (const v of crew) {
      v.evacuating = true;
      v.sheltering = false;
      v.evacReported = false;
      this.setEvacPath(v);
      n++;
    }
    if (n > 0) this.emit('evacuate', this.level.safe.x, this.level.safe.z, { cause: this.phase, n });
  }

  // Where an evacuee stands. Null for villagers who are not evacuating (and for the dead).
  evacState(v: Villager): EvacState | null {
    if (v.evacuated) return 'safe';
    if (!v.alive || !v.evacuating) return null;
    return v.path ? 'en-route' : 'blocked';
  }

  // Events raised since the last drain, oldest first. Draining never changes the game.
  drainEvents(): GameEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  // Raises an event at the current world tick. Used by the game's own rules and by the fleet and hazards.
  emit(kind: GameEventKind, x: number, z: number, extra: Omit<GameEvent, 'tick' | 'kind' | 'x' | 'z'> = {}): void {
    this.events.push({ tick: this.world.tick, kind, x, z, ...extra });
    if (this.events.length > EVENT_CAP) this.events.splice(0, this.events.length - EVENT_CAP);
  }

  // Explodes at a point and rescans the columns it can reach, so later actors in this step see the new ground.
  explodeAt(x: number, y: number, z: number, radius: number, cause: string): void {
    explode(this.world, x, y, z, radius);
    this.terrain.rescan(x, z, Math.ceil(radius));
    this.blastTick = this.world.tick;
    this.emit('blast', x, z, { y, n: radius, cause });
  }

  // Outcome of the run so far: what scoring, medals and achievements read.
  get outcome(): RunOutcome {
    return {
      saved: this.saved,
      villagers: this.villagers.length,
      alive: this.alive,
      dead: this.dead,
      evacuated: this.evacuated,
      buildingValueStanding: this.buildingValueStanding,
      buildingValueTotal: this.buildingValueTotal,
      spent: this.spent,
      budget: this.budget,
      trenchLava: this.trenchLava,
    };
  }

  // Pins the walkability revision a stranded evacuee searched at; the next search needs a changed revision and the gap.
  private setEvacPath(v: Villager): void {
    v.path = this.pathToSafe(v);
    v.pathPos = 0;
    v.evacRev = this.terrain.revision;
    if (v.path) {
      v.evacReported = false;
      v.evacGap = 0;
      return;
    }
    v.evacGap = v.evacGap === 0 ? EVAC_RETRY_TICKS : Math.min(EVAC_RETRY_MAX, 2 * v.evacGap);
    v.evacAt = this.world.tick + v.evacGap;
    if (!v.evacReported) {
      v.evacReported = true;
      this.emit('evac-blocked', v.x, v.z, { id: v.id });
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
    if (this.phase === 'eruption') {
      this.snapshotWalls();
      this.emitVents();
    }
    runHazards(this);
    if (this.currents.hits.length > 0) this.applyCurrents();
    simStep(this.world);
    this.terrain.refreshAwake();
    if (this.world.tick % DANGER_EVERY === 0) this.updateDanger();
    this.orders.update();
    if (this.phase === 'eruption') this.trackTrench();
    for (const v of this.villagers) this.updateVillager(v);
    this.fleet.update();
    for (const b of this.buildings) this.updateBuilding(b);
    if (this.phase === 'eruption') this.checkWalls();
    this.phaseTick++;
    if (this.phase === 'prepare' && this.phaseTick >= this.level.prepTicks) this.startEruption();
    else if (this.phase === 'eruption' && this.phaseTick >= this.level.eruptionTicks)
      this.setPhase('over');
    this.flushSim();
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
          ...(v.evacuating ? [v.evacRev, v.evacAt, v.evacGap, +v.evacReported] : []),
          ...(v.sheltering ? ['s'] : []),
          v.alert,
          v.idle,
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
    const hz = this.level.hazards ?? [];
    if ((this.phase === 'eruption' || this.phase === 'over') && (hz.includes('pdc') || hz.includes('blast'))) parts.push(`prep ${this.prepUsed}`);
    if (this.currents.active || this.alarm) {
      const cur: number[] = [+this.alarm];
      this.currents.hashInto((n) => cur.push(n));
      parts.push(cur.join(','));
    }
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
    if (phase === 'eruption') this.prepUsed = this.phaseTick;
    this.phase = phase;
    this.phaseTick = 0;
    this.emit('phase', this.level.safe.x, this.level.safe.z, { cause: phase });
    if (phase === 'over') this.emit('over', this.level.safe.x, this.level.safe.z);
  }

  // Each vent draws one rng value per tick. A firing vent walks up from its cell past LAVA and turns the first
  // other cell (gas, or a solid plug that cooled over it) into LAVA, searching VENT_REACH cells up.
  private emitVents(): void {
    const w = this.world;
    for (const v of this.level.vents) {
      if (w.rng.float() >= v.rate) continue;
      this.emit('vent-open', v.x, v.z, { y: v.y });
      for (let k = 0; k <= VENT_REACH && v.y + k < w.h; k++) {
        if (w.get(v.x, v.y + k, v.z) === Mat.LAVA) continue;
        w.set(v.x, v.y + k, v.z, Mat.LAVA);
        break;
      }
    }
  }

  // A building footprint or a finished shelter's column: blasts do not flatten timber there.
  structureAt(col: number): boolean {
    return this.owner[col] > 0 || this.shelterAt(col);
  }

  // Whether col is a column of a finished shelter order.
  shelterAt(col: number): boolean {
    const done = this.orders.orders.filter((o) => o.kind === 'shelter' && o.status === 'done');
    if (done.length !== this.shelterCount) {
      this.shelterCount = done.length;
      this.shelterCols.fill(0);
      for (const o of done) for (const tk of o.tasks) this.shelterCols[tk.col] = 1;
    }
    return this.shelterCols[col] === 1;
  }

  // This tick's current and blast hits (pdc.ts): villagers there die unless inside a shelter (a dense flow buries a
  // shelter too, as at Kaliadem in 2006); buildings take the worst pressure on their footprint: damaged from
  // P_DAMAGE, destroyed from P_DESTROY.
  private applyCurrents(): void {
    const { hitP, hitCause } = this.currents;
    const W = this.world.w;
    for (const v of this.villagers) {
      if (!v.alive || v.evacuated) continue;
      const c = v.x + v.z * W;
      if (hitP[c] === 0) continue;
      if (hitCause[c] !== DENSE && v.sheltering && this.shelterAt(c)) continue;
      this.kill(v, CAUSES[hitCause[c]]);
    }
    const worst = new Map<number, number>();
    for (const c of this.currents.hits) {
      const b = this.owner[c] - 1;
      if (b >= 0 && hitP[c] > (worst.get(b) ?? 0)) worst.set(b, hitP[c]);
    }
    for (const [k, p] of worst) {
      const b = this.buildings[k];
      if (b.destroyed || p < P_DAMAGE) continue;
      const c = b.def.x + b.def.z * W;
      const cause = CAUSES[hitCause[this.currents.hits.find((h) => this.owner[h] - 1 === k && hitP[h] === p) ?? c]];
      this.damage(b, cause);
      if (p >= P_DESTROY) {
        this.lose(b, cause);
        this.wreck(b);
      }
    }
  }

  // A building destroyed by pressure: its upper timber is blown away (the floor ring stays as rubble).
  private wreck(b: Building): void {
    const w = this.world;
    for (const i of b.cells) {
      if (w.cells[i] !== Mat.WOOD) continue;
      const x = i % w.w;
      const r = (i - x) / w.w;
      const z = r % w.d;
      const y = (r - z) / w.d;
      if (y > b.floor) w.set(x, y, z, Mat.AIR);
    }
    this.terrain.rescan(b.def.x + (b.def.w >> 1), b.def.z + (b.def.d >> 1), Math.max(b.def.w, b.def.d));
  }

  // Ballistic block impact at (x, z): kills villagers on that column or beside it outside a shelter and damages a
  // building it lands on (roof penetration needs only ~400-1000 J, RESEARCH-PDC.md 1.6).
  impact(x: number, z: number): void {
    const W = this.world.w;
    for (const v of this.villagers) {
      if (!v.alive || v.evacuated || Math.abs(v.x - x) + Math.abs(v.z - z) > 1) continue;
      if (v.sheltering && this.shelterAt(v.x + v.z * W)) continue;
      this.kill(v, 'ballistic');
    }
    if (x < 0 || z < 0 || x >= W || z >= this.world.d) return;
    const b = this.owner[x + z * W] - 1;
    if (b >= 0 && !this.buildings[b].destroyed) this.damage(this.buildings[b], 'ballistic');
  }

  // What a burning hut or villager is put down to. Without wildfire nothing on the island starts a fire but lava (and,
  // rarely, a hot pyroclastic deposit beside it), so the fire is the lava's doing and the answer is a wall or a cut, not a
  // firebreak; with wildfire the embers and the grass are the cause.
  private get fireCause(): string {
    return this.level.hazards?.includes('wildfire') ? 'fire' : 'lava';
  }

  private kill(v: Villager, cause: string): void {
    v.alive = false;
    v.path = null;
    this.emit('villager-dead', v.x, v.z, { cause, id: v.id });
  }

  private updateVillager(v: Villager): void {
    if (!v.alive || v.evacuated) return;
    const w = this.world;
    const t = this.terrain;
    const col = v.x + v.z * w.w;
    const feetY = t.top[col];
    if (isHot(w.get(v.x, feetY, v.z)) || isHot(w.get(v.x, feetY + 1, v.z))) {
      const lava = w.get(v.x, feetY, v.z) === Mat.LAVA || w.get(v.x, feetY + 1, v.z) === Mat.LAVA;
      this.kill(v, lava ? 'lava' : this.fireCause);
      return;
    }
    // Hot PDC deposit underfoot (the column top is the deposit itself).
    if (t.topMat[col] === Mat.PDC) {
      this.kill(v, 'pdc');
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
      const cause = lavaTouching(w, v.x, feetY, v.z)
        ? 'lava'
        : head === Mat.GAS || head === Mat.FUMES || w.get(v.x, feetY, v.z) === Mat.FUMES
          ? 'fumes'
          : t.topMat[col] === Mat.MUD
            ? 'mud'
            : 'flood';
      this.kill(v, cause);
      return;
    }
    if (this.flee(v)) return;
    if (!v.evacuating && this.takeCover(v)) return;
    if (this.brain && !v.evacuating && this.brain(this, v)) return;
    this.move(v);
  }

  // While the alarm is up a villager walks to the nearest finished shelter and stays inside; when it ends, back to work.
  // Returns true when the villager is busy taking cover (the work brain is skipped). Retries a failed search every
  // EVAC_RETRY_TICKS.
  private takeCover(v: Villager): boolean {
    if (!this.alarm) {
      if (v.sheltering) {
        v.sheltering = false;
        v.path = null;
      }
      return false;
    }
    const W = this.world.w;
    if (!this.orders.orders.some((o) => o.kind === 'shelter' && o.status === 'done')) return false;
    if (!v.sheltering) {
      v.sheltering = true;
      v.path = null;
      this.orders.drop(v);
    }
    if (this.shelterAt(v.x + v.z * W)) {
      v.path = null;
      return true;
    }
    if (!v.path && (this.world.tick + v.id) % EVAC_RETRY_TICKS === 0) {
      v.path = findPathToAny(this.terrain, v.x, v.z, (x, z) => this.shelterAt(x + z * W));
      v.pathPos = 0;
      if (this.shelterAt(v.x + v.z * W) || !v.path) return true;
    }
    this.move(v);
    if (this.shelterAt(v.x + v.z * W)) this.emit('shelter-enter', v.x, v.z, { id: v.id });
    return true;
  }

  // Rebuilds the danger field (see DANGER_EVERY): seeds, then one pass per value from the strongest down.
  private updateDanger(): void {
    const { world: w, terrain: t, danger } = this;
    const W = w.w;
    const layer = W * w.d;
    const src = new Int16Array(layer); // surface level a column's danger came from
    const byValue: number[][] = Array.from({ length: LAVA_REACH + 2 }, () => []);
    const sources: number[] = [];
    const grass = this.level.hazards?.includes('wildfire') ?? false;
    let fire = false;
    danger.fill(0);
    for (let c = 0; c < layer; c++) {
      const top = t.top[c];
      const m = t.topMat[c];
      const base = c + top * layer;
      const feet = top < w.h ? w.cells[base] : Mat.AIR;
      const head = top + 1 < w.h ? w.cells[base + layer] : Mat.AIR;
      let v = 0;
      let level = top;
      if (m === Mat.LAVA) v = LAVA_REACH + 1;
      else if (feet === Mat.FIRE || head === Mat.FIRE) {
        v = (grass ? GRASS_FIRE_REACH : FIRE_REACH) + 1;
        level = top + 2;
        fire = true;
      } else if (m === Mat.MUD || m === Mat.PDC || (m === Mat.WATER && top > this.lastTop[c])) v = NEAR_REACH + 1;
      this.lastTop[c] = top;
      if (v === 0) continue;
      danger[c] = v;
      src[c] = level;
      byValue[v].push(c);
      sources.push(c);
    }
    for (let v = LAVA_REACH + 1; v > 1; v--)
      for (const c of byValue[v]) {
        if (danger[c] !== v) continue; // raised by a stronger source after it was queued
        const x = c % W;
        const z = (c - x) / W;
        for (let k = 0; k < 4; k++) {
          const nx = x + DX[k];
          const nz = z + DZ[k];
          if (nx < 0 || nz < 0 || nx >= W || nz >= w.d) continue;
          const n = nx + nz * W;
          if (danger[n] >= v - 1 || t.top[n] > src[c]) continue;
          danger[n] = v - 1;
          src[n] = src[c];
          byValue[v - 1].push(n);
        }
      }
    this.dangerRev++;
    // Once the volcano erupts over dry grass people make for bare ground before the first ember lands.
    this.wildfire = grass && (fire || this.phase === 'eruption');
    const was = this.hazardous;
    this.hazardous = sources.length > 0;
    if (!this.hazardous) {
      if (was) this.muster = -1;
      return;
    }
    this.buildThreat(sources);
    this.buildFlow();
  }

  // Distance in columns (4-neighbour, terrain ignored) from every column to the nearest hazard source, capped at 255.
  private buildThreat(sources: number[]): void {
    const { threat, queue } = this;
    const W = this.world.w;
    const D = this.world.d;
    threat.fill(255);
    let n = 0;
    for (const c of sources) {
      threat[c] = 0;
      queue[n++] = c;
    }
    for (let k = 0; k < n; k++) {
      const c = queue[k];
      const d = threat[c] + 1;
      if (d >= 255) break;
      const x = c % W;
      const z = (c - x) / W;
      for (let i = 0; i < 4; i++) {
        const nx = x + DX[i];
        const nz = z + DZ[i];
        if (nx < 0 || nz < 0 || nx >= W || nz >= D) continue;
        const m = nx + nz * W;
        if (threat[m] <= d) continue;
        threat[m] = d;
        queue[n++] = m;
      }
    }
  }

  // The flee field: a breadth-first search out from every refuge over the steps a villager can take toward it, never
  // through a hazard column itself (threat 0); danger columns are crossed, since that is the way out.
  // ponytail: unweighted steps, so a route may graze danger; weight by danger (Dijkstra) if villagers die en route.
  private buildFlow(): void {
    const { flow, queue, threat, terrain: t } = this;
    const W = this.world.w;
    const D = this.world.d;
    flow.fill(UNREACHED);
    let n = 0;
    for (let c = 0; c < flow.length; c++)
      if (this.refuge(c)) {
        flow[c] = 0;
        queue[n++] = c;
      }
    for (let k = 0; k < n; k++) {
      const c = queue[k];
      const x = c % W;
      const z = (c - x) / W;
      for (let i = 0; i < 4; i++) {
        const nx = x + DX[i];
        const nz = z + DZ[i];
        if (nx < 0 || nz < 0 || nx >= W || nz >= D) continue;
        const m = nx + nz * W;
        if (flow[m] !== UNREACHED || threat[m] === 0 || !t.canStep(nx, nz, x, z)) continue;
        flow[m] = flow[c] + 1;
        queue[n++] = m;
      }
    }
  }

  // A column to flee to (see UNREACHED).
  private refuge(c: number): boolean {
    const W = this.world.w;
    return this.danger[c] === 0 && this.owner[c] === 0 && (!this.wildfire || this.bare(c)) && this.terrain.walkable(c % W, (c - (c % W)) / W);
  }

  // Nothing that burns on the column or the 8 around it (houses count): fire cannot reach someone standing there.
  private bare(c: number): boolean {
    const W = this.world.w;
    const x = c % W;
    const z = (c - x) / W;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= this.world.d) continue;
        const m = nx + nz * W;
        if (this.owner[m] > 0 || PROPS[this.terrain.topMat[m]].flammable) return false;
      }
    return true;
  }

  // Ticks this villager stands in danger before it runs: fixed per villager, from the level seed (no rng draw, so the
  // sim's random stream is the same whether or not anyone ever flees).
  reactTicks(v: Villager): number {
    let h = Math.imul(this.level.seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(v.id + 1, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return REACT_MIN + ((h >>> 0) % REACT_SPREAD);
  }

  // Self-preservation: on a dangerous column (or, with no job, on grass while a wildfire threatens: a grass fire outruns
  // anyone), once its reaction time has passed, a villager drops its job (the task goes back to the book) and runs down
  // the flee field (Game.flow) toward the nearest refuge, out of danger and, while a wildfire threatens, onto bare
  // ground; it keeps running until it stands on one. Where no refuge can be reached it steps to
  // the neighbour with the least danger, preferring higher ground, and with no better neighbour it stays where it is
  // (boxed in, the least bad cell is its own). Returns true while it is running. An evacuee with a route keeps walking
  // it; one without a route runs like anyone else.
  private flee(v: Villager): boolean {
    const W = this.world.w;
    const c = v.x + v.z * W;
    const here = this.danger[c];
    const running = v.alert >= this.reactTicks(v);
    const away = this.hazardous && this.flow[c] !== 0 && this.flow[c] !== UNREACHED;
    const exposed = away && this.wildfire && v.task < 0 && v.carrying === 0;
    if ((here === 0 && !exposed && !(running && away)) || (v.evacuating && v.path)) {
      v.alert = 0;
      return false;
    }
    if (!running) {
      v.alert++;
      return false;
    }
    if (v.task >= 0 || v.path || v.sheltering) {
      this.orders.drop(v);
      v.sheltering = false;
      v.path = null;
    }
    if (v.cooldown > 0) {
      v.cooldown--;
      return true;
    }
    const t = this.terrain;
    let best = -1;
    for (let k = 0; k < 4; k++) {
      const nx = v.x + DX[k];
      const nz = v.z + DZ[k];
      if (!t.canStep(v.x, v.z, nx, nz)) continue;
      const n = nx + nz * W;
      if (away) {
        // Downhill on the flee field; ties to the lower danger.
        if (this.flow[n] >= this.flow[c]) continue;
        if (best < 0 || this.flow[n] < this.flow[best] || (this.flow[n] === this.flow[best] && this.danger[n] < this.danger[best])) best = n;
        continue;
      }
      if (this.danger[n] >= here) continue;
      if (best < 0 || this.danger[n] < this.danger[best] || (this.danger[n] === this.danger[best] && t.top[n] > t.top[best]))
        best = n;
    }
    if (best >= 0) this.enter(v, best % W, Math.floor(best / W));
    return true;
  }

  // Whether col lies in a keep-clear zone (an order of kind 'keep-clear' that is in force).
  keepClear(col: number): boolean {
    if (this.zoneRev !== this.orders.zoneRev) {
      this.zoneRev = this.orders.zoneRev;
      this.muster = -1;
      this.zoneCols.fill(0);
      const W = this.world.w;
      for (const o of this.orders.orders) {
        if (o.kind !== 'keep-clear' || o.status !== 'done') continue;
        for (let z = Math.min(o.z, o.z1); z <= Math.max(o.z, o.z1); z++)
          for (let x = Math.min(o.x, o.x1); x <= Math.max(o.x, o.x1); x++) this.zoneCols[x + z * W] = 1;
      }
    }
    return this.zoneCols[col] === 1;
  }

  // A column idle villagers may stand on: walkable, out of danger, outside keep-clear zones and house footprints.
  gatherable(col: number): boolean {
    const W = this.world.w;
    return this.owner[col] === 0 && this.danger[col] === 0 && !this.keepClear(col) && this.terrain.walkable(col % W, Math.floor(col / W));
  }

  // Whether a muster walk may step from one column to the next: never toward a slow hazard unless both are more than
  // MUSTER_ROUTE columns from it (a grass fire runs faster than people walk, so a short cut toward it kills).
  awayStep(from: number, to: number): boolean {
    return !this.hazardous || this.threat[to] >= this.threat[from] || this.threat[to] > MUSTER_ROUTE;
  }

  // A column idle villagers gather on: gatherable, no slow hazard within MUSTER_THREAT columns, and while a wildfire
  // burns, bare (see Game.bare). Gas is not a threat here: villagers do not notice it (see DANGER_EVERY).
  musterable(col: number): boolean {
    return this.gatherable(col) && (!this.hazardous || this.threat[col] > MUSTER_THREAT) && (!this.wildfire || this.bare(col));
  }

  // The muster column: the musterable column nearest a point MUSTER_OUT from the village centre on the side away
  // from the main vent (with none, the nearest gatherable one). Recomputed when it stops being musterable or the zones
  // change; -1 when no column is even gatherable.
  musterCol(): number {
    this.keepClear(0); // syncs the zones first, which may drop the cached column
    if (this.muster >= 0 && (this.musterable(this.muster) || (this.musterRev === this.dangerRev && this.gatherable(this.muster))))
      return this.muster;
    this.musterRev = this.dangerRev;
    const W = this.world.w;
    const c = this.villageCentre();
    const vent = this.level.vents[0]; // with no vent the muster point is the village centre
    const dx = vent ? c.x - (vent.x + 0.5) : 0;
    const dz = vent ? c.z - (vent.z + 0.5) : 0;
    const len = Math.hypot(dx, dz) || 1;
    const tx = c.x + (dx / len) * MUSTER_OUT;
    const tz = c.z + (dz / len) * MUSTER_OUT;
    let best = -1;
    let bestD = Infinity;
    let fallback = -1;
    let fallbackD = Infinity;
    for (let col = 0; col < this.danger.length; col++) {
      const d = ((col % W) + 0.5 - tx) ** 2 + (Math.floor(col / W) + 0.5 - tz) ** 2;
      if (d >= fallbackD && d >= bestD) continue;
      if (!this.gatherable(col)) continue;
      if (d < fallbackD) {
        fallbackD = d;
        fallback = col;
      }
      if (d < bestD && this.musterable(col)) {
        bestD = d;
        best = col;
      }
    }
    this.muster = best >= 0 ? best : fallback;
    return this.muster;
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
      this.emit('villager-safe', v.x, v.z, { id: v.id });
      return;
    }
    // A stranded evacuee searches again once the walkability has changed and its backoff gap has passed.
    if (v.evacuating && !v.path && this.terrain.revision !== v.evacRev && w.tick >= v.evacAt) this.setEvacPath(v);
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
        this.setEvacPath(v);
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

  // Terrain, hazards and the sim have settled for this tick; the walls' village-side columns are read here.
  private snapshotWalls(): void {
    for (const o of this.orders.orders) {
      if (o.status !== 'done' || (o.kind !== 'berm' && o.kind !== 'dam')) continue;
      if (this.walls.some((wl) => wl.order === o.id)) continue;
      const own = new Set(o.tasks.map((tk) => tk.col));
      const cols: number[] = [];
      for (const tk of o.tasks) {
        for (const n of this.neighbours(tk.col)) {
          if (own.has(n) || cols.includes(n) || this.distToVillage(n) >= this.distToVillage(tk.col)) continue;
          cols.push(n);
        }
      }
      this.walls.push({ order: o.id, cols, tops: cols.map((c) => this.terrain.top[c]), breached: false });
    }
  }

  private checkWalls(): void {
    const t = this.terrain;
    for (const wl of this.walls) {
      if (wl.breached) continue;
      wl.cols.forEach((c, k) => {
        if (wl.breached || t.top[c] <= wl.tops[k] || !isBreachLiquid(t.topMat[c])) return;
        wl.breached = true;
        this.emit('wall-breached', c % this.world.w, Math.floor(c / this.world.w), { id: wl.order });
      });
    }
  }

  // Lava on a completed trench column: the trench was in the lava's path.
  private trackTrench(): void {
    if (this.trenchLava) return;
    const t = this.terrain;
    for (const o of this.orders.orders)
      if (o.status === 'done' && o.kind === 'trench' && o.tasks.some((tk) => t.topMat[tk.col] === Mat.LAVA)) {
        this.trenchLava = true;
        return;
      }
  }

  private neighbours(col: number): number[] {
    const W = this.world.w;
    const x = col % W;
    const z = Math.floor(col / W);
    const out: number[] = [];
    for (let k = 0; k < 4; k++) {
      const nx = x + DX[k];
      const nz = z + DZ[k];
      if (nx >= 0 && nz >= 0 && nx < W && nz < this.world.d) out.push(nx + nz * W);
    }
    return out;
  }

  private villageCentre(): { x: number; z: number } {
    const b = this.level.buildings;
    let x = 0;
    let z = 0;
    for (const d of b) {
      x += d.x + d.w / 2;
      z += d.z + d.d / 2;
    }
    return { x: x / b.length, z: z / b.length };
  }

  private distToVillage(col: number): number {
    const c = this.villageCentre();
    return Math.hypot((col % this.world.w) + 0.5 - c.x, Math.floor(col / this.world.w) + 0.5 - c.z);
  }

  // Sim transitions arrive per cell; they are counted per (kind, block) and emitted once per tick at flush.
  private simEvent(kind: SimEventKind, i: number): void {
    const w = this.world;
    const x = i % w.w;
    const z = Math.floor(i / w.w) % w.d;
    const y = Math.floor(i / (w.w * w.d));
    const block = (x >> 3) + (z >> 3) * w.bw + (y >> 3) * w.bw * w.bd;
    const key = block * SIM_KINDS.length + SIM_KINDS.indexOf(kind);
    const e = this.simAgg.get(key);
    if (e) e.n = (e.n ?? 0) + 1;
    else this.simAgg.set(key, { tick: w.tick, kind, x, z, y, n: 1 });
  }

  private flushSim(): void {
    for (const e of this.simAgg.values()) this.events.push(e);
    this.simAgg.clear();
    if (this.events.length > EVENT_CAP) this.events.splice(0, this.events.length - EVENT_CAP);
  }

  // A hut falls when its ground is under water, mud or lava for INUNDATION_TICKS in a row, or when ash, mud, gravel or
  // sand stacks 3 high on half its roof.
  private updateBuilding(b: Building): void {
    if (b.destroyed) return;
    const w = this.world;
    const cause = this.blastTick === w.tick ? 'blast' : this.fireCause;
    let standing = 0;
    for (const i of b.cells) if (w.cells[i] === Mat.WOOD && w.meta[i] === 0) standing++;
    if (standing < b.cells.length) this.damage(b, cause);
    if (standing * 2 < b.cells.length) {
      this.lose(b, cause);
      return;
    }
    const liquid = this.floodOf(b);
    b.wet = liquid ? b.wet + 1 : 0;
    if (liquid && b.wet === 1) this.damage(b, liquid === Mat.MUD ? 'mud' : liquid === Mat.LAVA ? 'lava' : 'flood');
    if (b.wet >= INUNDATION_TICKS) return this.lose(b, liquid === Mat.MUD ? 'mud' : liquid === Mat.LAVA ? 'lava' : 'flood');
    if (this.roofLoaded(b)) {
      this.damage(b, 'ash-load');
      this.lose(b, 'ash-load');
    }
  }

  private damage(b: Building, cause: string): void {
    if (this.hurtHuts.has(b)) return;
    this.hurtHuts.add(b);
    this.emit('building-damaged', b.def.x + b.def.w / 2, b.def.z + b.def.d / 2, { cause, n: b.def.value });
  }

  private lose(b: Building, cause: string): void {
    b.destroyed = true;
    this.emit('building-lost', b.def.x + b.def.w / 2, b.def.z + b.def.d / 2, { cause, n: b.def.value });
  }

  // Half the ground-level ring around the footprint, or half the footprint at ground+1, is flood. Returns the flood
  // material (the most common one counted), or 0 when the hut is not flooded.
  private floodOf(b: Building): number {
    const { def, floor } = b;
    const w = this.world;
    const t = this.terrain;
    const count = new Map<number, number>();
    let ring = 0;
    let ringWet = 0;
    for (let z = def.z - 1; z <= def.z + def.d; z++)
      for (let x = def.x - 1; x <= def.x + def.w; x++) {
        const inside = x >= def.x && x < def.x + def.w && z >= def.z && z < def.z + def.d;
        if (inside || x < 0 || z < 0 || x >= w.w || z >= w.d) continue;
        ring++;
        // The ground-level cell of a column is the one just below its top, which is the liquid itself when submerged.
        const m = w.get(x, t.top[x + z * w.w] - 1, z);
        if (isFlood(m)) {
          ringWet++;
          count.set(m, (count.get(m) ?? 0) + 1);
        }
      }
    let inside = 0;
    let insideWet = 0;
    for (let z = def.z; z < def.z + def.d; z++)
      for (let x = def.x; x < def.x + def.w; x++) {
        inside++;
        const m = w.get(x, floor + 1, z);
        if (isFlood(m)) {
          insideWet++;
          count.set(m, (count.get(m) ?? 0) + 1);
        }
      }
    if (!((ring > 0 && ringWet * 2 >= ring) || insideWet * 2 >= inside)) return 0;
    let best = 0;
    let bestN = -1;
    for (const [m, n] of count) if (n > bestN) {
      best = m;
      bestN = n;
    }
    return best;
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
