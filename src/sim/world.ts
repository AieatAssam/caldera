import * as M from './materials';
import { Rng } from './rng';

const { Mat, P_POWDER, PHASE, STRUCTURAL } = M; // module-local copies (cheaper than imported bindings in hot paths)

// Detached rigid chunks (filled by the structural task).
export interface Chunk {
  cells: Int32Array; // grid indices
  mats: Uint8Array;
  fallTicks?: number; // consecutive ticks of free fall, capped at terminal speed
  splash?: boolean; // reached accelerated speed before immersion
}

// Activity blocks are 8x8x8 cells (edge blocks may be partial).
export const BLOCK_SHIFT = 3;

// Sim transitions the game layer reports (see Game): a fuel cell catches, lava cools to obsidian beside water, or a
// detached chunk lands. The hook is null unless a Game is attached; it never affects the state, the wakes or the rng.
export type SimEventKind = 'ignite' | 'quench' | 'chunk-land';

export class World {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  cells: Uint8Array;
  meta: Uint8Array;
  tick: number;
  rng: Rng;
  chunks: Chunk[];
  onSim: ((kind: SimEventKind, i: number) => void) | null = null;

  // --- Sim bookkeeping (not part of the state hash). ---
  // false = reference mode: every block is processed and the support flood runs on every interval tick.
  // Results are identical either way (tests/perf.test.ts); true just skips work that provably does nothing.
  sleep = true;
  readonly bw: number; // blocks along x / y / z
  readonly bh: number;
  readonly bd: number;
  // awake[b]: process block b this tick (set immediately by wakes, so later cells in the same pass see them).
  readonly awake: Uint8Array;
  // awakeNext[b]: block b must be processed next tick (a cell in or next to it changed, or one of its cells is active).
  readonly awakeNext: Uint8Array;
  // awakeRows[bx + by * bw]: some block in that row along z may be awake (set with awake, rebuilt each tick by step),
  // so the movement pass skips whole sleeping rows without testing every block.
  readonly awakeRows: Uint8Array;
  // seekers[b]: block b holds a liquid that runs the non-local drop search; woken while the world is not quiet.
  readonly seekers: Uint8Array;
  lastChange = 0; // tick of the most recent mutation
  structDirty = true; // the next support check must flood the whole grid (new world, direct cell writes)
  // Cells whose structural status changed, or structural cells whose powder footing left, since the last support
  // check: only components touching them can have lost support (see settleStructures).
  readonly structCells: number[] = [];
  readonly stamp: Uint32Array; // movement "already moved this tick" marks (value tick + 1)

  // --- Render change signal (not part of the state hash). ---
  // dirtyBlocks[b] = 1 when a cell or meta of block b was written since the last clearDirty(); dirtyCount counts those
  // blocks, so "nothing changed" is one integer compare. Every write that can change what is drawn goes through
  // changed() or markDirty(). The mesher is the single consumer: it reads the flags, then calls clearDirty().
  readonly dirtyBlocks: Uint8Array;
  dirtyCount = 0;

  constructor(w: number, h: number, d: number, seed: number) {
    this.w = w;
    this.h = h;
    this.d = d;
    this.cells = new Uint8Array(w * h * d);
    this.meta = new Uint8Array(w * h * d);
    this.tick = 0;
    this.rng = new Rng(seed);
    this.chunks = [];
    this.bw = (w + 7) >> BLOCK_SHIFT;
    this.bh = (h + 7) >> BLOCK_SHIFT;
    this.bd = (d + 7) >> BLOCK_SHIFT;
    const nb = this.bw * this.bh * this.bd;
    this.awake = new Uint8Array(nb).fill(1);
    this.awakeNext = new Uint8Array(nb);
    this.awakeRows = new Uint8Array(this.bw * this.bh).fill(1);
    this.seekers = new Uint8Array(nb).fill(1);
    this.stamp = new Uint32Array(w * h * d);
    this.dirtyBlocks = new Uint8Array(nb);
  }

  idx(x: number, y: number, z: number): number {
    return x + z * this.w + y * this.w * this.d;
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.w && y < this.h && z < this.d;
  }

