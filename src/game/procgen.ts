import { Mat } from '../sim/materials';
import { Rng } from '../sim/rng';
import { World } from '../sim/world';
import type { Biome, BuildingDef, Hazard, Level, LevelOptions, Modifier, Reservoir, Vent } from './level';
import { findPath } from './path';
import { Terrain } from './terrain';

export const SEA = 6;

const SIZE = 128; // x and z extent (was 64)
const HEIGHT = 56; // (was 40)
const BEDROCK = 3; // ROCK below this y; sea WATER sits above it
const SOIL_DEPTH = 3;
const MIN_GROUND = SEA + 3;
const MAX_GROUND = 16;
const CONE_RADIUS = 24; // (was 12)
const ISLAND_C = 64; // (was 32)
const ISLAND_R = 52; // (was 26)
const LANE_HALF = 21; // village lane: houses run this far either way from the centre along the lane
const BOX_V = 8; // village box half-width across the lane (houses reach 5, margin 2, one more for slack)
const SITE_MIN = 34; // village site distance from the crater (was 22)
const SITE_MAX = 46; // (was 27)
const HUT_CLEARANCE = CONE_RADIUS + 5; // every hut corner this far from the crater: room for earthworks
const MIN_TREES = 60; // (was 20)
const TREE_TRIES = 12000; // (was 3000)
const MAX_ATTEMPTS = 60;
const PREP_TICKS = 2400;
const ERUPTION_TICKS = 900;
const VENT_RATE = 0.4;
const SECOND_VENT_RATE = 0.8; // (was 0.2)
const FISSURE_OUT = 3; // second vent: columns outside the village box
// Quake eruption tick: QUAKE_FIRST + 0..QUAKE_SPREAD-1 (was 100-500: a late crack let too little lava through to matter).
const QUAKE_FIRST = 40;
const QUAKE_SPREAD = 161;
const FARM_HEIGHT = 0.5; // farmland island heights are scaled by this
const FARM_INLAND = 8; // farmland village window: every column this far around the site must be land
const GRASS_REACH = 12; // wildfire: dry grass this far around the village box, on the half facing the volcano
const GRASS_BACK = 8; // ... and up to this far past the village centre on the far side
const GRASS_SAFE = 3; // no grass this close to the safe point
const LAHAR_TONGUE = 0.6; // lahar: the gully ice reaches this share of the way from the crater to the village
const LAHAR_ICE = 3; // ... and is this deep
const SCRUB_COUNT = 60; // wildfire in a treeless biome: stubs between vent and village (was 30)
const OASIS = 6; // desert: SOIL only within 6 columns of the village box (was a disc of radius 9 around the centre)
const BASIN_R2 = 56; // reservoir basin radius 7.5 (was 5.5: the flood only wetted the nearest houses)
const WALL_R2 = 90; // reservoir outer wall radius 9.5 (was 7.5)
const RES_REACH = 9; // floor(sqrt(WALL_R2)): the reservoir's half-extent in columns
const BASIN_HALF = 7; // floor(sqrt(BASIN_R2))
// Flood: the reservoir sits off the volcano's side of the village (cosine of the angle between village->reservoir and
// village->crater at most this), so a wall that faces the lava does not also hold the water.
const FLOOD_OFF_VENT = 0.3;
const RESERVOIR_DEPTH = 3;
const RESERVOIR_NEAR = 12; // reservoir centre distance from the village centre, min and max (was 8 and 18)
const RESERVOIR_FAR = 30;
const POND_COUNT = 2; // attempts at ponds (was one attempt at 50 % odds)
const OUTCROPS = 14; // rocky outcrops on the slopes
// Spillway family (lava levels with no featured hazard, seeds divisible by SPILL_EVERY): an old channel leaves the
// gully SPILL_JUNCTION columns from the crater (the foot of the cone), SPILL_TURN off its line, and falls to the sea;
// a levee SPILL_LEVEE above the gully floor seals its head. The gully is incised SPILL_INCISE deep down to the junction, so the lava stays
// in it. The vent runs at SPILL_RATE: a one-column cut through the levee carries that much lava.
export const SPILL_EVERY = 3;
const SPILL_JUNCTION = CONE_RADIUS - 2;
const SPILL_TURN = Math.PI / 3;
const SPILL_LEVEE = 4; // one above the banks
const SPILL_REACH = 60;
export const SPILL_INCISE = 3;
const SPILL_PAST = 2; // the incision ends this many gully columns past the junction
const SPILL_KEEP_OUT = 5; // channel columns stay this far from the village box
const SPILL_RATE = 0.5;
const SAFE_MIN = 16; // safe point distance from the village centre (was 8)
const OIL_CELLS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
];
const NEIGH: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

interface Column {
  top: number; // solid cells are y < top
  land: boolean;
  water: number; // highest WATER y in the column, -1 for none
  rock: boolean; // volcanic surface: ROCK instead of SOIL/SAND
  tree: number; // trunk height, 0 for none
  ice?: number; // ICE cells from the surface down (glacier and lahar caps)
  ash?: boolean; // one ASH cell on the surface
  leaf?: Crown | 'cap'; // LEAF on the trunk: a crown (see CROWNS), or one cell on a stub
  grass?: boolean; // one LEAF cell on the surface: dry grass (wildfire levels)
}

interface Crater {
  x: number;
  z: number;
  floor: number; // solid top of the crater floor; the vent cell is at this y
  rimRadius: number;
  summit: number;
}

interface Hut extends BuildingDef {
  h: number;
}

interface Box {
  x0: number;
  z0: number;
  x1: number; // exclusive
  z1: number; // exclusive
}

interface Plan {
  biome: Biome;
  leafy: boolean; // jungle chosen explicitly: LEAF crowns and double trees
  hazards: Hazard[];
  modifiers: Modifier[];
}

interface TreeSpec {
  target: number;
  min: number;
  leaf: 'box' | 'varied' | null; // every crown a 3x3x2 box (jungle), a seeded mix (default level), or bare trunks
}

