import * as M from './materials';

// Module-local copies: imported bindings can compile to property loads (e.g. under vitest), too slow per cell.
const { Mat, P_POWDER, P_STATIC, PHASE, STRUCTURAL } = M;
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

function landed(w: World, chunk: Chunk, plane: number): boolean {
  for (const i of chunk.cells) {
    if (i < plane) return true;
    const phase = PHASE[w.cells[i - plane]];
    if (phase === P_STATIC || phase === P_POWDER) return true;
  }
  return false;
}

function advanceChunks(w: World): void {
  const plane = w.w * w.d;
  for (let c = 0; c < w.chunks.length; c++) {
    const chunk = w.chunks[c];
    if (!landed(w, chunk, plane)) {
      for (let k = 0; k < chunk.cells.length; k++) chunk.cells[k] -= plane;
      continue;
    }
    for (let k = 0; k < chunk.cells.length; k++) {
      const i = chunk.cells[k];
      const old = w.cells[i];
      const to = crumble(chunk.mats[k]);
      w.cells[i] = to;
      w.meta[i] = 0;
      w.changed(i, old, to);
    }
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
    w.wake(i);
  }
  w.chunks.push({ cells, mats });
}

// ponytail: full-grid flood, but only on interval ticks after a mutation that could unsupport something
// (World.structDirty); go regional if worlds grow past ~500k cells.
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

// Advances falling chunks every tick; on SUPPORT_INTERVAL ticks detaches unsupported structures. When nothing
// that affects support changed since the last check (and w.sleep), the flood would find nothing and is skipped.
export function settleStructures(w: World): void {
  advanceChunks(w);
  if (w.tick % SUPPORT_INTERVAL !== 0) return;
  if (w.structDirty || !w.sleep) detachUnsupported(w);
  w.structDirty = false;
}
