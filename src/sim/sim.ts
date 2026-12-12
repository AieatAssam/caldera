import * as M from './materials';
import { LAVA_CRUST as CRUST_IMPORT, react } from './reactions';
import { settleStructures } from './structural';
import { BLOCK_SHIFT as BS, type World } from './world';

// Module-local copies: imported bindings can compile to property loads (e.g. under vitest), too slow per cell.
const { DENSITY, PHASE, SINKS, STIFF, STRUCTURAL, VISCOSITY, P_GAS, P_LIQUID, P_POWDER } = M;
const AIR = M.Mat.AIR;
const ROCK = M.Mat.ROCK;
const LAVA = M.Mat.LAVA;
const LAVA_CRUST = CRUST_IMPORT;
const BLOCK_SHIFT = BS;

const DX = [1, -1, 0, 0];
const DZ = [0, 0, 1, -1];

// Sleeping invariant (World.sleep): at the start of a tick, every block that is asleep contains no cell that could
// move, react or draw from the rng given its 3x3x3 neighbourhood, ignoring tick-parity gates and stamps. It holds
// because (a) every mutation wakes all blocks within one cell of it, immediately and for the next tick, and (b) a
// processed block stays awake while any cell in it is active (has a candidate move, an applicable probabilistic or
// timed rule). The one non-local rule, seekDrop, is covered by `seekers`: those blocks are woken whenever anything
// changed in the last 2 ticks, so a sleeping seeker last searched an unchanged world (and the search draws no rng).
// Rng draws happen only when a cell actually has a choice, so skipped cells draw nothing in either mode.

// Per-pass state hoisted out of World for the hot loops (step is not re-entrant).
let W: World;
let cells: Uint8Array;
let meta: Uint8Array;
let s: Uint32Array;
let stamp = 0;
let SX = 0; // world width (x stride is 1, z stride is SX)
let SY = 0; // plane = x*z (y stride)
let H = 0;
let D = 0;
let curBlock = 0;
let seekNext = new Uint8Array(0);
let startAwake = new Uint8Array(0);

// Can mover m enter a cell holding t?
function displaceable(m: number, t: number): boolean {
  if (t === AIR) return true;
  const ph = PHASE[t];
  return (ph === P_LIQUID || ph === P_GAS) && DENSITY[t] < DENSITY[m];
}

// Swap mover a with target b (b is one step from a) and stamp. Wakes both neighbourhoods; a powder leaving the cell
// under a structural cell flags the support check (movers and targets are never structural themselves).
function swap(a: number, b: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
  const ca = cells[a];
  const cb = cells[b];
  const ma = meta[a];
  cells[a] = cb;
  meta[a] = meta[b];
  cells[b] = ca;
  meta[b] = ma;
  W.markDirty(a);
  W.markDirty(b);
  s[b] = stamp;
  // Vacated cell is only "moved into" if it received displaced fluid; an empty vacancy stays open
  // so the cell above can fall into it this tick (stamping it would make falling columns checkerboard).
  if (cb !== AIR) s[a] = stamp;
  if (PHASE[ca] === P_POWDER && ay + 1 < H && STRUCTURAL[cells[a + SY]] && !W.structDirty) W.structCells.push(a + SY);
  W.wakeBox(
    (ax < bx ? ax : bx) - 1,
    (ay < by ? ay : by) - 1,
    (az < bz ? az : bz) - 1,
    (ax > bx ? ax : bx) + 1,
    (ay > by ? ay : by) + 1,
    (az > bz ? az : bz) + 1,
  );
}

// Index of a set bit of a non-empty 4-bit mask: the only one, else the first at or after a random start.
function pick(mask: number): number {
  if ((mask & (mask - 1)) === 0) return 31 - Math.clz32(mask);
  const r = W.rng.int(4);
  for (let k = 0; k < 4; k++) {
    const i = (r + k) & 3;
    if (mask & (1 << i)) return i;
  }
  return -1;
}

// Horizontal neighbour i of (x,z) is inside the world.
function inside(x: number, z: number, i: number): boolean {
  const nx = x + DX[i];
  const nz = z + DZ[i];
  return nx >= 0 && nz >= 0 && nx < SX && nz < D;
}

// Mask of horizontal neighbours that are AIR; with unstamped=true, also not moved into this tick.
function airSides(x: number, z: number, idx: number, unstamped: boolean): number {
  let mask = 0;
  for (let i = 0; i < 4; i++) {
    if (!inside(x, z, i)) continue;
    const j = idx + DX[i] + DZ[i] * SX;
    if (cells[j] === AIR && !(unstamped && s[j] === stamp)) mask |= 1 << i;
  }
  return mask;
}

