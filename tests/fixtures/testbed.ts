import { Mat } from '../../src/sim/materials';
import { World } from '../../src/sim/world';

type Point = readonly [number, number];

const SEA = 6; // water fills y up to and including SEA
const ISLAND: Point = [32, 32];
const ISLAND_R = 26;
const VOLCANO: Point = [22, 24];
const CRATER_FLOOR = 26;
const RIM = 28;
const VILLAGE: Point = [34, 36];
const VILLAGE_Y = 12;
const HUT_OFFSETS: readonly Point[] = [[-6, -4], [-2, -6], [3, -5], [-5, 1], [1, 2], [5, 3]];
const LAKE: Point = [14, 30];
const LAKE_FLOOR = 8;
const LAKE_SURFACE = 12;
const SPILL_ANGLE = Math.atan2(VILLAGE[1] - VOLCANO[1], VILLAGE[0] - VOLCANO[0]);
const FEED: readonly Point[] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

export const VENT: readonly [number, number, number] = [VOLCANO[0], CRATER_FLOOR, VOLCANO[1]];

type Kind = 'sea' | 'beach' | 'soil' | 'rock';
interface Column {
  top: number; // solid cells are y < top
  kind: Kind;
  water: number; // highest water y in this column, -1 for none
}

const dist = (p: Point, x: number, z: number): number => Math.hypot(x - p[0], z - p[1]);

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

function column(x: number, z: number): Column {
  const island = dist(ISLAND, x, z) / ISLAND_R;
  if (island >= 1) return { top: SEA - 2, kind: 'sea', water: SEA };
  const wave = 1.5 * Math.sin(x * 0.45 + z * 0.3) + 1.2 * Math.cos(z * 0.5 - x * 0.2);
  let top = Math.max(SEA + 1, Math.round(SEA + 1 + 7 * (1 - island) + wave));
  let kind: Kind = top <= SEA + 2 ? 'beach' : 'soil';
  let water = -1;

  if (dist(VILLAGE, x, z) < 9) {
    top = VILLAGE_Y;
    kind = 'rock'; // stone courtyard, so the WOOD huts stand out from the soil
  }

  const dv = dist(VOLCANO, x, z);
  if (dv < 14) {
    kind = 'rock';
    if (dv < 4) top = CRATER_FLOOR;
    else if (dv < 5.5) top = RIM;
    else top = Math.max(top, Math.round(RIM - ((dv - 5.5) * (RIM - VILLAGE_Y)) / 8.5));
    // Spillway: lower the rim on the village side so the crater overflows downhill toward it.
    if (dv >= 4 && angleDiff(Math.atan2(z - VOLCANO[1], x - VOLCANO[0]), SPILL_ANGLE) < 0.5)
      top = Math.min(top, Math.round(CRATER_FLOOR - (dv - 4) * 0.8));
  }

  if (dist(LAKE, x, z) < 4) {
    top = Math.min(top, LAKE_FLOOR);
    kind = 'soil';
    water = LAKE_SURFACE;
  }
  return { top, kind, water };
}

function materialAt(c: Column, y: number): number {
  if (y < 2 || c.kind === 'rock') return Mat.ROCK;
  const depth = c.top - 1 - y;
  if (c.kind === 'sea' || c.kind === 'beach') return depth < 2 ? Mat.SAND : Mat.ROCK;
  return depth < 3 ? Mat.SOIL : Mat.ROCK;
}

// Hand-built island: sea, beach, soil and rock, a volcano with a lava crater and spillway, a lake, trees and a village.
export function makeTestbed(seed: number): World {
  const w = new World(64, 40, 64, seed);

  for (let z = 0; z < w.d; z++)
    for (let x = 0; x < w.w; x++) {
      const c = column(x, z);
      for (let y = 0; y < c.top; y++) w.set(x, y, z, materialAt(c, y));
      for (let y = c.top; y <= c.water; y++) w.set(x, y, z, Mat.WATER);
    }

  for (let dz = -2; dz <= 2; dz++)
    for (let dx = -2; dx <= 2; dx++)
      if (dx * dx + dz * dz <= 4) w.set(VENT[0] + dx, VENT[1], VENT[2] + dz, Mat.LAVA);

  for (const [ox, oz] of HUT_OFFSETS) {
    const hx = VILLAGE[0] + ox;
    const hz = VILLAGE[1] + oz;
    for (let y = VILLAGE_Y; y < VILLAGE_Y + 3; y++)
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++)
          if (Math.abs(dx) === 1 || Math.abs(dz) === 1) w.set(hx + dx, y, hz + dz, Mat.WOOD);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) w.set(hx + dx, VILLAGE_Y + 3, hz + dz, Mat.WOOD);
  }

  let trees = 0;
  for (let attempt = 0; attempt < 400 && trees < 25; attempt++) {
    const x = 2 + w.rng.int(w.w - 4);
    const z = 2 + w.rng.int(w.d - 4);
    const c = column(x, z);
    if (c.kind !== 'soil' || c.water >= 0 || c.top < SEA + 3) continue;
    if (dist(VILLAGE, x, z) < 12 || dist(VOLCANO, x, z) < 16 || dist(LAKE, x, z) < 5) continue;
    const trunk = 3 + w.rng.int(2);
    for (let k = 0; k < trunk; k++) w.set(x, c.top + k, z, Mat.WOOD);
    for (let y = c.top + trunk - 2; y <= c.top + trunk - 1; y++)
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) w.set(x + dx, y, z + dz, Mat.WOOD);
    trees++;
  }
  return w;
}

// Called every tick: keeps the crater feeding lava.
export function erupt(w: World): void {
  const [x, y, z] = VENT;
  for (const [dx, dz] of FEED) if (w.get(x + dx, y, z + dz) === Mat.AIR) w.set(x + dx, y, z + dz, Mat.LAVA);
}