// LEAF offsets [dx, dy, dz] from the trunk's top cell. box: 3x3x2. round: a plus at the trunk top, a plus on it and
// one cell above. tall: plus, plus, plus, cap. Every cell touches the trunk or another crown cell, so none floats.
type Crown = 'box' | 'round' | 'tall';
const PLUS: readonly (readonly [number, number])[] = [[0, 0], ...NEIGH];
// Offsets within Manhattan distance 2.
const WIDE: readonly (readonly [number, number])[] = [
  ...PLUS,
  [2, 0],
  [-2, 0],
  [0, 2],
  [0, -2],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const CROWNS: Record<Crown, readonly (readonly [number, number, number])[]> = {
  box: [-1, 0, 1].flatMap((dz) => [-1, 0, 1].flatMap((dx) => [[dx, 0, dz], [dx, 1, dz]] as const)),
  round: [...PLUS.map(([dx, dz]) => [dx, 0, dz] as const), ...PLUS.map(([dx, dz]) => [dx, 1, dz] as const), [0, 2, 0]],
  tall: [0, 1, 2].flatMap((dy) => PLUS.map(([dx, dz]) => [dx, dy, dz] as const)).concat([[0, 3, 0]]),
};
const VARIED: readonly Crown[] = ['box', 'round', 'tall'];

export interface LevelInfo {
  ventToVillage: number;
  landColumns: number;
  attempts: number;
}

const attemptsOf = new WeakMap<Level, number>();

const cellIndex = (x: number, z: number): number => x + z * SIZE;
const inMap = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < SIZE && z < SIZE;
const inBox = (b: Box, x: number, z: number): boolean => x >= b.x0 && x < b.x1 && z >= b.z0 && z < b.z1;
const smooth = (t: number): number => t * t * (3 - 2 * t);
const seaColumn = (): Column => ({ top: BEDROCK, land: false, water: SEA, rock: false, tree: 0 });

// Value noise: seeded lattice values, smoothstep-interpolated.
class ValueNoise {
  private readonly cell: number;
  private readonly n: number;
  private readonly lattice: Float64Array;

  constructor(rng: Rng, cell: number) {
    this.cell = cell;
    this.n = Math.ceil(SIZE / cell) + 2;
    this.lattice = new Float64Array(this.n * this.n);
    for (let i = 0; i < this.lattice.length; i++) this.lattice[i] = rng.float();
  }

  at(x: number, z: number): number {
    const fx = x / this.cell;
    const fz = z / this.cell;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = smooth(fx - ix);
    const tz = smooth(fz - iz);
    const i = iz * this.n + ix;
    const top = this.lattice[i] + (this.lattice[i + 1] - this.lattice[i]) * tx;
    const bottom = this.lattice[i + this.n] + (this.lattice[i + this.n + 1] - this.lattice[i + this.n]) * tx;
    return top + (bottom - top) * tz;
  }
}

function smoothedTop(raw: Float64Array, x: number, z: number): number {
  let sum = 0;
  let n = 0;
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const nz = z + dz;
      if (!inMap(nx, nz) || raw[cellIndex(nx, nz)] < 0) continue;
      sum += raw[cellIndex(nx, nz)];
      n++;
    }
  return sum / n;
}

// Radial island with irregular coast. raw < 0 marks sea. Tops are 3x3-averaged so slopes stay walkable.
// scale compresses the height range (farmland is flatter).
function makeIsland(rng: Rng, scale: number): Column[] {
  const broad = new ValueNoise(rng, 28);
  const mid = new ValueNoise(rng, 12);
  const fine = new ValueNoise(rng, 5);
  const ridge = new ValueNoise(rng, 9);
  const coast = new ValueNoise(rng, 24);
  const raw = new Float64Array(SIZE * SIZE).fill(-1);
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const reach = ISLAND_R * (0.82 + 0.2 * coast.at(x, z));
      const e = 1 - Math.hypot(x - ISLAND_C, z - ISLAND_C) / reach;
      if (e <= 0) continue;
      // Ridges: a folded noise octave (sharp crests where it crosses 0.5).
      const folded = 1 - Math.abs(2 * ridge.at(x, z) - 1);
      const shape = (broad.at(x, z) + 0.5 * mid.at(x, z) + 0.25 * fine.at(x, z) + 0.4 * folded) / 2.15;
      raw[cellIndex(x, z)] = SEA + 1 + 9 * scale * Math.min(0.999, 0.6 * e + 0.4 * shape);
    }
  const cols: Column[] = [];
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++)
      cols.push(
        raw[cellIndex(x, z)] < 0
          ? seaColumn()
          : { top: Math.round(smoothedTop(raw, x, z)), land: true, water: -1, rock: false, tree: 0 },
      );
  return cols;
}

// Cone with a crater, rim and floor. Outside the rim the cone only raises the island.
function addCrater(cols: Column[], rng: Rng): Crater {
  const off = 12 + rng.int(5);
  const angle = rng.float() * 2 * Math.PI;
  const cx = ISLAND_C + Math.round(off * Math.cos(angle));
  const cz = ISLAND_C + Math.round(off * Math.sin(angle));
  const summit = 44 + rng.int(5);
  const rimRadius = 2 + rng.int(2);
  const floor = summit - (2 + rng.int(2));
  const slope = (summit - MIN_GROUND) / (CONE_RADIUS - rimRadius - 1);
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d >= CONE_RADIUS) continue;
      const i = cellIndex(x, z);
      if (d < rimRadius + 1) {
        cols[i] = { top: d < rimRadius ? floor : summit, land: true, water: -1, rock: true, tree: 0 };
        continue;
      }
      const top = Math.round(summit - slope * (d - rimRadius - 1));
      if (top > cols[i].top) cols[i] = { top, land: true, water: -1, rock: true, tree: 0 };
    }
  return { x: cx, z: cz, floor, rimRadius, summit };
}

interface Site {
  x: number;
  z: number;
  ground: number;
  axis: 0 | 1; // 0: the lane runs along x, 1: along z
}

// Distance from a point to the nearest column of a box (0 inside).
function boxDistance(b: Box, x: number, z: number): number {
  const dx = Math.max(b.x0 - x, 0, x - (b.x1 - 1));
  const dz = Math.max(b.z0 - z, 0, z - (b.z1 - 1));
  return Math.hypot(dx, dz);
}

// The village box for a site and lane axis: LANE_HALF + 2 along the lane, BOX_V across it.
function siteBox(x: number, z: number, axis: 0 | 1): Box {
  const u = LANE_HALF + 2;
  return axis === 0
    ? { x0: x - u, z0: z - BOX_V, x1: x + u + 1, z1: z + BOX_V + 1 }
    : { x0: x - BOX_V, z0: z - u, x1: x + BOX_V + 1, z1: z + u + 1 };
}

// Flattest land box (both lane axes) SITE_MIN-SITE_MAX columns from the crater, with every box column at least
// HUT_CLEARANCE from it. Ground is the box's median height, clamped. Farmland (a low island that would otherwise pick
// the beach) also needs a land window FARM_INLAND around the site.
function findSite(cols: Column[], crater: Crater, farm: boolean): Site | null {
  let best: Site | null = null;
  let bestRange = Infinity;
  for (let z = 8; z < SIZE - 8; z++)
    for (let x = 8; x < SIZE - 8; x++) {
      const dv = Math.hypot(x - crater.x, z - crater.z);
      if (dv < SITE_MIN || dv > SITE_MAX) continue;
      if (farm && !inland(cols, x, z)) continue;
      for (const axis of [0, 1] as const) {
        const box = siteBox(x, z, axis);
        if (box.x0 < 2 || box.z0 < 2 || box.x1 > SIZE - 2 || box.z1 > SIZE - 2) continue;
        if (boxDistance(box, crater.x, crater.z) < HUT_CLEARANCE) continue;
        const tops: number[] = [];
        let ok = true;
        for (let bz = box.z0; bz < box.z1 && ok; bz++)
          for (let bx = box.x0; bx < box.x1; bx++) {
            const col = cols[cellIndex(bx, bz)];
            if (!col.land || col.rock) {
              ok = false;
              break;
            }
            tops.push(col.top);
          }
        if (!ok) continue;
        const range = Math.max(...tops) - Math.min(...tops);
        if (range >= bestRange) continue;
        bestRange = range;
        tops.sort((a, b) => a - b);
        const median = tops[tops.length >> 1];
        best = { x, z, axis, ground: Math.min(MAX_GROUND, Math.max(MIN_GROUND, median)) };
      }
    }
  return best;
}

