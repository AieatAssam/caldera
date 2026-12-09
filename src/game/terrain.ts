import { Mat, PROPS } from '../sim/materials';
import { BLOCK_SHIFT, type World } from '../sim/world';

// 4-neighbour offsets, shared by the path and villager code.
export const DX = [1, -1, 0, 0];
export const DZ = [0, 0, 1, -1];

export class Terrain {
  readonly world: World;
  readonly top: Int16Array;
  readonly topMat: Uint8Array;

  constructor(w: World) {
    this.world = w;
    this.top = new Int16Array(w.w * w.d);
    this.topMat = new Uint8Array(w.w * w.d);
    this.refresh();
  }

  // Full rescan. Use after writing world.cells directly.
  refresh(): void {
    const w = this.world;
    for (let z = 0; z < w.d; z++) for (let x = 0; x < w.w; x++) this.scan(x, z);
  }

  // Rescans only the column stacks holding an awake block. Every write through World.set or the sim wakes its block
  // and that flag survives to the end of the next sim step, so after a step every changed column is covered.
  refreshAwake(): void {
    const w = this.world;
    const layer = w.bw * w.bd;
    for (let bz = 0; bz < w.bd; bz++)
      for (let bx = 0; bx < w.bw; bx++) {
        let any = false;
        for (let by = 0; by < w.bh && !any; by++) any = w.awake[bx + bz * w.bw + by * layer] === 1;
        if (!any) continue;
        const x1 = Math.min(w.w, (bx + 1) << BLOCK_SHIFT);
        const z1 = Math.min(w.d, (bz + 1) << BLOCK_SHIFT);
        for (let z = bz << BLOCK_SHIFT; z < z1; z++) for (let x = bx << BLOCK_SHIFT; x < x1; x++) this.scan(x, z);
      }
  }

  private scan(x: number, z: number): void {
    const w = this.world;
    let y = w.h - 1;
    while (y >= 0 && isGasOrAir(w.cells[w.idx(x, y, z)])) y--;
    const col = x + z * w.w;
    if (y < 0) {
      this.top[col] = 0;
      this.topMat[col] = Mat.ROCK;
    } else {
      this.top[col] = y + 1;
      this.topMat[col] = w.cells[w.idx(x, y, z)];
    }
  }

  walkable(x: number, z: number): boolean {
    const w = this.world;
    if (x < 0 || z < 0 || x >= w.w || z >= w.d) return false;
    const col = x + z * w.w;
    const phase = PROPS[this.topMat[col]].phase;
    if (phase !== 'static' && phase !== 'powder') return false;
    const y = this.top[col];
    return isClear(w, x, y, z) && isClear(w, x, y + 1, z);
  }

  canStep(x0: number, z0: number, x1: number, z1: number): boolean {
    if (Math.abs(x0 - x1) + Math.abs(z0 - z1) !== 1) return false;
    if (!this.walkable(x0, z0) || !this.walkable(x1, z1)) return false;
    const w = this.world;
    const d = this.top[x0 + z0 * w.w] - this.top[x1 + z1 * w.w];
    return Math.abs(d) <= 1;
  }
}

function isGasOrAir(m: number): boolean {
  return m === Mat.AIR || PROPS[m].phase === 'gas';
}

function isClear(w: World, x: number, y: number, z: number): boolean {
  return y >= w.h || w.cells[w.idx(x, y, z)] === Mat.AIR;
}
