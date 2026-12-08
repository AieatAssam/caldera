import { Mat, PROPS } from './materials';
import { react } from './reactions';
import { settleStructures } from './structural';
import type { World } from './world';

const DX = [1, -1, 0, 0];
const DZ = [0, 0, 1, -1];

// Per-cell "already moved this tick" stamps, keyed by tick+1. Kept outside World so World's shape stays as specified.
const stamps = new WeakMap<World, Uint32Array>();

function stampOf(w: World): Uint32Array {
  let s = stamps.get(w);
  if (!s) {
    s = new Uint32Array(w.cells.length);
    stamps.set(w, s);
  }
  return s;
}

function displaceable(mover: number, t: number): boolean {
  if (t === Mat.AIR) return true;
  const p = PROPS[t];
  return (p.phase === 'liquid' || p.phase === 'gas') && p.density < PROPS[mover].density;
}

const isAir = (t: number): boolean => t === Mat.AIR;

// Swap two cells (mover into target, target content into mover's old cell) and stamp both.
function swap(w: World, s: Uint32Array, stamp: number, a: number, b: number): void {
  const ca = w.cells[a];
  const ma = w.meta[a];
  w.cells[a] = w.cells[b];
  w.meta[a] = w.meta[b];
  w.cells[b] = ca;
  w.meta[b] = ma;
  s[b] = stamp;
  // Vacated cell is only "moved into" if it received displaced fluid; an empty vacancy stays open
  // so the cell above can fall into it this tick (stamping it would make falling columns checkerboard).
  if (w.cells[a] !== Mat.AIR) s[a] = stamp;
}

function tryStep(
  w: World,
  s: Uint32Array,
  stamp: number,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  accept: (t: number) => boolean,
): boolean {
  if (!w.inBounds(nx, ny, nz)) return false;
  const to = w.idx(nx, ny, nz);
  if (s[to] === stamp || !accept(w.cells[to])) return false;
  swap(w, s, stamp, w.idx(x, y, z), to);
  return true;
}

// Straight step along dy, else one of 4 diagonals (horizontal neighbour must also accept).
function vertical(
  w: World,
  s: Uint32Array,
  stamp: number,
  x: number,
  y: number,
  z: number,
  dy: number,
  accept: (t: number) => boolean,
): boolean {
  if (tryStep(w, s, stamp, x, y, z, x, y + dy, z, accept)) return true;
  const r = w.rng.int(4);
  for (let k = 0; k < 4; k++) {
    const i = (r + k) & 3;
    const nx = x + DX[i];
    const nz = z + DZ[i];
    if (!accept(w.get(nx, y, nz))) continue;
    if (tryStep(w, s, stamp, x, y, z, nx, y + dy, nz, accept)) return true;
  }
  return false;
}

function sideways(w: World, s: Uint32Array, stamp: number, x: number, y: number, z: number): boolean {
  const r = w.rng.int(4);
  for (let k = 0; k < 4; k++) {
    const i = (r + k) & 3;
    if (tryStep(w, s, stamp, x, y, z, x + DX[i], y, z + DZ[i], isAir)) return true;
  }
  return false;
}

const SEEK_BUDGET = 96;
// Reusable search scratch: frontier cells, first-step direction per frontier node, visit marks by generation.
const seekX = new Int32Array(SEEK_BUDGET);
const seekZ = new Int32Array(SEEK_BUDGET);
const seekDir = new Int8Array(SEEK_BUDGET);
let seen = new Uint32Array(0);
let seenGen = 0;