function inland(cols: Column[], x: number, z: number): boolean {
  for (let dz = -FARM_INLAND; dz <= FARM_INLAND; dz++)
    for (let dx = -FARM_INLAND; dx <= FARM_INLAND; dx++) {
      const nx = x + dx;
      const nz = z + dz;
      if (!inMap(nx, nz) || !cols[cellIndex(nx, nz)].land) return false;
    }
  return true;
}

// Footprint plus the 2-column village margin must be land, so the flattened village stays on the island.
function fits(cols: Column[], cand: Hut, others: Hut[]): boolean {
  if (cand.x < 4 || cand.z < 4 || cand.x + cand.w > SIZE - 4 || cand.z + cand.d > SIZE - 4) return false;
  for (let z = cand.z - 2; z < cand.z + cand.d + 2; z++)
    for (let x = cand.x - 2; x < cand.x + cand.w + 2; x++) {
      const col = cols[cellIndex(x, z)];
      if (!col.land || col.rock) return false;
    }
  // One free column between any two footprints.
  return others.every(
    (o) =>
      cand.x >= o.x + o.w + 1 ||
      o.x >= cand.x + cand.w + 1 ||
      cand.z >= o.z + o.d + 1 ||
      o.z >= cand.z + cand.d + 1,
  );
}

// Every footprint corner at least HUT_CLEARANCE from the crater.
function clear(h: Hut, c: Crater): boolean {
  const far = (x: number, z: number): boolean => Math.hypot(x - c.x, z - c.z) >= HUT_CLEARANCE;
  return far(h.x, h.z) && far(h.x + h.w, h.z) && far(h.x, h.z + h.d) && far(h.x + h.w, h.z + h.d);
}

// A footprint of uLen along the lane and vLen across it, anchored at lane offsets (u0, v0) from the site.
function lot(site: Site, u0: number, v0: number, uLen: number, vLen: number): Pick<Hut, 'x' | 'z' | 'w' | 'd'> {
  const along = site.axis === 0;
  return {
    x: site.x + (along ? u0 : v0),
    z: site.z + (along ? v0 : u0),
    w: along ? uLen : vLen,
    d: along ? vLen : uLen,
  };
}

// Village lane: 10-16 houses and 1-2 barns (2 on farmland) in two rows either side of a 3-wide lane that runs through
// the site along its axis. Houses alternate sides and keep one free column between neighbours; barns finish the rows.
function placeLane(cols: Column[], site: Site, crater: Crater, rng: Rng, farm: boolean): Hut[] | null {
  const houses = 10 + rng.int(7);
  const barns = farm ? 2 : 1 + rng.int(2);
  const cursor = [-LANE_HALF, -LANE_HALF]; // along-lane start of the next lot on each side (0: v>0, 1: v<0)
  const huts: Hut[] = [];
  for (let i = 0; i < houses + barns; i++) {
    const barn = i >= houses;
    const side = i % 2;
    const size = barn ? 4 : i === 0 ? 4 : 3 + rng.int(2);
    const across = barn ? 3 : size;
    const u0 = cursor[side];
    if (u0 + size > LANE_HALF) return null;
    const v0 = side === 0 ? 2 : -1 - across;
    const cand: Hut = {
      ...lot(site, u0, v0, size, across),
      h: 2 + rng.int(2),
      value: i === 0 ? 250 : barn ? 180 : 100,
      residents: i === 0 ? 2 : barn ? 0 : 1 + rng.int(2),
    };
    if (!fits(cols, cand, huts) || !clear(cand, crater)) return null;
    huts.push(cand);
    cursor[side] = u0 + size + 1 + rng.int(2);
  }
  return huts;
}

// Villagers are 16-24 (the sum of residents); layouts outside that are retried by generateLevel.
function placeVillage(cols: Column[], site: Site, crater: Crater, rng: Rng, farm: boolean): Hut[] | null {
  for (let k = 0; k < (farm ? 20 : 1); k++) {
    const huts = placeLane(cols, site, crater, rng, farm);
    if (!huts || (farm && !boxIsLand(cols, villageBox(huts)))) continue;
    const people = huts.reduce((sum, h) => sum + h.residents, 0);
    if (people >= 16 && people <= 24) return huts;
  }
  return null;
}

function boxIsLand(cols: Column[], box: Box): boolean {
  for (let z = box.z0; z < box.z1; z++) for (let x = box.x0; x < box.x1; x++) if (!cols[cellIndex(x, z)].land) return false;
  return true;
}

function centreOf(buildings: readonly BuildingDef[]): { x: number; z: number } {
  let x = 0;
  let z = 0;
  for (const b of buildings) {
    x += b.x + b.w / 2;
    z += b.z + b.d / 2;
  }
  return { x: x / buildings.length, z: z / buildings.length };
}

function villageBox(huts: Hut[]): Box {
  return {
    x0: Math.min(...huts.map((h) => h.x)) - 2,
    z0: Math.min(...huts.map((h) => h.z)) - 2,
    x1: Math.max(...huts.map((h) => h.x + h.w)) + 2,
    z1: Math.max(...huts.map((h) => h.z + h.d)) + 2,
  };
}

// Columns of the straight line from a to b, sampled every 0.25 cell and deduplicated.
function linePath(x0: number, z0: number, x1: number, z1: number): number[] {
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 4);
  const path: number[] = [];
  for (let i = 0; i <= n; i++) {
    const c = cellIndex(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(z0 + ((z1 - z0) * i) / n));
    if (path[path.length - 1] !== c) path.push(c);
  }
  return path;
}

