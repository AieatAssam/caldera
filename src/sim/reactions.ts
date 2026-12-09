import { Mat as MatImport } from './materials';
import { BLOCK_SHIFT as BS, type World } from './world';

const Mat = { ...MatImport }; // module-local copy: imported bindings can compile to property loads (e.g. under vitest)
const BLOCK_SHIFT = BS;

const LAVA_COOL_CHANCE = 1 / 600;
// Lava meta = age: 0 when it leaves the vent, +1 every LAVA_AGE_EVERY ticks while it has an air face (heat lost to the
// air; buried lava keeps its heat), up to LAVA_CRUST. Below LAVA_CRUST it is runny (sim.ts fall), at it a stiff crust.
export const LAVA_CRUST = 100;
const LAVA_AGE_MASK = 3; // LAVA_AGE_EVERY - 1, a power of two minus one
const WOOD_IGNITE_CHANCE = 1 / 10;
const OIL_IGNITE_CHANCE = 1 / 3;
export const WOOD_BURN_TICKS = 90;
export const OIL_BURN_TICKS = 40;
export const GAS_FLASH_TICKS = 6;
export const FLAME_TICKS = 8;
const FLAME_SPREAD_CHANCE = 1 / 2;
const STEAM_CONDENSE_CHANCE = 1 / 400;
const LEAF_IGNITE_CHANCE = 1 / 4;
export const LEAF_BURN_TICKS = 12;
const LEAF_ASH_CHANCE = 1 / 6;
const ICE_MELT_HOT_CHANCE = 1 / 8;
const ICE_MELT_WATER_CHANCE = 1 / 4000;
const MUD_FORM_CHANCE = 1 / 3;
const MUD_BAKE_CHANCE = 1 / 20;
const MUD_DRY_CHANCE = 1 / 1500;
const SOAK_CHANCE = 1 / 40;
const FUMES_DISSIPATE_CHANCE = 1 / 900;

// Rules read the start-of-pass grid and queue changes as (index, mat, meta) triples; the queue is applied at the end.
// claimed[i] = 1 means cell i already has a change this pass, so no cell changes twice (cleared again on apply).
const pending: number[] = [];
let claimed = new Uint8Array(0);
let zRows = new Uint8Array(0); // [bz + by * bd], see react

let cells: Uint8Array;
let meta: Uint8Array;
let SX = 0;
let SY = 0;
let H = 0;
let D = 0;
let next: Uint8Array;
let curBlock = 0;

function emit(i: number, mat: number, m: number): void {
  claimed[i] = 1;
  pending.push(i, mat, m);
}

// k-th face neighbour of i at (x,y,z) in the order +x,-x,+y,-y,+z,-z, or -1 if out of bounds
// (out of bounds is ROCK, which no rule matches).
function face(k: number, i: number, x: number, y: number, z: number): number {
  switch (k) {
    case 0:
      return x + 1 < SX ? i + 1 : -1;
    case 1:
      return x > 0 ? i - 1 : -1;
    case 2:
      return y + 1 < H ? i + SY : -1;
    case 3:
      return y > 0 ? i - SY : -1;
    case 4:
      return z + 1 < D ? i + SX : -1;
    default:
      return z > 0 ? i - SX : -1;
  }
}

function hasFace(mat: number, i: number, x: number, y: number, z: number): boolean {
  for (let k = 0; k < 6; k++) {
    const j = face(k, i, x, y, z);
    if (j >= 0 && cells[j] === mat) return true;
  }
  return false;
}

function hasHotFace(i: number, x: number, y: number, z: number): boolean {
  for (let k = 0; k < 6; k++) {
    const j = face(k, i, x, y, z);
    if (j < 0) continue;
    const m = cells[j];
    if (m === Mat.LAVA || m === Mat.FIRE || m === Mat.PDC || (BURNABLE[m] === 1 && meta[j] > 0)) return true;
  }
  return false;
}

// Is one of the horizontal neighbours a or b (pass the same id twice for one material)?
function hasSideFace(a: number, b: number, i: number, x: number, y: number, z: number): boolean {
  for (let k = 0; k < 6; k++) {
    if (k === 2 || k === 3) continue;
    const j = face(k, i, x, y, z);
    if (j >= 0 && (cells[j] === a || cells[j] === b)) return true;
  }
  return false;
}