// A liquid resting on its own kind (not lava) walks one cell toward a hole in the layer beneath it.
// Bounded BFS over air cells at its level; it only crosses the liquid surface. Returns true if it moved.
function seekDrop(w: World, s: Uint32Array, stamp: number, x: number, y: number, z: number, m: number): boolean {
  if (!(w.get(x + 1, y, z) === Mat.AIR || w.get(x - 1, y, z) === Mat.AIR || w.get(x, y, z + 1) === Mat.AIR || w.get(x, y, z - 1) === Mat.AIR))
    return false;
  const plane = w.w * w.d;
  if (seen.length !== plane) seen = new Uint32Array(plane);
  const gen = ++seenGen;
  const r = w.rng.int(4);
  let head = 0;
  let tail = 1;
  let visited = 1;
  seekX[0] = x;
  seekZ[0] = z;
  seekDir[0] = -1;
  seen[x + z * w.w] = gen;
  while (head < tail) {
    const cx = seekX[head];
    const cz = seekZ[head];
    const fd = seekDir[head];
    head++;
    for (let k = 0; k < 4 && visited < SEEK_BUDGET; k++) {
      const i = (r + k) & 3;
      const nx = cx + DX[i];
      const nz = cz + DZ[i];
      if (!w.inBounds(nx, y, nz)) continue;
      const mark = nx + nz * w.w;
      if (seen[mark] === gen || w.cells[w.idx(nx, y, nz)] !== Mat.AIR) continue;
      seen[mark] = gen;
      visited++;
      const d = fd < 0 ? i : fd;
      const below = w.get(nx, y - 1, nz);
      if (displaceable(m, below)) return tryStep(w, s, stamp, x, y, z, x + DX[d], y, z + DZ[d], isAir);
      if (below === m) {
        seekX[tail] = nx;
        seekZ[tail] = nz;
        seekDir[tail] = d;
        tail++;
      }
    }
  }
  return false;
}

function movePass(w: World, gas: boolean): void {
  const s = stampOf(w);
  const stamp = w.tick + 1;
  const flip = (w.tick & 1) === 1;
  for (let k = 0; k < w.h; k++) {
    const y = gas ? w.h - 1 - k : k;
    for (let i = 0; i < w.w; i++) {
      const x = flip ? w.w - 1 - i : i;
      for (let j = 0; j < w.d; j++) {
        const z = flip ? w.d - 1 - j : j;
        const idx = w.idx(x, y, z);
        if (s[idx] === stamp) continue;
        const m = w.cells[idx];
        const p = PROPS[m];
        if (gas) {
          if (p.phase !== 'gas') continue;
          if (vertical(w, s, stamp, x, y, z, 1, isAir)) continue;
          if (w.tick % p.viscosity === 0) sideways(w, s, stamp, x, y, z);
        } else {
          if (p.phase !== 'powder' && p.phase !== 'liquid') continue;
          const accept = (t: number) => displaceable(m, t);
          if (vertical(w, s, stamp, x, y, z, -1, accept)) continue;
          if (p.phase === 'liquid' && w.tick % p.viscosity === 0) {
            if (w.get(x, y - 1, z) !== m) sideways(w, s, stamp, x, y, z);
            else if (m !== Mat.LAVA && (w.tick + idx) % 2 === 0) seekDrop(w, s, stamp, x, y, z, m);
          }
        }
      }
    }
  }
}

export function step(w: World): void {
  movePass(w, false);
  movePass(w, true);
  react(w);
  settleStructures(w);
  w.tick++;
}

// FNV-1a 32-bit over the full simulation state.
export function hash(w: World): string {
  let h = 0x811c9dc5;
  const byte = (b: number): void => {
    h = (Math.imul(h ^ (b & 0xff), 0x01000193) >>> 0);
  };
  const u32 = (v: number): void => {
    byte(v);
    byte(v >>> 8);
    byte(v >>> 16);
    byte(v >>> 24);
  };
  u32(w.w);
  u32(w.h);
  u32(w.d);
  u32(w.tick);
  u32(w.rng.state);
  for (const b of w.cells) byte(b);
  for (const b of w.meta) byte(b);
  for (const c of w.chunks) {
    for (const v of c.cells) u32(v);
    for (const b of c.mats) byte(b);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