// Notch through the rim on the village side, then a non-increasing gully from the notch to the village.
function carveGully(
  cols: Column[],
  crater: Crater,
  centre: { x: number; z: number },
  ground: number,
  box: Box,
  reserved: Uint8Array,
): { cells: number[]; levels: number[] } {
  const len = Math.hypot(centre.x - crater.x, centre.z - crater.z);
  const ux = (centre.x - crater.x) / len;
  const uz = (centre.z - crater.z) / len;
  const along = (x: number, z: number): number => (x - crater.x) * ux + (z - crater.z) * uz;
  const across = (x: number, z: number): number => Math.abs((x - crater.x) * uz - (z - crater.z) * ux);

  for (let z = crater.z - crater.rimRadius - 3; z <= crater.z + crater.rimRadius + 3; z++)
    for (let x = crater.x - crater.rimRadius - 3; x <= crater.x + crater.rimRadius + 3; x++) {
      const a = along(x, z);
      if (!inMap(x, z) || a < crater.rimRadius - 1 || a > crater.rimRadius + 2 || across(x, z) >= 1) continue;
      cols[cellIndex(x, z)] = { top: crater.floor, land: true, water: -1, rock: true, tree: 0 };
      reserved[cellIndex(x, z)] = 1;
    }

  const path = linePath(crater.x, crater.z, centre.x, centre.z);
  const onPath = new Uint8Array(SIZE * SIZE);
  for (const c of path) {
    onPath[c] = 1;
    reserved[c] = 1;
  }
  const gully = path.filter((c) => {
    const x = c % SIZE;
    const z = (c - x) / SIZE;
    return along(x, z) > crater.rimRadius + 2 && !inBox(box, x, z);
  });

  const levels: number[] = [];
  let prev = crater.floor;
  for (const c of gully) {
    prev = Math.max(ground, Math.min(cols[c].top - 1, prev));
    levels.push(prev);
  }
  gully.forEach((c, k) => {
    cols[c] = { ...cols[c], top: levels[k], land: true, water: -1 };
  });
  // Lower the cells beside the channel too, so it reads as a 2-3 wide gully.
  gully.forEach((c, k) => {
    const x = c % SIZE;
    const z = (c - x) / SIZE;
    for (const [dx, dz] of NEIGH) {
      const nx = x + dx;
      const nz = z + dz;
      if (!inMap(nx, nz) || onPath[cellIndex(nx, nz)] || inBox(box, nx, nz)) continue;
      const n = cellIndex(nx, nz);
      cols[n] = { ...cols[n], top: Math.min(cols[n].top, levels[k]) };
      reserved[n] = 1;
    }
  });
  return { cells: gully, levels };
}

// The spillway (see SPILL_EVERY): the shorter of the two channels SPILL_TURN either side of the gully that reach the
// sea within SPILL_REACH columns and keep clear of the village; false when neither does.
function carveSpillway(
  cols: Column[],
  crater: Crater,
  gully: { cells: number[]; levels: number[] },
  box: Box,
  reserved: Uint8Array,
): boolean {
  const k = gully.cells.findIndex((c) => Math.hypot((c % SIZE) - crater.x, Math.floor(c / SIZE) - crater.z) >= SPILL_JUNCTION);
  if (k < 0) return false;
  const j = gully.cells[k];
  const jx = j % SIZE;
  const jz = (j - jx) / SIZE;
  const floor = gully.levels[k] - SPILL_INCISE;
  if (floor - 1 <= SEA + 1) return false;
  const base = Math.atan2(jz - crater.z, jx - crater.x);
  const onGully = new Uint8Array(SIZE * SIZE);
  for (const c of gully.cells) {
    const x = c % SIZE;
    const z = (c - x) / SIZE;
    for (const [dx, dz] of WIDE) if (inMap(x + dx, z + dz)) onGully[cellIndex(x + dx, z + dz)] = 1;
  }
  let best: number[] | null = null;
  for (const side of [1, -1]) {
    const a = base + side * SPILL_TURN;
    const line = linePath(jx, jz, Math.round(jx + Math.cos(a) * SPILL_REACH), Math.round(jz + Math.sin(a) * SPILL_REACH));
    const path: number[] = [];
    let sea = false;
    for (const c of line) {
      const x = c % SIZE;
      const z = (c - x) / SIZE;
      if (!inMap(x, z) || boxDistance(box, x, z) < SPILL_KEEP_OUT) break;
      if (!cols[c].land) {
        sea = true;
        break;
      }
      if (!onGully[c]) path.push(c);
    }
    if (sea && path.length > 0 && (!best || path.length < best.length)) best = path;
  }
  if (!best) return false;
  // Incise the gully SPILL_INCISE deeper from the crater to SPILL_PAST columns past the junction, with stepped sides
  // (one shallower per column out) so villagers can walk down to its floor. The lava stays in it.
  gully.cells.forEach((c, n) => {
    if (n > k + SPILL_PAST) return;
    const x = c % SIZE;
    const z = (c - x) / SIZE;
    for (const [dx, dz] of WIDE) {
      const q = cellIndex(x + dx, z + dz);
      if (!inMap(x + dx, z + dz) || inBox(box, x + dx, z + dz)) continue;
      const depth = SPILL_INCISE - Math.abs(dx) - Math.abs(dz);
      cols[q] = { ...cols[q], top: Math.min(cols[q].top, gully.levels[n] - depth) };
    }
  });
  // The levee: channel columns beside the gully (one ring out), and their neighbours where the channel runs through
  // that ring. The rest of the channel falls one per column.
  const ring = new Uint8Array(SIZE * SIZE);
  for (let c = 0; c < ring.length; c++) {
    if (!onGully[c]) continue;
    const x = c % SIZE;
    const z = (c - x) / SIZE;
    for (const [dx, dz] of NEIGH) if (inMap(x + dx, z + dz) && !onGully[cellIndex(x + dx, z + dz)]) ring[cellIndex(x + dx, z + dz)] = 1;
  }
  let prev = floor;
  for (const c of best) {
    if (!ring[c]) prev = Math.max(SEA + 1, Math.min(cols[c].top - 1, prev - 1));
    const x = c % SIZE;
    const z = (c - x) / SIZE;
    for (const [dx, dz] of PLUS) {
      const n = cellIndex(x + dx, z + dz);
      if (!inMap(x + dx, z + dz) || onGully[n] || !cols[n].land) continue;
      const top = ring[c] || ring[n] ? floor + SPILL_LEVEE : Math.min(cols[n].top, prev);
      cols[n] = { ...cols[n], top, water: -1, tree: 0, rock: true };
      reserved[n] = 1;
    }
  }
  return true;
}

function flattenVillage(cols: Column[], box: Box, ground: number, reserved: Uint8Array): boolean {
  for (let z = box.z0; z < box.z1; z++)
    for (let x = box.x0; x < box.x1; x++) if (!cols[cellIndex(x, z)].land) return false;
  for (let z = box.z0; z < box.z1; z++)
    for (let x = box.x0; x < box.x1; x++) {
      const i = cellIndex(x, z);
      cols[i] = { top: ground, land: true, water: -1, rock: false, tree: 0 };
      reserved[i] = 1;
    }
  return true;
}

// Optional lake: a 3-deep bowl inside a ring of land that stands above the water line.
function tryLake(cols: Column[], reserved: Uint8Array, lx: number, lz: number): boolean {
  const CORE = 6.25; // radius 2.5
  const RING = 20.25; // radius 4.5
  let ringMin = Infinity;
  for (let dz = -5; dz <= 5; dz++)
    for (let dx = -5; dx <= 5; dx++) {
      const r2 = dx * dx + dz * dz;
      if (r2 > RING) continue;
      const x = lx + dx;
      const z = lz + dz;
      if (!inMap(x, z)) return false;
      const i = cellIndex(x, z);
      const col = cols[i];
      if (reserved[i] || !col.land || col.rock || col.tree > 0) return false;
      if (r2 > CORE) ringMin = Math.min(ringMin, col.top);
    }
  if (ringMin < SEA + 4) return false;
  const level = ringMin - 1;
  for (let dz = -5; dz <= 5; dz++)
    for (let dx = -5; dx <= 5; dx++) {
      const r2 = dx * dx + dz * dz;
      if (r2 > RING) continue;
      const i = cellIndex(lx + dx, lz + dz);
      reserved[i] = 1;
      if (r2 <= CORE) cols[i] = { top: level - 2, land: true, water: level, rock: false, tree: 0 };
    }
  return true;
}