function sideStep(x: number, y: number, z: number, idx: number, i: number): void {
  swap(idx, idx + DX[i] + DZ[i] * SX, x, y, z, x + DX[i], y, z + DZ[i]);
}

// Powder, liquid or sinking gas at idx: down, else a diagonal down whose horizontal neighbour also accepts; then
// sideways into air. Sinking gas spreads sideways even on its own kind (it pools in hollows instead of stacking).
// A non-stiff liquid resting on its own kind searches for a hole instead. Lava is stiff only once crusted (meta =
// age, see reactions.ts): hot lava runs to the lowest outlet like water and ponds level; a crust mounds.
function fall(x: number, y: number, z: number, idx: number, m: number, ph: number): void {
  if (y > 0) {
    const t = idx - SY;
    if (s[t] !== stamp && displaceable(m, cells[t])) {
      swap(idx, t, x, y, z, x, y - 1, z);
      return;
    }
    let mask = 0;
    for (let i = 0; i < 4; i++) {
      if (!inside(x, z, i)) continue;
      const side = idx + DX[i] + DZ[i] * SX;
      if (!displaceable(m, cells[side])) continue;
      const to = side - SY;
      if (s[to] !== stamp && displaceable(m, cells[to])) mask |= 1 << i;
    }
    if (mask) {
      const i = pick(mask);
      swap(idx, idx + DX[i] + DZ[i] * SX - SY, x, y, z, x + DX[i], y - 1, z + DZ[i]);
      return;
    }
  }
  if (ph === P_POWDER) return;
  const below = y > 0 ? cells[idx - SY] : ROCK;
  const onTick = W.tick % VISCOSITY[m] === 0;
  if (below !== m || ph === P_GAS) {
    if (airSides(x, z, idx, false) === 0) return;
    W.awakeNext[curBlock] = 1; // can spread sideways (maybe not on this tick)
    if (!onTick) return;
    const mask = airSides(x, z, idx, true);
    if (mask) sideStep(x, y, z, idx, pick(mask));
  } else if (ph === P_LIQUID && (STIFF[m] === 0 || (m === LAVA && meta[idx] < LAVA_CRUST)) && airSides(x, z, idx, false) !== 0) {
    seekNext[curBlock] = 1;
    // Every other move tick per cell (by tick / viscosity, so a cell of either parity gets its turn).
    if (onTick && (((W.tick / VISCOSITY[m]) | 0) + idx) % 2 === 0) seekDrop(x, y, z, idx, m);
  }
}

// Rising gas at idx: up, else a diagonal up whose horizontal neighbour is air; then sideways into air.
function rise(x: number, y: number, z: number, idx: number, m: number): void {
  if (y + 1 < H) {
    const t = idx + SY;
    if (s[t] !== stamp && cells[t] === AIR) {
      swap(idx, t, x, y, z, x, y + 1, z);
      return;
    }
    let mask = 0;
    for (let i = 0; i < 4; i++) {
      if (!inside(x, z, i)) continue;
      const side = idx + DX[i] + DZ[i] * SX;
      if (cells[side] !== AIR) continue;
      const to = side + SY;
      if (s[to] !== stamp && cells[to] === AIR) mask |= 1 << i;
    }
    if (mask) {
      const i = pick(mask);
      swap(idx, idx + DX[i] + DZ[i] * SX + SY, x, y, z, x + DX[i], y + 1, z + DZ[i]);
      return;
    }
  }
  if (airSides(x, z, idx, false) === 0) return;
  W.awakeNext[curBlock] = 1;
  if (W.tick % VISCOSITY[m] !== 0) return;
  const mask = airSides(x, z, idx, true);
  if (mask) sideStep(x, y, z, idx, pick(mask));
}

const SEEK_BUDGET = 96;
// Reusable search scratch: frontier cells, first-step direction per frontier node, visit marks by generation.
const seekX = new Int32Array(SEEK_BUDGET);
const seekZ = new Int32Array(SEEK_BUDGET);
const seekDir = new Int8Array(SEEK_BUDGET);
let seen = new Uint32Array(0);
let seenGen = 0;

