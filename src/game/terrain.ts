import { Mat, PROPS } from '../sim/materials';
import { BLOCK_SHIFT, type World } from '../sim/world';

// 4-neighbour offsets, shared by the path and villager code.
export const DX = [1, -1, 0, 0];
export const DZ = [0, 0, 1, -1];

export class Terrain {
  readonly world: World;
  readonly top: Int16Array;
  readonly topMat: Uint8Array;
  // Bumped whenever a column's top or top material changes: a walkability revision that searches compare against.
  revision = 0;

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

  // Rescans the columns within Chebyshev radius r of (x, z) (r = 0 is one column). Called after every discrete world
  // edit made between sim steps, so the next actor sees the column as it is now.
  rescan(x: number, z: number, r = 0): void {
    const w = this.world;
    for (let zz = Math.max(0, z - r); zz <= Math.min(w.d - 1, z + r); zz++)
      for (let xx = Math.max(0, x - r); xx <= Math.min(w.w - 1, x + r); xx++) this.scan(xx, zz);
  }

  // Rescans only the column stacks holding an awake block. Every write through World.set or the sim wakes its block
  // and that flag survives to the end of the next sim step, so after a step every changed column is covered.
  // A column whose top lies above the highest awake block is unchanged (nothing above that block changed), unless it is
  // LEAF (the canopy rule below depends on the cell under the run), and the others only need scanning down from that
  // block's top.
  refreshAwake(): void {
    const w = this.world;
    const layer = w.bw * w.bd;
    for (let bz = 0; bz < w.bd; bz++)
      for (let bx = 0; bx < w.bw; bx++) {
        let by = w.bh - 1;
        while (by >= 0 && w.awake[bx + bz * w.bw + by * layer] !== 1) by--;
        if (by < 0) continue;
        const yTop = Math.min(w.h, (by + 1) << BLOCK_SHIFT) - 1;
        const x1 = Math.min(w.w, (bx + 1) << BLOCK_SHIFT);
        const z1 = Math.min(w.d, (bz + 1) << BLOCK_SHIFT);
        for (let z = bz << BLOCK_SHIFT; z < z1; z++)
          for (let x = bx << BLOCK_SHIFT; x < x1; x++) {
            const col = x + z * w.w;
            // A canopy resting on the scan start may stop being overhead, so that column is scanned whole.
            const canopy = yTop + 1 < w.h && w.cells[w.idx(x, yTop + 1, z)] === Mat.LEAF;
            if (this.top[col] <= yTop + 1) this.scan(x, z, canopy ? w.h - 1 : yTop);
            else if (this.topMat[col] === Mat.LEAF) this.scan(x, z);
          }
      }
  }

  // The column's top is its highest cell that is not gas or air, skipping canopy: a run of LEAF with air or gas under
  // it is overhead, so villagers walk (and earthworks build) on the ground beneath a tree crown.
  private scan(x: number, z: number, from = this.world.h - 1): void {
    const w = this.world;
    let y = from;
    for (;;) {
      while (y >= 0 && isGasOrAir(w.cells[w.idx(x, y, z)])) y--;
      let k = y;
      while (k >= 0 && w.cells[w.idx(x, k, z)] === Mat.LEAF) k--;
      if (k === y || k < 0 || !isGasOrAir(w.cells[w.idx(x, k, z)])) break;
      y = k;
    }
    const col = x + z * w.w;
    const top = y < 0 ? 0 : y + 1;
    const mat = y < 0 ? Mat.ROCK : w.cells[w.idx(x, y, z)];
    if (top !== this.top[col] || mat !== this.topMat[col]) this.revision++;
    this.top[col] = top;
    this.topMat[col] = mat;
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