function placeLake(cols: Column[], crater: Crater, reserved: Uint8Array, rng: Rng): void {
  for (let t = 0; t < 200; t++) {
    const lx = 6 + rng.int(SIZE - 12);
    const lz = 6 + rng.int(SIZE - 12);
    if (Math.hypot(lx - crater.x, lz - crater.z) < 14) continue;
    if (tryLake(cols, reserved, lx, lz)) return;
  }
}

// Flood reservoir: a basin of 3 water cells over a disc of radius 7.5, walled 2 thick at radius 9.5 and raised to
// 3 above the village ground. The wall segment facing the village is the dam.
function reservoirFits(cols: Column[], reserved: Uint8Array, lx: number, lz: number): boolean {
  for (let dz = -RES_REACH; dz <= RES_REACH; dz++)
    for (let dx = -RES_REACH; dx <= RES_REACH; dx++) {
      const r2 = dx * dx + dz * dz;
      if (r2 > WALL_R2) continue;
      const x = lx + dx;
      const z = lz + dz;
      if (!inMap(x, z)) return false;
      const i = cellIndex(x, z);
      const col = cols[i];
      if (reserved[i] || !col.land || col.rock || col.tree > 0 || col.water >= 0 || col.top < SEA + 2) return false;
    }
  return true;
}

function placeReservoir(
  cols: Column[],
  reserved: Uint8Array,
  centre: { x: number; z: number },
  ground: number,
  burstTick: number,
  avoid: Crater | null,
  rng: Rng,
): Reservoir | null {
  const level = ground + RESERVOIR_DEPTH;
  for (let t = 0; t < 800; t++) {
    const lx = 6 + rng.int(SIZE - 12);
    const lz = 6 + rng.int(SIZE - 12);
    const dv = Math.hypot(lx - centre.x, lz - centre.z);
    if (dv < RESERVOIR_NEAR || dv > RESERVOIR_FAR) continue;
    if (avoid) {
      const dc = Math.hypot(avoid.x - centre.x, avoid.z - centre.z);
      const cos = ((lx - centre.x) * (avoid.x - centre.x) + (lz - centre.z) * (avoid.z - centre.z)) / (dv * dc);
      if (cos > FLOOD_OFF_VENT) continue;
    }
    if (!reservoirFits(cols, reserved, lx, lz)) continue;
    const ux = (centre.x - lx) / dv;
    const uz = (centre.z - lz) / dv;
    const dam: Reservoir['dam'] = [];
    for (let dz = -RES_REACH; dz <= RES_REACH; dz++)
      for (let dx = -RES_REACH; dx <= RES_REACH; dx++) {
        const r2 = dx * dx + dz * dz;
        if (r2 > WALL_R2) continue;
        const i = cellIndex(lx + dx, lz + dz);
        reserved[i] = 1;
        if (r2 <= BASIN_R2) {
          cols[i] = { top: level - 2, land: true, water: level, rock: false, tree: 0 };
          continue;
        }
        cols[i] = { top: level + 1, land: true, water: -1, rock: false, tree: 0 };
        if (dx * ux + dz * uz >= 0.7 * Math.sqrt(r2))
          for (let y = level - 2; y <= level; y++) dam.push({ x: lx + dx, y, z: lz + dz }); // the whole wall, to the floor
      }
    carveChannel(cols, reserved, lx, lz, dv, ux, uz, level, ground);
    return {
      dam,
      basin: { x0: lx - BASIN_HALF, z0: lz - BASIN_HALF, x1: lx + BASIN_HALF, z1: lz + BASIN_HALF },
      burstTick,
    };
  }
  return null;
}

// Once the dam breaks the lake must be able to drain: a 3-wide channel falls from the dam's level to the village
// ground along the line toward the village (lowered and kept clear of the reserved village and gully columns).
function carveChannel(
  cols: Column[],
  reserved: Uint8Array,
  lx: number,
  lz: number,
  dv: number,
  ux: number,
  uz: number,
  level: number,
  ground: number,
): void {
  const from = RES_REACH + 1;
  const to = dv - 2;
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - lx;
      const dz = z - lz;
      const along = dx * ux + dz * uz;
      if (along < from || along > to || Math.abs(dx * uz - dz * ux) > 1.5) continue;
      const i = cellIndex(x, z);
      if (reserved[i]) continue;
      const f = (along - from) / (to - from);
      const top = Math.round(level - 2 + (ground - (level - 2)) * f);
      cols[i] = { top, land: true, water: -1, rock: false, tree: 0 };
      reserved[i] = 1;
    }
}

function treeSpec(plan: Plan, rng: Rng): TreeSpec {
  const base = MIN_TREES + rng.int(41);
  switch (plan.biome) {
    case 'jungle':
      return plan.leafy
        ? { target: 2 * base, min: MIN_TREES, leaf: 'box' }
        : { target: base, min: MIN_TREES, leaf: 'varied' };
    case 'glacier':
      return { target: 10 + rng.int(9), min: 0, leaf: null };
    case 'desert':
      return { target: rng.int(6), min: 0, leaf: null };
    case 'farmland':
      return { target: 0, min: 0, leaf: null };
  }
}

function placeTrees(cols: Column[], reserved: Uint8Array, rng: Rng, spec: TreeSpec): boolean {
  let placed = 0;
  for (let t = 0; t < TREE_TRIES && placed < spec.target; t++) {
    const x = 2 + rng.int(SIZE - 4);
    const z = 2 + rng.int(SIZE - 4);
    const i = cellIndex(x, z);
    const col = cols[i];
    if (reserved[i] || !col.land || col.rock || col.water >= 0 || col.tree > 0 || col.top <= SEA + 2) continue;
    col.tree = 3 + rng.int(4); // trunks 3-6 high
    if (spec.leaf) col.leaf = spec.leaf === 'box' ? 'box' : VARIED[rng.int(VARIED.length)];
    placed++;
  }
  return placed >= spec.min;
}

// Farmland windbreak: a row of trees on the column line west of the village, every other column.
function windbreak(cols: Column[], reserved: Uint8Array, box: Box): void {
  const x = box.x0 - 3;
  for (let z = box.z0; z < box.z1; z += 2) {
    if (!inMap(x, z)) continue;
    const i = cellIndex(x, z);
    const col = cols[i];
    if (reserved[i] || !col.land || col.rock || col.water >= 0 || col.tree > 0 || col.top <= SEA + 2) continue;
    col.tree = 3;
  }
}