  get(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return Mat.ROCK;
    return this.cells[this.idx(x, y, z)];
  }

  set(x: number, y: number, z: number, mat: number, meta = 0): void {
    if (!this.inBounds(x, y, z)) return;
    const i = this.idx(x, y, z);
    const old = this.cells[i];
    if (old === mat && this.meta[i] === meta) return;
    this.cells[i] = mat;
    this.meta[i] = meta;
    this.changed(i, old, mat);
  }

  // Number of blocks that will be processed next tick.
  get awakeCount(): number {
    let n = 0;
    for (let b = 0; b < this.awake.length; b++) n += this.awake[b];
    return n;
  }

  // Call after writing cells[]/meta[] directly (anything not done through set()).
  wakeAll(): void {
    this.awake.fill(1);
    this.awakeNext.fill(1);
    this.awakeRows.fill(1);
    this.seekers.fill(1);
    this.structDirty = true;
    this.lastChange = this.tick;
  }

  // Wake cell i and everything within one cell of it.
  wake(i: number): void {
    const x = i % this.w;
    const r = (i - x) / this.w;
    const z = r % this.d;
    const y = (r - z) / this.d;
    this.wakeBox(x - 1, y - 1, z - 1, x + 1, y + 1, z + 1);
  }

  // Wakes (now and next tick) every block overlapping the inclusive cell box.
  wakeBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    const bx0 = x0 < 0 ? 0 : x0 >> BLOCK_SHIFT;
    const by0 = y0 < 0 ? 0 : y0 >> BLOCK_SHIFT;
    const bz0 = z0 < 0 ? 0 : z0 >> BLOCK_SHIFT;
    const bx1 = (x1 >= this.w ? this.w - 1 : x1) >> BLOCK_SHIFT;
    const by1 = (y1 >= this.h ? this.h - 1 : y1) >> BLOCK_SHIFT;
    const bz1 = (z1 >= this.d ? this.d - 1 : z1) >> BLOCK_SHIFT;
    const bw = this.bw;
    const layer = bw * this.bd;
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) this.awakeRows[bx + by * bw] = 1;
      for (let bz = bz0; bz <= bz1; bz++)
        for (let bx = bx0; bx <= bx1; bx++) {
          const b = bx + bz * bw + by * layer;
          this.awake[b] = 1;
          this.awakeNext[b] = 1;
        }
    }
    this.lastChange = this.tick;
  }

  // Marks the block holding cell i as changed for the renderer (see dirtyBlocks).
  markDirty(i: number): void {
    const x = i % this.w;
    const r = (i - x) / this.w;
    const z = r % this.d;
    const y = (r - z) / this.d;
    const b = (x >> BLOCK_SHIFT) + (z >> BLOCK_SHIFT) * this.bw + (y >> BLOCK_SHIFT) * this.bw * this.bd;
    if (this.dirtyBlocks[b] === 0) {
      this.dirtyBlocks[b] = 1;
      this.dirtyCount++;
    }
  }

  // Forgets the render change signal. Called by the mesher after it has read it.
  clearDirty(): void {
    this.dirtyBlocks.fill(0);
    this.dirtyCount = 0;
  }

  // Flags every block as changed: for bulk writes to cells/meta (followed by wakeAll or a fresh mesh).
  markAllDirty(): void {
    this.dirtyBlocks.fill(1);
    this.dirtyCount = this.dirtyBlocks.length;
  }

  // Every write to cells[i] (old -> mat) goes through here: wakes the neighbourhood, flags the support check
  // when the set of structural cells or a powder footing under a structural cell changed, and marks the render block.
  changed(i: number, old: number, mat: number): void {
    this.markDirty(i);
    this.wake(i);
    if (this.structDirty) return; // the next check floods the whole grid anyway
    if (STRUCTURAL[old] !== STRUCTURAL[mat]) this.structCells.push(i);
    else if (PHASE[old] === P_POWDER && PHASE[mat] !== P_POWDER) {
      const up = i + this.w * this.d;
      if (up < this.cells.length && STRUCTURAL[this.cells[up]]) this.structCells.push(up);
    }
  }
}
