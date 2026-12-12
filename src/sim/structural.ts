import * as M from './materials';

// Module-local copies: imported bindings can compile to property loads (e.g. under vitest), too slow per cell.
const { Mat, P_GAS, P_LIQUID, P_POWDER, P_STATIC, PHASE, STRUCTURAL } = M;
import type { Chunk, World } from './world';

export const SUPPORT_INTERVAL = 8;
const DEBRIS_CHANCE = 0.25;

// Reusable scratch: mark 0 = unvisited, 1 = supported, 2 = detached; queue holds flood members.
let mark = new Uint8Array(0);
let queue = new Int32Array(0);

function ensureBuffers(n: number): void {
  if (mark.length !== n) {
    mark = new Uint8Array(n);
    queue = new Int32Array(n);
  }
}

export function explode(w: World, x: number, y: number, z: number, radius: number): void {
  const r2 = radius * radius;
  const R = Math.ceil(radius);
  const x0 = Math.max(0, x - R);
  const x1 = Math.min(w.w - 1, x + R);
  const y0 = Math.max(0, y - R);
  const y1 = Math.min(w.h - 1, y + R);
  const z0 = Math.max(0, z - R);
  const z1 = Math.min(w.d - 1, z + R);
  // y outer, z, x inner: ascending index order, so rng draws are deterministic.
  for (let yy = y0; yy <= y1; yy++) {
    for (let zz = z0; zz <= z1; zz++) {
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx - x;
        const dy = yy - y;
        const dz = zz - z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        const i = w.idx(xx, yy, zz);
        const m = w.cells[i];
        if (PHASE[m] === P_STATIC) {
          const to = w.rng.float() < DEBRIS_CHANCE ? Mat.GRAVEL : Mat.AIR;
          w.cells[i] = to;
          w.meta[i] = 0;
          w.changed(i, m, to);
        } else if (m === Mat.GAS) {
          w.cells[i] = Mat.FIRE;
          w.meta[i] = 6;
          w.changed(i, m, Mat.FIRE);
        }
      }
    }
  }
}

function crumble(m: number): number {
  if (m === Mat.ROCK || m === Mat.OBSIDIAN) return Mat.GRAVEL;
  if (m === Mat.SOIL) return Mat.SAND;
  if (m === Mat.LEAF) return Mat.AIR;
  return m;
}

// Check every swept layer. Contact anywhere supports the entire rigid piece, and
// entering a liquid limits the rest of this tick to a single submerged step.
function descend(w: World, chunk: Chunk, plane: number): boolean {
  const age = chunk.fallTicks ?? 0;
  const light = chunk.mats.every(m => m === Mat.LEAF || m === Mat.WOOD);
  const speed = light ? 1 : 1 + (age >> 2);
  if (speed > 1) chunk.splash = true;
  for (let step = 0; step < speed; step++) {
    let wet = false;
    for (const i of chunk.cells) {
      if (i < plane) return false;
      const phase = PHASE[w.cells[i - plane]];
      if (phase === P_STATIC || phase === P_POWDER) return false;
      if (phase === P_LIQUID) wet = true;
    }
    for (let k = 0; k < chunk.cells.length; k++) chunk.cells[k] -= plane;
    if (wet) {
      chunk.fallTicks = 0;
      return true;
    }
  }
  chunk.fallTicks = Math.min(8, age + 1);
  return true;
}

// Pressure pushes fluid up a column first, then out through connected pockets.
// Search only through fluids and the incoming slab, never through existing walls.
// Bound the work for a large collapse in a sealed or saturated basin.
const PRESSURE_LIMIT = 128;
const FOOTPRINT = 4;
const REACHED = 8;
function outlet(w: World, start: number, plane: number): number {
  let end = 1;
  queue[0] = start;
  let result = -1;
  search: for (let head = 0; head < end; head++) {
    const i = queue[head];
    const x = i % w.w;
    const r = i % plane;
    for (let k = 0; k < 5; k++) {
      let j: number;
      if (k === 0) j = i + plane < w.cells.length ? i + plane : -1;
      else if (k === 1) j = x > 0 ? i - 1 : -1;
      else if (k === 2) j = x + 1 < w.w ? i + 1 : -1;
      else if (k === 3) j = r >= w.w ? i - w.w : -1;
      else j = r < plane - w.w ? i + w.w : -1;
      if (j < 0 || j === start || (mark[j] & REACHED)) continue;
      if (mark[j] !== FOOTPRINT && w.cells[j] === Mat.AIR) {
        result = j;
        break search;
      }
      const phase = PHASE[w.cells[j]];
      if (end === PRESSURE_LIMIT || (mark[j] !== FOOTPRINT && phase !== P_LIQUID && phase !== P_GAS)) continue;
      mark[j] |= REACHED;
      queue[end++] = j;
    }
  }
  for (let k = 1; k < end; k++) mark[queue[k]] &= ~REACHED;
  return result;
}