// Rocky outcrops: small rock blobs (radius 2) on the land, standing 1-2 above the ground they sit on. Kept off reserved
// columns, so the village, gully, ponds and reservoir are never buried.
function outcrops(cols: Column[], reserved: Uint8Array, rng: Rng): void {
  for (let k = 0; k < OUTCROPS; k++) {
    const x = 8 + rng.int(SIZE - 16);
    const z = 8 + rng.int(SIZE - 16);
    const rise = 1 + rng.int(2);
    const cells: number[] = [];
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        if (dx * dx + dz * dz > 4 || !inMap(x + dx, z + dz)) continue;
        const i = cellIndex(x + dx, z + dz);
        if (reserved[i] || !cols[i].land || cols[i].water >= 0 || cols[i].tree > 0 || cols[i].top < SEA + 5) continue;
        cells.push(i);
      }
    for (const i of cells) cols[i] = { ...cols[i], top: cols[i].top + rise, rock: true };
  }
}

// Land columns beside the sea are solid rock. A sand beach slumps into the sea and lifts water onto its surface, where
// the films random-walk along the shore forever and keep the coast's sim blocks awake through every phase.
function rockyShore(cols: Column[]): void {
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const col = cols[cellIndex(x, z)];
      if (!col.land) continue;
      for (const [dx, dz] of NEIGH)
        if (!inMap(x + dx, z + dz) || !cols[cellIndex(x + dx, z + dz)].land) {
          col.rock = true;
          break;
        }
    }
}

// Wildfire in a treeless biome: single LEAF cells on WOOD stubs, in the band between vent and village.
function placeScrub(
  cols: Column[],
  reserved: Uint8Array,
  crater: Crater,
  centre: { x: number; z: number },
  rng: Rng,
): boolean {
  const dx = centre.x - crater.x;
  const dz = centre.z - crater.z;
  const len2 = dx * dx + dz * dz;
  const len = Math.sqrt(len2);
  let placed = 0;
  for (let t = 0; t < TREE_TRIES && placed < SCRUB_COUNT; t++) {
    const x = 2 + rng.int(SIZE - 4);
    const z = 2 + rng.int(SIZE - 4);
    const i = cellIndex(x, z);
    const col = cols[i];
    if (reserved[i] || !col.land || col.rock || col.water >= 0 || col.tree > 0 || col.top <= SEA + 2) continue;
    const px = x - crater.x;
    const pz = z - crater.z;
    const along = (px * dx + pz * dz) / len2;
    if (along < 0.1 || along > 0.9 || Math.abs(px * dz - pz * dx) / len > 20) continue;
    col.tree = 1;
    col.leaf = 'cap';
    placed++;
  }
  return placed >= SCRUB_COUNT;
}

// Gas: the fumarole opens in the village street, on the column nearest the village centre outside every hut.
function placeFumarole(huts: Hut[], centre: { x: number; z: number }): { x: number; z: number } {
  const cx = Math.round(centre.x);
  const cz = Math.round(centre.z);
  for (let r = 0; ; r++)
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx + dx;
        const z = cz + dz;
        if (!huts.some((h) => x >= h.x && x < h.x + h.w && z >= h.z && z < h.z + h.d)) return { x, z };
      }
}

// Wildfire: a carpet of dry grass (one LEAF on the ground) up to the house walls and GRASS_REACH beyond the village
// box, on the side facing the volcano (to GRASS_BACK past the centre line). Fire runs through it face to face, so
// embers or lava anywhere in it burn the houses unless a firebreak is cut; the far side and the safe point stay bare,
// so the way out does not burn. Trees within GRASS_REACH + 2 of the box are felled.
function dryGrass(
  cols: Column[],
  huts: Hut[],
  box: Box,
  crater: Crater,
  centre: { x: number; z: number },
  safe: { x: number; z: number },
): void {
  const len = Math.hypot(crater.x - centre.x, crater.z - centre.z);
  const ux = (crater.x - centre.x) / len;
  const uz = (crater.z - centre.z) / len;
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const col = cols[cellIndex(x, z)];
      const d = boxDistance(box, x, z);
      if (d <= GRASS_REACH + 2 && col.tree > 0) {
        // Grassland, not forest: a crown overhanging a firebreak is canopy the clear order cannot cut (terrain under a
        // crown is the ground), so trees near the village would carry the fire over any break.
        col.tree = 0;
        col.leaf = undefined;
      }
      if (!col.land || col.rock || col.water >= 0 || col.ash || col.ice !== undefined) continue;
      if (d > GRASS_REACH || (x - centre.x) * ux + (z - centre.z) * uz < -GRASS_BACK) continue;
      if (Math.abs(x - safe.x) + Math.abs(z - safe.z) <= GRASS_SAFE) continue;
      if (huts.some((h) => x >= h.x && x < h.x + h.w && z >= h.z && z < h.z + h.d)) continue;
      col.grass = true;
    }
}

// Biome and hazard surface dressing: glacier caps and patches, the lahar cap and the slope ash. Columns only.
function dress(cols: Column[], crater: Crater, centre: { x: number; z: number }, plan: Plan, aux: Rng): void {
  const span = crater.summit - MIN_GROUND;
  const mid = MIN_GROUND + span / 3;
  const high = MIN_GROUND + (2 * span) / 3;
  const glacier = plan.biome === 'glacier';
  const lahar = plan.hazards.includes('lahar');
  if (!glacier && !lahar) return;
  // Lahar water comes from the notch: ice on the rim and crater walls either side of the gully melts in the lava.
  const len = Math.hypot(centre.x - crater.x, centre.z - crater.z);
  const ux = (centre.x - crater.x) / len;
  const uz = (centre.z - crater.z) / len;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i];
    if (lahar && col.land && col.tree === 0 && col.water < 0 && col.top > MIN_GROUND) col.ash = true; // ash over the land
    if (lahar) {
      const x = i % SIZE;
      const z = (i - x) / SIZE;
      const dx = x - crater.x;
      const dz = z - crater.z;
      const along = dx * ux + dz * uz;
      const across = Math.abs(dx * uz - dz * ux);
      if (!glacier && col.rock && along >= crater.rimRadius - 1 && along <= crater.rimRadius + 4 && across <= 3) col.ice = 2;
      // A tongue of ice fills the gully floor down the cone; it slumps into mud at the level's laharTick.
      if (col.land && along > crater.rimRadius + 2 && along <= LAHAR_TONGUE * len && across <= 2) col.ice = LAHAR_ICE;
    }
    if (!col.rock) continue;
    if (glacier) {
      if (col.top >= high) {
        col.ice = 2;
        col.ash = true;
      } else if (col.top >= mid && aux.float() < 0.4) {
        col.ice = 1; // patches of ice on the middle band
      }
    }
    if (lahar) {
      if (!glacier && col.top >= crater.summit - 2) col.ice = 2;
      if (col.top >= mid) col.ash = true;
    }
  }
}

