import { Mat } from './materials';
import type { World } from './world';

export const LAVA_COOL_CHANCE = 1 / 600;
export const WOOD_IGNITE_CHANCE = 1 / 10;
export const OIL_IGNITE_CHANCE = 1 / 3;
export const WOOD_BURN_TICKS = 90;
export const OIL_BURN_TICKS = 40;
export const GAS_FLASH_TICKS = 6;
export const FLAME_TICKS = 8;
export const FLAME_SPREAD_CHANCE = 1 / 2;
export const STEAM_CONDENSE_CHANCE = 1 / 400;

const FACES: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

// Rules read the start-of-tick grid and queue changes as (index, mat, meta) triples; the queue is applied at the end.
// claimed[i] = 1 means cell i already has a change this tick, so no cell changes twice.
const claimStore = new WeakMap<World, Uint8Array<ArrayBuffer>>();
const pending: number[] = [];
let claimed: Uint8Array<ArrayBuffer> = new Uint8Array(0);

function emit(i: number, mat: number, meta: number): void {
  claimed[i] = 1;
  pending.push(i, mat, meta);
}

// Calls pred(index) for each in-bounds face neighbour until it returns true. Out-of-bounds is ROCK, which no rule matches.
function face(w: World, x: number, y: number, z: number, pred: (j: number) => boolean): boolean {
  for (const [dx, dy, dz] of FACES) {
    const nx = x + dx;
    const ny = y + dy;
    const nz = z + dz;
    if (w.inBounds(nx, ny, nz) && pred(w.idx(nx, ny, nz))) return true;
  }
  return false;
}

function isHot(m: number, meta: number): boolean {
  return m === Mat.LAVA || m === Mat.FIRE || ((m === Mat.WOOD || m === Mat.OIL) && meta > 0);
}

function lava(w: World, x: number, y: number, z: number, i: number): void {
  // Quench: one adjacent water becomes steam and this lava becomes obsidian.
  if (
    face(w, x, y, z, (j) => {
      if (w.cells[j] !== Mat.WATER || claimed[j]) return false;
      emit(j, Mat.STEAM, 0);
      emit(i, Mat.OBSIDIAN, 0);
      return true;
    })
  )
    return;
  if (
    w.get(x, y + 1, z) !== Mat.LAVA &&
    face(w, x, y, z, (j) => w.cells[j] === Mat.AIR) &&
    w.rng.float() < LAVA_COOL_CHANCE
  )
    emit(i, Mat.ROCK, 0);
}

function fuel(w: World, x: number, y: number, z: number, i: number, m: number, meta: number): void {
  if (meta === 0) {
    const chance = m === Mat.WOOD ? WOOD_IGNITE_CHANCE : OIL_IGNITE_CHANCE;
    if (face(w, x, y, z, (j) => isHot(w.cells[j], w.meta[j])) && w.rng.float() < chance)
      emit(i, m, m === Mat.WOOD ? WOOD_BURN_TICKS : OIL_BURN_TICKS);
    return;
  }
  if (m === Mat.WOOD && face(w, x, y, z, (j) => w.cells[j] === Mat.WATER)) {
    emit(i, m, 0);
    return;
  }
  const up = i + w.w * w.d;
  if (y + 1 < w.h && w.cells[up] === Mat.AIR && w.rng.float() < FLAME_SPREAD_CHANCE)
    emit(up, Mat.FIRE, FLAME_TICKS);
  if (meta === 1) emit(i, m === Mat.WOOD ? Mat.ASH : Mat.AIR, 0);
  else emit(i, m, meta - 1);
}

function fire(w: World, x: number, y: number, z: number, i: number, meta: number): void {
  if (face(w, x, y, z, (j) => w.cells[j] === Mat.WATER)) emit(i, Mat.AIR, 0);
  else if (meta <= 1) emit(i, Mat.AIR, 0);
  else emit(i, Mat.FIRE, meta - 1);
}

export function react(w: World): void {
  let flags = claimStore.get(w);
  if (!flags) {
    flags = new Uint8Array(w.cells.length);
    claimStore.set(w, flags);
  }
  flags.fill(0);
  claimed = flags;
  pending.length = 0;

  for (let y = 0; y < w.h; y++)
    for (let z = 0; z < w.d; z++)
      for (let x = 0; x < w.w; x++) {
        const i = w.idx(x, y, z);
        if (claimed[i]) continue;
        const m = w.cells[i];
        const meta = w.meta[i];
        if (m === Mat.LAVA) lava(w, x, y, z, i);
        else if (m === Mat.WOOD || m === Mat.OIL) fuel(w, x, y, z, i, m, meta);
        else if (m === Mat.FIRE) fire(w, x, y, z, i, meta);
        else if (m === Mat.GAS) {
          if (face(w, x, y, z, (j) => isHot(w.cells[j], w.meta[j]))) emit(i, Mat.FIRE, GAS_FLASH_TICKS);
        } else if (m === Mat.STEAM) {
          if (w.rng.float() < STEAM_CONDENSE_CHANCE) emit(i, Mat.WATER, 0);
        }
      }

  for (let k = 0; k < pending.length; k += 3) {
    w.cells[pending[k]] = pending[k + 1];
    w.meta[pending[k]] = pending[k + 2];
  }
}