function land(w: World, chunk: Chunk, plane: number): void {
  ensureBuffers(w.cells.length);
  for (const i of chunk.cells) {
    const phase = PHASE[w.cells[i]];
    if (phase !== P_STATIC) mark[i] = FOOTPRINT;
  }
  for (let k = 0; k < chunk.cells.length; k++) {
    const i = chunk.cells[k];
    const old = w.cells[i];
    const to = crumble(chunk.mats[k]);
    const phase = PHASE[old];
    if (phase === P_STATIC) continue; // built mid-flight
    // Thin liquids splash out on impact. Gas vents and viscous lava or mud
    // mix with the rubble locally, retaining the existing burial rule.
    if (chunk.splash && (old === Mat.WATER || old === Mat.OIL)) {
      if (to === Mat.AIR) continue;
      const j = outlet(w, i, plane);
      if (j >= 0) {
        w.cells[j] = old;
        w.meta[j] = w.meta[i];
        w.changed(j, Mat.AIR, old);
      }
    }
    w.cells[i] = to;
    w.meta[i] = 0;
    w.changed(i, old, to);
  }
  for (const i of chunk.cells) mark[i] = 0;
}

function advanceChunks(w: World): void {
  const plane = w.w * w.d;
  for (let c = 0; c < w.chunks.length; c++) {
    const chunk = w.chunks[c];
    if (descend(w, chunk, plane)) continue;
    w.onSim?.('chunk-land', chunk.cells[0]);
    land(w, chunk, plane);
    w.chunks.splice(c, 1);
    c--;
  }
}

// Iterative 6-connected flood over unmarked structural cells from seed. Returns the count of
// visited cells, which sit in queue[0..count).
function flood(w: World, seed: number, value: number): number {
  const cells = w.cells;
  const W = w.w;
  const plane = W * w.d;
  const n = cells.length;
  mark[seed] = value;
  queue[0] = seed;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const r = i % plane; // x + z*W
    const x = i % W;
    let j: number;
    if (x > 0 && mark[(j = i - 1)] === 0 && STRUCTURAL[cells[j]]) ((mark[j] = value), (queue[tail++] = j));
    if (x < W - 1 && mark[(j = i + 1)] === 0 && STRUCTURAL[cells[j]]) ((mark[j] = value), (queue[tail++] = j));
    if (r >= W && mark[(j = i - W)] === 0 && STRUCTURAL[cells[j]]) ((mark[j] = value), (queue[tail++] = j));
    if (r < plane - W && mark[(j = i + W)] === 0 && STRUCTURAL[cells[j]]) ((mark[j] = value), (queue[tail++] = j));
    if (i >= plane && mark[(j = i - plane)] === 0 && STRUCTURAL[cells[j]]) ((mark[j] = value), (queue[tail++] = j));
    if (i + plane < n && mark[(j = i + plane)] === 0 && STRUCTURAL[cells[j]]) ((mark[j] = value), (queue[tail++] = j));
  }
  return tail;
}

function detach(w: World, count: number): void {
  const cells = queue.slice(0, count);
  const mats = new Uint8Array(count);
  for (let k = 0; k < count; k++) {
    const i = cells[k];
    mats[k] = w.cells[i];
    w.cells[i] = Mat.AIR;
    w.meta[i] = 0;
    w.markDirty(i);
    w.wake(i);
  }
  w.chunks.push({ cells, mats });
}