// Which side of a box faces the point (x, z) most: 0 the z0 side, 1 the x1 side, 2 the z1 side, 3 the x0 side (the
// solver's rectangle sides use the same order).
function facingSide(box: Box, x: number, z: number): number {
  const vx = x - (box.x0 + box.x1 - 1) / 2;
  const vz = z - (box.z0 + box.z1 - 1) / 2;
  const facing = [-vz, vx, vz, -vx];
  return facing.indexOf(Math.max(...facing));
}

// Second vent: a flank fissure that opens in the fields FISSURE_OUT columns outside the middle of one of the two
// village sides next to the side facing the crater (the first of the two, in an aux-picked order, that is dry land).
// Its lava spreads into the houses on that side, where a wall facing the crater does not stand. (It used to sit on the
// cone's far flank, and its lava never came near the village.)
function secondVent(cols: Column[], crater: Crater, box: Box, aux: Rng): Vent | null {
  const front = facingSide(box, crater.x, crater.z);
  const first = aux.int(2) === 0 ? 1 : 3;
  for (const turn of [first, 4 - first]) {
    const side = (front + turn) % 4;
    const cx = Math.round((box.x0 + box.x1 - 1) / 2);
    const cz = Math.round((box.z0 + box.z1 - 1) / 2);
    const x = side === 1 ? box.x1 - 1 + FISSURE_OUT : side === 3 ? box.x0 - FISSURE_OUT : cx;
    const z = side === 0 ? box.z0 - FISSURE_OUT : side === 2 ? box.z1 - 1 + FISSURE_OUT : cz;
    if (!inMap(x, z)) continue;
    const col = cols[cellIndex(x, z)];
    if (!col.land || col.water >= 0 || col.top <= SEA + 1) continue;
    return { x, y: col.top, z, rate: SECOND_VENT_RATE };
  }
  return null;
}

// Desert: buried oil pockets (3-6 cells, one solid cell above) between vent and village.
function oilPockets(
  cols: Column[],
  reserved: Uint8Array,
  crater: Crater,
  centre: { x: number; z: number },
  aux: Rng,
): { x: number; y: number; z: number }[] | null {
  const out: { x: number; y: number; z: number }[] = [];
  const count = 2 + aux.int(2);
  for (let k = 0; k < count; k++) {
    // Between the cone foot and the village (was 0.3-0.7 of the way, which is on the cone at the bigger scale).
    const t = 0.5 + (0.3 * k) / Math.max(1, count - 1);
    let placed = false;
    // Retries until the pocket lands on usable ground (sea, village, gully and cone columns are skipped).
    for (let tries = 0; tries < 40 && !placed; tries++) {
      const x0 = Math.round(crater.x + (centre.x - crater.x) * t) + aux.int(13) - 6;
      const z0 = Math.round(crater.z + (centre.z - crater.z) * t) + aux.int(13) - 6;
      const size = 3 + aux.int(4);
      const cells = OIL_CELLS.slice(0, size).map(([dx, dz]) => ({ x: x0 + dx, z: z0 + dz }));
      const ok = cells.every(({ x, z }) => {
        if (!inMap(x, z)) return false;
        const i = cellIndex(x, z);
        const col = cols[i];
        return !reserved[i] && col.land && !col.rock && col.tree === 0 && col.top >= SEA + 3;
      });
      if (!ok) continue;
      for (const { x, z } of cells) out.push({ x, y: cols[cellIndex(x, z)].top - 2, z });
      placed = true;
    }
    if (!placed) return null;
  }
  return out;
}

// Desert surface: SAND everywhere except the oasis around the village.
function surfaceMats(biome: Biome, box: Box): Uint8Array {
  const surface = new Uint8Array(SIZE * SIZE).fill(Mat.SOIL);
  if (biome !== 'desert') return surface;
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++)
      if (boxDistance(box, x, z) > OASIS) surface[cellIndex(x, z)] = Mat.SAND;
  return surface;
}

function groundMat(col: Column, y: number, surface: number): number {
  if (col.ice !== undefined && y >= col.top - col.ice && y >= BEDROCK) return Mat.ICE;
  if (y < BEDROCK || col.rock || col.top - 1 - y >= SOIL_DEPTH) return Mat.ROCK;
  return col.land && col.top <= SEA + 2 ? Mat.SAND : surface;
}

// Sets a cell only when it is empty, so crowns never overwrite trunks or huts.
function setAir(w: World, x: number, y: number, z: number, mat: number): void {
  if (w.inBounds(x, y, z) && w.get(x, y, z) === Mat.AIR) w.set(x, y, z, mat);
}

function buildWorld(seed: number, cols: Column[], huts: Hut[], ground: number, surface: Uint8Array): World {
  const world = new World(SIZE, HEIGHT, SIZE, seed);
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const i = cellIndex(x, z);
      const col = cols[i];
      for (let y = 0; y < col.top; y++) world.set(x, y, z, groundMat(col, y, surface[i]));
      for (let y = col.top; y <= col.water; y++) world.set(x, y, z, Mat.WATER);
      for (let y = col.top; y < col.top + col.tree; y++) world.set(x, y, z, Mat.WOOD);
      if (col.ash) world.set(x, col.top, z, Mat.ASH);
      if (col.grass) world.set(x, col.top, z, Mat.LEAF);
    }
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const col = cols[cellIndex(x, z)];
      if (col.leaf === 'cap') setAir(world, x, col.top + col.tree, z, Mat.LEAF);
      if (col.leaf === undefined || col.leaf === 'cap') continue;
      const trunkTop = col.top + col.tree - 1;
      for (const [dx, dy, dz] of CROWNS[col.leaf]) setAir(world, x + dx, trunkTop + dy, z + dz, Mat.LEAF);
    }
  for (const h of huts)
    for (let z = h.z; z < h.z + h.d; z++)
      for (let x = h.x; x < h.x + h.w; x++)
        for (let y = ground; y < ground + h.h; y++) world.set(x, y, z, Mat.WOOD);
  return world;
}

// Nearest low soil column (3-4 above the waterline, so waves and sand slides never flood it) at least SAFE_MIN from
// the village centre, preferring the side away from the volcano.
function pickSafe(cols: Column[], crater: Crater, centre: { x: number; z: number }): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestKey = Infinity;
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const col = cols[cellIndex(x, z)];
      if (!col.land || col.rock || col.water >= 0 || col.tree > 0 || col.top < SEA + 3 || col.top > SEA + 4) continue;
      const ox = x - centre.x;
      const oz = z - centre.z;
      const d = Math.hypot(ox, oz);
      if (d < SAFE_MIN) continue;
      const farSide = ox * (centre.x - crater.x) + oz * (centre.z - crater.z) > 0;
      const key = (farSide ? 0 : 1000) + d;
      if (key >= bestKey) continue;
      bestKey = key;
      best = { x, z };
    }
  return best;
}

