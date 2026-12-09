import { Mat } from '../sim/materials';
import { Rng } from '../sim/rng';
import { World } from '../sim/world';
import type { BuildingDef, Level } from './level';
import { findPath } from './path';
import { Terrain } from './terrain';

export const SEA = 6;

const SIZE = 64; // x and z extent
const HEIGHT = 40;
const BEDROCK = 3; // ROCK below this y; sea WATER sits above it
const SOIL_DEPTH = 3;
const MIN_GROUND = SEA + 3;
const MAX_GROUND = 16;
const CONE_RADIUS = 12;
const ISLAND_C = 32;
const ISLAND_R = 26;
const SITE_HALF = 6;
const SITE_MIN = 22; // village site distance from the crater
const SITE_MAX = 27;
const HUT_CLEARANCE = CONE_RADIUS + 5; // every hut corner this far from the crater: room for earthworks
const MIN_TREES = 20;
const TREE_TRIES = 3000;
const MAX_ATTEMPTS = 60;
const PREP_TICKS = 2400;
const ERUPTION_TICKS = 900;
const VENT_RATE = 0.4;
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
}

interface Crater {
  x: number;
  z: number;
  floor: number; // solid top of the crater floor; the vent cell is at this y
  rimRadius: number;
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
function makeIsland(rng: Rng): Column[] {
  const broad = new ValueNoise(rng, 16);
  const mid = new ValueNoise(rng, 8);
  const fine = new ValueNoise(rng, 4);
  const coast = new ValueNoise(rng, 12);
  const raw = new Float64Array(SIZE * SIZE).fill(-1);
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const reach = ISLAND_R * (0.82 + 0.2 * coast.at(x, z));
      const e = 1 - Math.hypot(x - ISLAND_C, z - ISLAND_C) / reach;
      if (e <= 0) continue;
      const shape = (broad.at(x, z) + 0.5 * mid.at(x, z) + 0.25 * fine.at(x, z)) / 1.75;
      raw[cellIndex(x, z)] = SEA + 1 + 9 * Math.min(0.999, 0.6 * e + 0.4 * shape);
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
  const off = 7 + rng.int(4);
  const angle = rng.float() * 2 * Math.PI;
  const cx = ISLAND_C + Math.round(off * Math.cos(angle));
  const cz = ISLAND_C + Math.round(off * Math.sin(angle));
  const summit = 28 + rng.int(5);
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
  return { x: cx, z: cz, floor, rimRadius };
}

// Flattest land window SITE_MIN-SITE_MAX columns from the crater; ground is its median height, clamped.
function findSite(cols: Column[], crater: Crater): { x: number; z: number; ground: number } | null {
  let best: { x: number; z: number; ground: number } | null = null;
  let bestRange = Infinity;
  for (let z = 8; z < SIZE - 8; z++)
    for (let x = 8; x < SIZE - 8; x++) {
      const dv = Math.hypot(x - crater.x, z - crater.z);
      if (dv < SITE_MIN || dv > SITE_MAX) continue;
      const tops: number[] = [];
      for (let dz = -SITE_HALF; dz <= SITE_HALF; dz++)
        for (let dx = -SITE_HALF; dx <= SITE_HALF; dx++) {
          const col = cols[cellIndex(x + dx, z + dz)];
          if (col.land && !col.rock) tops.push(col.top);
        }
      if (tops.length < (2 * SITE_HALF + 1) ** 2) continue;
      const range = Math.max(...tops) - Math.min(...tops);
      if (range >= bestRange) continue;
      bestRange = range;
      tops.sort((a, b) => a - b);
      const median = tops[tops.length >> 1];
      best = { x, z, ground: Math.min(MAX_GROUND, Math.max(MIN_GROUND, median)) };
    }
  return best;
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

function placeHuts(cols: Column[], site: { x: number; z: number }, crater: Crater, rng: Rng): Hut[] | null {
  const count = 4 + rng.int(4);
  const huts: Hut[] = [];
  for (let i = 0; i < count; i++) {
    const size = i === 0 ? 4 : 3;
    let placed: Hut | null = null;
    for (let t = 0; t < 300 && !placed; t++) {
      const cand: Hut = {
        x: site.x - 6 + rng.int(12),
        z: site.z - 6 + rng.int(12),
        w: size,
        d: size,
        h: 2 + rng.int(2),
        value: i === 0 ? 250 : 100,
        residents: 2 + rng.int(3),
      };
      if (fits(cols, cand, huts) && clear(cand, crater)) placed = cand;
    }
    if (!placed) return null;
    huts.push(placed);
  }
  return huts;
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
): void {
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

function placeTrees(cols: Column[], reserved: Uint8Array, rng: Rng): boolean {
  const target = MIN_TREES + rng.int(21);
  let placed = 0;
  for (let t = 0; t < TREE_TRIES && placed < target; t++) {
    const x = 2 + rng.int(SIZE - 4);
    const z = 2 + rng.int(SIZE - 4);
    const i = cellIndex(x, z);
    const col = cols[i];
    if (reserved[i] || !col.land || col.rock || col.water >= 0 || col.tree > 0 || col.top <= SEA + 2) continue;
    col.tree = 3 + rng.int(2);
    placed++;
  }
  return placed >= MIN_TREES;
}

function groundMat(col: Column, y: number): number {
  if (y < BEDROCK || col.rock || col.top - 1 - y >= SOIL_DEPTH) return Mat.ROCK;
  return col.land && col.top <= SEA + 2 ? Mat.SAND : Mat.SOIL;
}

function buildWorld(seed: number, cols: Column[], huts: Hut[], ground: number): World {
  const world = new World(SIZE, HEIGHT, SIZE, seed);
  for (let z = 0; z < SIZE; z++)
    for (let x = 0; x < SIZE; x++) {
      const col = cols[cellIndex(x, z)];
      for (let y = 0; y < col.top; y++) world.set(x, y, z, groundMat(col, y));
      for (let y = col.top; y <= col.water; y++) world.set(x, y, z, Mat.WATER);
      for (let y = col.top; y < col.top + col.tree; y++) world.set(x, y, z, Mat.WOOD);
    }
  for (const h of huts)
    for (let z = h.z; z < h.z + h.d; z++)
      for (let x = h.x; x < h.x + h.w; x++)
        for (let y = ground; y < ground + h.h; y++) world.set(x, y, z, Mat.WOOD);
  return world;
}

// Nearest low soil column (2-3 above the waterline, so waves and sand slides never flood it) at least 8 from the
// village centre, preferring the side away from the volcano.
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
      if (d < 8) continue;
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

function buildLevel(seed: number, rng: Rng): Level | null {
  const cols = makeIsland(rng);
  const crater = addCrater(cols, rng);
  const site = findSite(cols, crater);
  if (!site) return null;
  const huts = placeHuts(cols, site, crater, rng);
  if (!huts) return null;
  const box = villageBox(huts);
  const centre = centreOf(huts);

  const reserved = new Uint8Array(SIZE * SIZE);
  if (!flattenVillage(cols, box, site.ground, reserved)) return null;
  carveGully(cols, crater, centre, site.ground, box, reserved);
  if (rng.float() < 0.5) placeLake(cols, crater, reserved, rng);
  if (!placeTrees(cols, reserved, rng)) return null;
  const world = buildWorld(seed, cols, huts, site.ground);
  const safe = pickSafe(cols, crater, centre);
  if (!safe || !reachesSafe(world, huts, safe)) return null;
  return {
    seed,
    world,
    vents: [{ x: crater.x, y: crater.floor, z: crater.z, rate: VENT_RATE }],
    buildings: huts.map(({ x, z, w, d, value, residents }) => ({ x, z, w, d, value, residents })),
    safe,
    prepTicks: PREP_TICKS,
    eruptionTicks: ERUPTION_TICKS,
    budget: 0,
  };
}

// Deterministic in seed. Attempts that miss a structural constraint are retried with a derived sub-seed.
export function generateLevel(seed: number): Level {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const sub = attempt === 0 ? seed : seed * 31 + attempt;
    const level = buildLevel(seed, new Rng(sub));
    if (level) {
      attemptsOf.set(level, attempt + 1);
      return level;
    }
  }
  throw new Error(`no valid level for seed ${seed} in ${MAX_ATTEMPTS} attempts`);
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