// Full-grid support check: every structural component that neither touches y = 0 nor rests on powder detaches.
function detachUnsupported(w: World): void {
  const cells = w.cells;
  const n = cells.length;
  const plane = w.w * w.d;
  ensureBuffers(n);
  mark.fill(0);
  for (let i = 0; i < n; i++) {
    if (mark[i] !== 0 || !STRUCTURAL[cells[i]]) continue;
    if (i < plane || PHASE[cells[i - plane]] === P_POWDER) flood(w, i, 1);
  }
  for (let i = 0; i < n; i++) {
    if (mark[i] !== 0 || !STRUCTURAL[cells[i]]) continue;
    detach(w, flood(w, i, 2));
  }
}

// Regional search scratch: visit[i] = id of the search that reached cell i; ids above searchBase belong to this check.
let visit = new Uint32Array(0);
let stack = new Int32Array(0);
let searchId = 0;

// Whether the component holding seed is supported, by a depth-first search that tries the cell below first (in solid
// ground it walks straight down to y = 0). It stops at a support cell, or at a cell an earlier search of this check
// reached: that search was a supported one, since an unsupported search covers its whole component. Returns the
// component's lowest index when unsupported, else -1.
function unsupportedFrom(w: World, seed: number, base: number): number {
  const cells = w.cells;
  const W = w.w;
  const plane = W * w.d;
  const n = cells.length;
  const id = ++searchId;
  visit[seed] = id;
  stack[0] = seed;
  let top = 1;
  let low = seed;
  while (top > 0) {
    const i = stack[--top];
    if (i < plane || PHASE[cells[i - plane]] === P_POWDER) return -1;
    if (i < low) low = i;
    const r = i % plane;
    const x = i % W;
    // Pushed last = popped first: up, z+-, x+-, then down on top.
    for (let k = 0; k < 6; k++) {
      let j: number;
      if (k === 0) j = i + plane < n ? i + plane : -1;
      else if (k === 1) j = r < plane - W ? i + W : -1;
      else if (k === 2) j = r >= W ? i - W : -1;
      else if (k === 3) j = x < W - 1 ? i + 1 : -1;
      else if (k === 4) j = x > 0 ? i - 1 : -1;
      else j = i - plane;
      if (j < 0 || !STRUCTURAL[cells[j]]) continue;
      const v = visit[j];
      if (v === id) continue;
      if (v > base) return -1;
      visit[j] = id;
      stack[top++] = j;
    }
  }
  return low;
}

// Support check limited to the components touching w.structCells. Exact: a component no recorded cell touches has
// the same cells and footing as at the last check, which it passed. Unsupported components detach in ascending order
// of their lowest index, flooded from it, so chunks come out exactly as the full-grid check makes them.
function detachRegional(w: World): void {
  const cells = w.cells;
  const n = cells.length;
  const W = w.w;
  const plane = W * w.d;
  ensureBuffers(n);
  if (visit.length !== n) {
    visit = new Uint32Array(n);
    stack = new Int32Array(n);
    searchId = 0;
  }
  if (searchId > 0xf0000000) {
    visit.fill(0);
    searchId = 0;
  }
  const base = searchId;
  const lows: number[] = [];
  const consider = (i: number): void => {
    if (i < 0 || i >= n || !STRUCTURAL[cells[i]] || visit[i] > base) return;
    const low = unsupportedFrom(w, i, base);
    if (low >= 0) lows.push(low);
  };
  for (const c of w.structCells) {
    const x = c % W;
    const r = c % plane;
    consider(c);
    consider(c + plane);
    consider(c - plane);
    if (x > 0) consider(c - 1);
    if (x < W - 1) consider(c + 1);
    if (r >= W) consider(c - W);
    if (r < plane - W) consider(c + W);
  }
  if (lows.length === 0) return;
  lows.sort((a, b) => a - b);
  mark.fill(0);
  for (const low of lows) detach(w, flood(w, low, 2));
}

// Advances falling chunks every tick; on SUPPORT_INTERVAL ticks detaches unsupported structures: a full-grid flood
// when required (or many cells changed), else the regional check over w.structCells, skipped when that is empty.
export function settleStructures(w: World): void {
  advanceChunks(w);
  if (w.tick % SUPPORT_INTERVAL !== 0) return;
  if (w.structDirty || !w.sleep || w.structCells.length > w.cells.length >> 6) detachUnsupported(w);
  else if (w.structCells.length > 0) detachRegional(w);
  w.structDirty = false;
  w.structCells.length = 0;
}