// A liquid resting on its own kind (not crusted lava) walks one cell toward a hole in the layer beneath it.
// Bounded BFS over air cells at its level; it only crosses the liquid surface. The neighbour order comes from the
// cell index, not the rng: a failed search must draw nothing and must fail again in an unchanged world (see seekers).
function seekDrop(x: number, y: number, z: number, idx: number, m: number): void {
  const plane = SY;
  if (seen.length !== plane) seen = new Uint32Array(plane);
  const gen = ++seenGen;
  const r = Math.imul(idx, 0x9e3779b1) >>> 30;
  let head = 0;
  let tail = 1;
  let visited = 1;
  seekX[0] = x;
  seekZ[0] = z;
  seekDir[0] = -1;
  seen[x + z * SX] = gen;
  const base = y * plane;
  while (head < tail) {
    const cx = seekX[head];
    const cz = seekZ[head];
    const fd = seekDir[head];
    head++;
    for (let k = 0; k < 4 && visited < SEEK_BUDGET; k++) {
      const i = (r + k) & 3;
      const nx = cx + DX[i];
      const nz = cz + DZ[i];
      if (nx < 0 || nz < 0 || nx >= SX || nz >= D) continue;
      const mark = nx + nz * SX;
      if (seen[mark] === gen || cells[base + mark] !== AIR) continue;
      seen[mark] = gen;
      visited++;
      const d = fd < 0 ? i : fd;
      const below = cells[base - plane + mark];
      if (displaceable(m, below)) {
        const to = idx + DX[d] + DZ[d] * SX;
        if (s[to] !== stamp && cells[to] === AIR) sideStep(x, y, z, idx, d);
        return;
      }
      if (below === m) {
        seekX[tail] = nx;
        seekZ[tail] = nz;
        seekDir[tail] = d;
        tail++;
      }
    }
  }
}

function movePass(w: World, gas: boolean): void {
  const flip = (w.tick & 1) === 1;
  const awake = w.awake;
  const rows = w.awakeRows;
  const bw = w.bw;
  const bd = w.bd;
  const layer = bw * bd;
  for (let k = 0; k < H; k++) {
    const y = gas ? H - 1 - k : k;
    const by = y >> BLOCK_SHIFT;
    const byOff = by * layer;
    const rowOff = by * bw;
    for (let i = 0; i < SX; i++) {
      const x = flip ? SX - 1 - i : i;
      if (!rows[rowOff + (x >> BLOCK_SHIFT)]) continue;
      const bxOff = byOff + (x >> BLOCK_SHIFT);
      const row = x + y * SY;
      for (let jb = 0; jb < bd; jb++) {
        const bz = flip ? bd - 1 - jb : jb;
        const b = bxOff + bz * bw;
        if (!awake[b]) continue;
        curBlock = b;
        const z0 = bz << BLOCK_SHIFT;
        const z1 = Math.min(z0 + (1 << BLOCK_SHIFT), D);
        for (let j = z0; j < z1; j++) {
          const z = flip ? z1 - 1 - (j - z0) : j;
          const idx = row + z * SX;
          if (s[idx] === stamp) continue;
          const m = cells[idx];
          const ph = PHASE[m];
          if (gas) {
            if (ph === P_GAS && SINKS[m] === 0) rise(x, y, z, idx, m);
          } else if (ph === P_POWDER || ph === P_LIQUID || (ph === P_GAS && SINKS[m] === 1)) fall(x, y, z, idx, m, ph);
        }
      }
    }
  }
}

export function step(w: World): void {
  const nb = w.awake.length;
  if (!w.sleep) {
    w.awake.fill(1);
    w.structDirty = true;
  } else if (w.tick - w.lastChange <= 2) {
    // Not quiet: a drop search may now succeed somewhere far from the change.
    for (let b = 0; b < nb; b++) if (w.seekers[b]) w.awake[b] = 1;
  }
  if (seekNext.length < nb) {
    seekNext = new Uint8Array(nb);
    startAwake = new Uint8Array(nb);
  }
  startAwake.set(w.awake);
  // Exact row flags for the blocks awake now; wakes during the tick add to them (World.wakeBox).
  const rows = w.awakeRows;
  rows.fill(0);
  const bw = w.bw;
  const layer = bw * w.bd;
  for (let b = 0; b < nb; b++) if (w.awake[b]) rows[(b % bw) + ((b / layer) | 0) * bw] = 1;

  W = w;
  cells = w.cells;
  meta = w.meta;
  s = w.stamp;
  stamp = w.tick + 1;
  SX = w.w;
  SY = w.w * w.d;
  H = w.h;
  D = w.d;
  movePass(w, false);
  movePass(w, true);
  react(w);
  settleStructures(w);

  // Blocks processed from the start of the tick get exact seeker flags; blocks woken mid-tick keep theirs too.
  for (let b = 0; b < nb; b++) {
    w.seekers[b] = startAwake[b] ? seekNext[b] : w.seekers[b] | seekNext[b];
    seekNext[b] = 0;
  }
  w.awake.set(w.awakeNext);
  w.awakeNext.fill(0);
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
    byte((c.fallTicks ?? 0) | (c.splash ? 16 : 0));
    for (const v of c.cells) u32(v);
    for (const b of c.mats) byte(b);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
