import { Mat, PROPS } from './materials';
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
        if (PROPS[m].phase === 'static') {
          w.cells[i] = w.rng.float() < DEBRIS_CHANCE ? Mat.GRAVEL : Mat.AIR;
          w.meta[i] = 0;
        } else if (m === Mat.GAS) {
          w.cells[i] = Mat.FIRE;
          w.meta[i] = 6;
        }
      }
    }
  }
}

function crumble(m: number): number {
  if (m === Mat.ROCK || m === Mat.OBSIDIAN) return Mat.GRAVEL;
  if (m === Mat.SOIL) return Mat.SAND;
  return m;
}

function landed(w: World, chunk: Chunk, plane: number): boolean {
  for (const i of chunk.cells) {
    if (i < plane) return true;
    const phase = PROPS[w.cells[i - plane]].phase;
    if (phase === 'static' || phase === 'powder') return true;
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
      w.cells[i] = crumble(chunk.mats[k]);
      w.meta[i] = 0;
    }
    w.chunks.splice(c, 1);
    c--;
  }
}

// Marks j (if unvisited structural) and appends it to the queue; returns the new tail.
function visit(w: World, j: number, value: number, tail: number): number {
  if (mark[j] !== 0 || !PROPS[w.cells[j]].structural) return tail;
  mark[j] = value;
  queue[tail] = j;
  return tail + 1;
}

// Iterative 6-connected flood over unmarked structural cells from seed. Returns the count of
// visited cells, which sit in queue[0..count).
function flood(w: World, seed: number, value: number): number {
  const W = w.w;
  const D = w.d;
  const plane = W * D;
  mark[seed] = value;
  queue[0] = seed;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const x = i % W;
    const z = Math.floor(i / W) % D;
    const y = Math.floor(i / plane);
    if (x > 0) tail = visit(w, i - 1, value, tail);
    if (x < W - 1) tail = visit(w, i + 1, value, tail);
    if (z > 0) tail = visit(w, i - W, value, tail);
    if (z < D - 1) tail = visit(w, i + W, value, tail);
    if (y > 0) tail = visit(w, i - plane, value, tail);
    if (y < w.h - 1) tail = visit(w, i + plane, value, tail);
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
  }
  w.chunks.push({ cells, mats });
}

// ponytail: full-grid flood every SUPPORT_INTERVAL ticks; switch to dirty-region tracking if worlds grow past ~500k cells
function detachUnsupported(w: World): void {
  const n = w.cells.length;
  const plane = w.w * w.d;
  ensureBuffers(n);
  mark.fill(0);
  for (let i = 0; i < n; i++) {
    if (mark[i] !== 0 || !PROPS[w.cells[i]].structural) continue;
    if (i < plane || PROPS[w.cells[i - plane]].phase === 'powder') flood(w, i, 1);
  }
  for (let i = 0; i < n; i++) {
    if (mark[i] !== 0 || !PROPS[w.cells[i]].structural) continue;
    detach(w, flood(w, i, 2));
  }
}

export function settleStructures(w: World): void {
  advanceChunks(w);
  if (w.tick % SUPPORT_INTERVAL === 0) detachUnsupported(w);
}
