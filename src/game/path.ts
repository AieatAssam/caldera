import { DX, DZ, type Terrain } from './terrain';

// Whether a search may step from (x0, z0) to the 4-neighbour (x1, z1). Machines pass their own rule.
export type Step = (t: Terrain, x0: number, z0: number, x1: number, z1: number) => boolean;
export const stepDefault: Step = (t, x0, z0, x1, z1) => t.canStep(x0, z0, x1, z1);

// Scratch shared by every search. A search owns generation `gen`: seen/done entries from older searches are ignored.
let gen = 0;
let seen = new Uint32Array(0);
let done = new Uint32Array(0);
let g = new Int32Array(0);
let came = new Int32Array(0);
let queue = new Int32Array(0);
let heapF = new Int32Array(0);
let heapN = new Int32Array(0);
let heapLen = 0;

// Searches started so far (every findPath / findPathToAny call), for the labour retry tests.
export const pathSearches = { n: 0 };

function ensure(n: number, heapCap: number): void {
  pathSearches.n++;
  if (seen.length < n) {
    seen = new Uint32Array(n);
    done = new Uint32Array(n);
    g = new Int32Array(n);
    came = new Int32Array(n);
    queue = new Int32Array(n);
  }
  if (heapN.length < heapCap) {
    heapF = new Int32Array(heapCap);
    heapN = new Int32Array(heapCap);
  }
}

// Heap order is (f, column index), so equal-cost ties resolve to the lower index.
function less(a: number, b: number): boolean {
  return heapF[a] < heapF[b] || (heapF[a] === heapF[b] && heapN[a] < heapN[b]);
}

function swap(a: number, b: number): void {
  const f = heapF[a];
  const n = heapN[a];
  heapF[a] = heapF[b];
  heapN[a] = heapN[b];
  heapF[b] = f;
  heapN[b] = n;
}

function push(f: number, n: number): void {
  let i = heapLen++;
  heapF[i] = f;
  heapN[i] = n;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!less(i, p)) break;
    swap(i, p);
    i = p;
  }
}

function pop(): number {
  const top = heapN[0];
  heapLen--;
  heapF[0] = heapF[heapLen];
  heapN[0] = heapN[heapLen];
  let i = 0;
  for (;;) {
    const l = 2 * i + 1;
    const r = l + 1;
    let m = i;
    if (l < heapLen && less(l, m)) m = l;
    if (r < heapLen && less(r, m)) m = r;
    if (m === i) break;
    swap(i, m);
    i = m;
  }
  return top;
}

// Walks came[] back from goal to start; returns the columns after start through goal.
function rebuild(goal: number, start: number): Int32Array {
  let len = 0;
  for (let c = goal; c !== start; c = came[c]) len++;
  const out = new Int32Array(len);
  let c = goal;
  for (let k = len - 1; k >= 0; k--) {
    out[k] = c;
    c = came[c];
  }
  return out;
}

export function findPath(
  t: Terrain,
  sx: number,
  sz: number,
  gx: number,
  gz: number,
  maxNodes = 8192,
  step: Step = stepDefault,
): Int32Array | null {
  if (sx === gx && sz === gz) return new Int32Array(0);
  const W = t.world.w;
  ensure(W * t.world.d, 4 * maxNodes + 8);
  const cur = ++gen;
  const start = sx + sz * W;
  const goal = gx + gz * W;
  seen[start] = cur;
  g[start] = 0;
  came[start] = -1;
  heapLen = 0;
  push(Math.abs(gx - sx) + Math.abs(gz - sz), start);
  let expanded = 0;
  while (heapLen > 0) {
    const c = pop();
    if (done[c] === cur) continue;
    if (c === goal) return rebuild(goal, start);
    if (++expanded > maxNodes) return null;
    done[c] = cur;
    const x = c % W;
    const z = (c - x) / W;
    for (let k = 0; k < 4; k++) {
      const nx = x + DX[k];
      const nz = z + DZ[k];
      if (!step(t, x, z, nx, nz)) continue;
      const nc = nx + nz * W;
      const ng = g[c] + 1;
      if (seen[nc] === cur && g[nc] <= ng) continue;
      seen[nc] = cur;
      g[nc] = ng;
      came[nc] = c;
      push(ng + Math.abs(gx - nx) + Math.abs(gz - nz), nc);
    }
  }
  return null;
}

// Breadth-first search, so the first goal found is a nearest one; neighbour order fixes ties.
export function findPathToAny(
  t: Terrain,
  sx: number,
  sz: number,
  isGoal: (x: number, z: number) => boolean,
  maxNodes = 8192,
  step: Step = stepDefault,
): Int32Array | null {
  if (isGoal(sx, sz)) return new Int32Array(0);
  const W = t.world.w;
  ensure(W * t.world.d, 0);
  const cur = ++gen;
  const start = sx + sz * W;
  seen[start] = cur;
  came[start] = -1;
  queue[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    if (head >= maxNodes) return null;
    const c = queue[head++];
    const x = c % W;
    const z = (c - x) / W;
    for (let k = 0; k < 4; k++) {
      const nx = x + DX[k];
      const nz = z + DZ[k];
      if (!step(t, x, z, nx, nz)) continue;
      const nc = nx + nz * W;
      if (seen[nc] === cur) continue;
      seen[nc] = cur;
      came[nc] = c;
      if (isGoal(nx, nz)) return rebuild(nc, start);
      queue[tail++] = nc;
    }
  }
  return null;
}