// Every walkable ring column around every hut must reach the safe point.
function reachesSafe(world: World, huts: Hut[], safe: { x: number; z: number }): boolean {
  const terrain = new Terrain(world);
  for (const h of huts) {
    let ring = 0;
    for (let z = h.z - 1; z <= h.z + h.d; z++)
      for (let x = h.x - 1; x <= h.x + h.w; x++) {
        const inside = x >= h.x && x < h.x + h.w && z >= h.z && z < h.z + h.d;
        if (inside || !terrain.walkable(x, z)) continue;
        ring++;
        if (!findPath(terrain, x, z, safe.x, safe.z)) return false;
      }
    if (ring === 0) return false;
  }
  return true;
}

// Whether a level of this seed and plan gets a spillway: lava only, at most pressure modifiers (night, rain).
function spillway(seed: number, plan: Plan): boolean {
  const pressure = plan.modifiers.every((m) => m === 'night' || m === 'rain');
  return seed % SPILL_EVERY === 0 && plan.hazards.length === 1 && plan.hazards[0] === 'lava' && pressure;
}

function planFor(options: LevelOptions): Plan {
  return {
    biome: options.biome ?? 'jungle',
    leafy: options.biome === 'jungle',
    hazards: [...(options.hazards ?? ['lava'])],
    modifiers: [...(options.modifiers ?? [])],
  };
}

function buildLevel(seed: number, sub: number, plan: Plan): Level | null {
  const rng = new Rng(sub);
  // Variation draws come from their own stream, so default levels consume exactly the rng they always did.
  const aux = new Rng(sub * 97 + 11);
  const farm = plan.biome === 'farmland';
  const cols = makeIsland(rng, farm ? FARM_HEIGHT : 1);
  const crater = addCrater(cols, rng);
  const site = findSite(cols, crater, farm);
  if (!site) return null;
  const huts = placeVillage(cols, site, crater, rng, farm);
  if (!huts) return null;
  const box = villageBox(huts);
  const centre = centreOf(huts);

  const reserved = new Uint8Array(SIZE * SIZE);
  if (!flattenVillage(cols, box, site.ground, reserved)) return null;
  const gully = carveGully(cols, crater, centre, site.ground, box, reserved);
  const spill = spillway(seed, plan) && carveSpillway(cols, crater, gully, box, reserved);

  for (let k = 0; k < POND_COUNT; k++) placeLake(cols, crater, reserved, rng);
  outcrops(cols, reserved, rng);

  const flood = plan.hazards.includes('flood');
  let reservoir: Reservoir | undefined;
  if (flood || farm) {
    const basin = placeReservoir(cols, reserved, centre, site.ground, flood ? 60 + aux.int(241) : -1, flood ? crater : null, aux);
    if (!basin) return null;
    reservoir = basin;
  }
  if (!placeTrees(cols, reserved, rng, treeSpec(plan, rng))) return null;
  if (farm) windbreak(cols, reserved, box);
  dress(cols, crater, centre, plan, aux);
  const treeless = plan.biome !== 'jungle';
  if (plan.hazards.includes('wildfire') && treeless && !placeScrub(cols, reserved, crater, centre, aux)) return null;

  rockyShore(cols);
  const safe = pickSafe(cols, crater, centre);
  if (!safe) return null;
  if (plan.hazards.includes('wildfire')) dryGrass(cols, huts, box, crater, centre, safe);
  const fumarole = plan.hazards.includes('gas') ? placeFumarole(huts, centre) : undefined;
  const surface = surfaceMats(plan.biome, box);
  const pockets = plan.biome === 'desert' ? oilPockets(cols, reserved, crater, centre, aux) : [];
  if (!pockets) return null;
  const world = buildWorld(seed, cols, huts, site.ground, surface);
  // Each pocket is held in a SOIL ring (the cells around it, one below the cap) with a SOIL cap, so the ring rests on
  // the sand below and sand cannot sink into the oil.
  for (const p of pockets)
    for (const [dx, dz] of [[0, 0], ...NEIGH] as const) {
      world.set(p.x + dx, p.y, p.z + dz, Mat.SOIL);
      world.set(p.x + dx, p.y + 1, p.z + dz, Mat.SOIL);
    }
  for (const p of pockets) world.set(p.x, p.y, p.z, Mat.OIL);

  const vents: Vent[] = [
    { x: crater.x, y: crater.floor, z: crater.z, rate: spill ? SPILL_RATE : plan.hazards.includes('lava') ? VENT_RATE : VENT_RATE / 2 },
  ];
  if (plan.modifiers.includes('secondVent')) {
    const v2 = secondVent(cols, crater, box, aux);
    if (!v2) return null;
    vents.push(v2);
  }
  if (!reachesSafe(world, huts, safe)) return null;
  return {
    seed,
    world,
    vents,
    buildings: huts.map(({ x, z, w, d, value, residents }) => ({ x, z, w, d, value, residents })),
    safe,
    prepTicks: PREP_TICKS,
    eruptionTicks: ERUPTION_TICKS,
    budget: 0,
    biome: plan.biome,
    hazards: plan.hazards,
    modifiers: plan.modifiers,
    reservoir,
    quakeTick: plan.modifiers.includes('quake') ? QUAKE_FIRST + aux.int(QUAKE_SPREAD) : undefined,
    fumarole,
  };
}

// Deterministic in seed and options. Attempts that miss a structural constraint are retried with a derived sub-seed.
export function generateLevel(seed: number, options: LevelOptions = {}): Level {
  const plan = planFor(options);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const sub = attempt === 0 ? seed : seed * 31 + attempt;
    const level = buildLevel(seed, sub, plan);
    if (level) {
      attemptsOf.set(level, attempt + 1);
      return level;
    }
  }
  throw new Error(`no valid level for seed ${seed} in ${MAX_ATTEMPTS} attempts`);
}

// The same island with the same village and crater but none of the level's hazards or modifiers: the level's biome,
// lava only, built from the attempt sub-seed the level came from. Null when that build misses a structural constraint
// or ends up with a different village or main vent (validation then rejects the level).
export function plainTwin(level: Level): Level | null {
  const attempts = attemptsOf.get(level);
  if (attempts === undefined) throw new Error('level was not made by generateLevel');
  const sub = attempts === 1 ? level.seed : level.seed * 31 + attempts - 1;
  const twin = buildLevel(level.seed, sub, planFor({ biome: level.biome }));
  if (!twin) return null;
  const same =
    JSON.stringify(twin.buildings) === JSON.stringify(level.buildings) &&
    JSON.stringify(twin.vents[0]) === JSON.stringify(level.vents[0]) &&
    twin.safe.x === level.safe.x &&
    twin.safe.z === level.safe.z;
  return same ? twin : null;
}

export function describeLevel(level: Level): LevelInfo {
  const attempts = attemptsOf.get(level);
  if (attempts === undefined) throw new Error('level was not made by generateLevel');
  const { world, vents, buildings } = level;
  let landColumns = 0;
  for (let z = 0; z < world.d; z++)
    for (let x = 0; x < world.w; x++) if (world.get(x, SEA, z) !== Mat.WATER) landColumns++;
  const c = centreOf(buildings);
  const v = vents[0];
  return { ventToVillage: Math.hypot(v.x - c.x, v.z - c.z), landColumns, attempts };
}