function lava(w: World, x: number, y: number, z: number, i: number): void {
  // Quench: one adjacent water becomes steam and this lava becomes obsidian.
  for (let k = 0; k < 6; k++) {
    const j = face(k, i, x, y, z);
    if (j < 0 || cells[j] !== Mat.WATER || claimed[j]) continue;
    emit(j, Mat.STEAM, 0);
    emit(i, Mat.OBSIDIAN, 0);
    w.onSim?.('quench', i);
    return;
  }
  if (!hasFace(Mat.AIR, i, x, y, z)) return;
  if (meta[i] < LAVA_CRUST) {
    next[curBlock] = 1;
    // Meta only, no wake: only this cell's own moves read it (sim.ts fall), and its block stays awake while it ages.
    if (((w.tick + i) & LAVA_AGE_MASK) === 0) meta[i]++;
    return; // hot lava does not set
  }
  if (y + 1 >= H || cells[i + SY] !== Mat.LAVA) {
    next[curBlock] = 1;
    if (w.rng.float() < LAVA_COOL_CHANCE) emit(i, Mat.ROCK, 0);
  }
}

// Wood, oil and leaves: meta = ticks left once burning. Leaves burn out to air, or to ash one time in six.
function fuel(w: World, x: number, y: number, z: number, i: number, m: number, mt: number): void {
  if (mt === 0) {
    if (!hasHotFace(i, x, y, z)) return;
    next[curBlock] = 1;
    const chance = m === Mat.WOOD ? WOOD_IGNITE_CHANCE : m === Mat.OIL ? OIL_IGNITE_CHANCE : LEAF_IGNITE_CHANCE;
    if (w.rng.float() < chance) {
      emit(i, m, m === Mat.WOOD ? WOOD_BURN_TICKS : m === Mat.OIL ? OIL_BURN_TICKS : LEAF_BURN_TICKS);
      w.onSim?.('ignite', i);
    }
    return;
  }
  if (m === Mat.WOOD && hasFace(Mat.WATER, i, x, y, z)) {
    emit(i, m, 0);
    return;
  }
  const up = i + SY;
  if (y + 1 < H && cells[up] === Mat.AIR && w.rng.float() < FLAME_SPREAD_CHANCE) emit(up, Mat.FIRE, FLAME_TICKS);
  if (mt === 1) {
    const ash = m === Mat.WOOD || (m === Mat.LEAF && w.rng.float() < LEAF_ASH_CHANCE);
    emit(i, ash ? Mat.ASH : Mat.AIR, 0);
  } else emit(i, m, mt - 1);
}

function fire(x: number, y: number, z: number, i: number, mt: number): void {
  if (hasFace(Mat.WATER, i, x, y, z)) emit(i, Mat.AIR, 0);
  else if (mt <= 1) emit(i, Mat.AIR, 0);
  else emit(i, Mat.FIRE, mt - 1);
}

// Materials whose meta counts down while burning (they also heat their neighbours).
const BURNABLE = new Uint8Array(256);
for (const m of [Mat.WOOD, Mat.OIL, Mat.LEAF]) BURNABLE[m] = 1;

const REACTIVE = new Uint8Array(256);
for (const m of [
  Mat.LAVA,
  Mat.WOOD,
  Mat.OIL,
  Mat.LEAF,
  Mat.FIRE,
  Mat.GAS,
  Mat.STEAM,
  Mat.WATER,
  Mat.ICE,
  Mat.MUD,
  Mat.FUMES,
  Mat.PDC,
  Mat.SURGE,
]) REACTIVE[m] = 1;

// PDC deposit and surge cloud: timed (meta = ticks left; the deposit cools to ASH, the cloud clears to AIR). Both
// flash one adjacent WATER cell to STEAM per tick (shallow water is boiled off, not a barrier).
function pyro(i: number, x: number, y: number, z: number, m: number, mt: number): void {
  next[curBlock] = 1;
  for (let k = 0; k < 6; k++) {
    const j = face(k, i, x, y, z);
    if (j < 0 || cells[j] !== Mat.WATER || claimed[j]) continue;
    emit(j, Mat.STEAM, 0);
    break;
  }
  if (mt <= 1) emit(i, m === Mat.PDC ? Mat.ASH : Mat.AIR, 0);
  else emit(i, m, mt - 1);
}

// Water: one adjacent ash may become mud (the water is used up); a thin film on soil or sand soaks away.
function water(w: World, x: number, y: number, z: number, i: number): void {
  for (let k = 0; k < 6; k++) {
    const j = face(k, i, x, y, z);
    if (j < 0 || cells[j] !== Mat.ASH || claimed[j]) continue;
    next[curBlock] = 1;
    if (w.rng.float() < MUD_FORM_CHANCE) {
      emit(j, Mat.MUD, 0);
      emit(i, Mat.AIR, 0);
    }
    return;
  }
  soak(w, x, y, z, i, Mat.WATER);
}

// A thin film of liquid m (no same liquid beside it) on soil or sand, open above, soaks into the ground.
function soak(w: World, x: number, y: number, z: number, i: number, m: number): void {
  if (y === 0 || y + 1 >= H) return;
  const below = cells[i - SY];
  if ((below !== Mat.SOIL && below !== Mat.SAND) || cells[i + SY] !== Mat.AIR) return;
  if (hasSideFace(m, m, i, x, y, z)) return;
  next[curBlock] = 1;
  if (w.rng.float() < SOAK_CHANCE) emit(i, Mat.AIR, 0);
}

