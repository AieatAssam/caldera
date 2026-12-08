import { Mat } from './materials';
import { Rng } from './rng';

// Detached rigid chunks (filled by the structural task).
export interface Chunk {
  cells: Int32Array; // grid indices
  mats: Uint8Array;
}

export class World {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  cells: Uint8Array;
  meta: Uint8Array;
  tick: number;
  rng: Rng;
  chunks: Chunk[];

  constructor(w: number, h: number, d: number, seed: number) {
    this.w = w;
    this.h = h;
    this.d = d;
    this.cells = new Uint8Array(w * h * d);
    this.meta = new Uint8Array(w * h * d);
    this.tick = 0;
    this.rng = new Rng(seed);
    this.chunks = [];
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
    this.cells[i] = mat;
    this.meta[i] = meta;
  }
}