// Ice: melts fast beside heat, slowly beside water (glacier meets lake keeps its blocks awake).
function ice(w: World, x: number, y: number, z: number, i: number): void {
  if (hasHotFace(i, x, y, z)) {
    next[curBlock] = 1;
    if (w.rng.float() < ICE_MELT_HOT_CHANCE) emit(i, Mat.WATER, 0);
  } else if (hasFace(Mat.WATER, i, x, y, z)) {
    next[curBlock] = 1;
    if (w.rng.float() < ICE_MELT_WATER_CHANCE) emit(i, Mat.WATER, 0);
  }
}

// Mud: baked to soil beside lava; dries to soil when open to air with no wet neighbour beside it.
function mud(w: World, x: number, y: number, z: number, i: number): void {
  if (hasFace(Mat.LAVA, i, x, y, z)) {
    next[curBlock] = 1;
    if (w.rng.float() < MUD_BAKE_CHANCE) emit(i, Mat.SOIL, 0);
    return;
  }
  if (y + 1 < H && cells[i + SY] === Mat.AIR && !hasSideFace(Mat.WATER, Mat.MUD, i, x, y, z)) {
    next[curBlock] = 1;
    if (w.rng.float() < MUD_DRY_CHANCE) emit(i, Mat.SOIL, 0);
  }
}

// One reaction pass over the awake blocks (scan order y, z, x as if over the whole grid).
export function react(w: World): void {
  const n = w.cells.length;
  if (claimed.length < n) claimed = new Uint8Array(n);
  pending.length = 0;
  cells = w.cells;
  meta = w.meta;
  SX = w.w;
  SY = w.w * w.d;
  H = w.h;
  D = w.d;
  next = w.awakeNext;
  const awake = w.awake;
  const bw = w.bw;
  const bd = w.bd;
  const layer = bw * bd;
  // Rows of blocks along x with any block awake. Reactions only queue writes (pending), so no block wakes mid-pass.
  if (zRows.length < w.bh * bd) zRows = new Uint8Array(w.bh * bd);
  zRows.fill(0);
  for (let b = 0; b < awake.length; b++) if (awake[b]) zRows[(((b % layer) / bw) | 0) + ((b / layer) | 0) * bd] = 1;

  for (let y = 0; y < H; y++) {
    const by = y >> BLOCK_SHIFT;
    const byOff = by * layer;
    for (let z = 0; z < D; z++) {
      if (!zRows[(z >> BLOCK_SHIFT) + by * bd]) continue;
      const bzOff = byOff + (z >> BLOCK_SHIFT) * bw;
      const row = z * SX + y * SY;
      for (let bx = 0; bx < bw; bx++) {
        const b = bzOff + bx;
        if (!awake[b]) continue;
        curBlock = b;
        const x0 = bx << BLOCK_SHIFT;
        const x1 = Math.min(x0 + (1 << BLOCK_SHIFT), SX);
        for (let x = x0; x < x1; x++) {
          const i = row + x;
          const m = cells[i];
          if (!REACTIVE[m] || claimed[i]) continue;
          const mt = meta[i];
          if (m === Mat.LAVA) lava(w, x, y, z, i);
          else if (m === Mat.WATER) water(w, x, y, z, i);
          else if (m === Mat.OIL && mt === 0 && !hasHotFace(i, x, y, z)) soak(w, x, y, z, i, m);
          else if (BURNABLE[m]) fuel(w, x, y, z, i, m, mt);
          else if (m === Mat.ICE) ice(w, x, y, z, i);
          else if (m === Mat.MUD) mud(w, x, y, z, i);
          else if (m === Mat.FIRE) fire(x, y, z, i, mt);
          else if (m === Mat.PDC || m === Mat.SURGE) pyro(i, x, y, z, m, mt);
          else if (m === Mat.GAS) {
            if (hasHotFace(i, x, y, z)) emit(i, Mat.FIRE, GAS_FLASH_TICKS);
          } else if (m === Mat.FUMES) {
            next[b] = 1; // dissipates on a timer, so it is always active
            if (w.rng.float() < FUMES_DISSIPATE_CHANCE) emit(i, Mat.AIR, 0);
          } else {
            next[b] = 1; // steam: may condense any tick
            if (w.rng.float() < STEAM_CONDENSE_CHANCE) emit(i, Mat.WATER, 0);
          }
        }
      }
    }
  }

  for (let k = 0; k < pending.length; k += 3) {
    const i = pending[k];
    const old = cells[i];
    cells[i] = pending[k + 1];
    meta[i] = pending[k + 2];
    claimed[i] = 0;
    w.changed(i, old, pending[k + 1]);
  }
}
