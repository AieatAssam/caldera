import { Mat } from '../sim/materials';
import type { Game } from './game';

// Pyroclastic density currents and the lateral blast as a game-layer parcel model over the column heightmap
// (RESEARCH-PDC.md 5: a 2D layer over the heightmap, rendered as voxels). Scales: a cell is CELL_M metres; a tick is
// 1/30 s of game time, but current speeds are a design knob (RESEARCH-PDC.md 0), not physical.
//
// Three parcel kinds:
// - DENSE: the block-and-ash basal flow. Moves one column every DENSE_EVERY ticks to its lowest neighbour (it can run
//   up a step no higher than its head e); energy line e += drop - mu * distance (Sheridan 1979, Malin & Sheridan 1982),
//   capped at DENSE_CAP (drag). It stops where e < 0 or nothing is reachable and leaves its hot body as a deposit.
//   mu scales with the collapse volume (Hayashi & Self 1992: H/L falls with volume).
// - SURGE: the dilute ash-cloud surge, a ray from its source. It keeps its heading and crosses a rise dh only if
//   dh <= max(1.5 * SURGE_THICK, SURGE_K * e) (Andrews & Manga 2011 for the 1.5x thickness; the kinetic-head term is
//   our synthesis). e += -dh - SURGE_MU per column. A dense parcel that turns sharply or is blocked sheds a fan of
//   surge rays along its old heading (decoupling at bends, Fujii & Nakada 1999).
// - BLAST: the directed blast, a ray at BLAST_SPEED columns per tick whose top sinks BLAST_LOSS per column from the
//   source; ground taller than the top shadows everything behind it on that ray. Speed falls linearly to 0 at
//   BLAST_RANGE.
// Every painted column records a dynamic pressure 0.5 rho v^2 (with v^2 = 2 g e CELL_M for the head-driven kinds);
// the game kills unsheltered villagers there and damages or destroys buildings by the pressure bands.

export const CELL_M = 4;
const G = 9.81;
export const P_DAMAGE = 3; // kPa: roofs and light timber walls fail (RESEARCH-PDC.md 2.3, design band)
export const P_DESTROY = 15; // kPa: most buildings destroyed (Jenkins et al. 2013: >15 kPa at Merapi)
export const P_TREE = 5; // kPa: trees snapped and laid flat by the blast; beyond it they stand seared

export const DENSE_RHO = 1000; // kg/m3 (RESEARCH-PDC.md 1.1: 500-1500)
export const DENSE_CAP = 8; // cells of head
export const DENSE_MU = 0.8; // at DENSE_REF parcels; compressed relief, a tunable
const DENSE_REF = 40;
const DENSE_VOL_EXP = 0.16; // mu ~ (ref / volume)^exp
export const DENSE_EVERY = 2; // ticks per column
export const DENSE_GAP = 3; // ticks between launched parcels (a pulse train)
export const DENSE_HEAT = 240; // ticks a deposit stays hot before it is ASH
const DECOUPLE_E = 2; // a dense parcel with at least this head sheds a surge when it turns or is blocked
const SURGE_FROM_DENSE = 1.5;

export const SURGE_RHO = 5; // kg/m3 (RESEARCH-PDC.md 1.1: 1-10)
export const SURGE_CAP = 24;
export const SURGE_MU = 0.4;
export const SURGE_THICK = 2; // cells
export const SURGE_K = 0.5;
const SURGE_LIFE = 30; // ticks a cloud cell lasts (it rises meanwhile: co-PDC lift-off)

export const BLAST_RHO = 5;
export const BLAST_V0 = 120; // m/s at the source (Mount St Helens: up to ~100-300 m/s, compressed)
export const BLAST_RANGE = 70; // columns
export const BLAST_TOP = 6; // cells above the source ground
export const BLAST_LOSS = 0.6; // cells of height lost per column
export const BLAST_SPEED = 2;

export const DENSE = 0;
export const SURGE = 1;
export const BLAST = 2;
export const CAUSES = ['pdc', 'surge', 'blast'] as const;

export interface Parcel {
  kind: number;
  x: number;
  z: number;
  ux: number;
  uz: number;
  e: number; // head in cells (dense, surge); the blast's top y at r = 0
  h: number; // ground height at the parcel's column when it arrived (-1 at a dense launch: read it then)
  r: number; // columns travelled
  body: number; // dense: grid index of its hot body cell, -1 none
}

const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export class Currents {
  parcels: Parcel[] = [];
  // Pending dense launches: count left and where they start.
  denseLeft = 0;
  denseMu = DENSE_MU;
  denseHead = 1; // head a launched dense parcel starts with (the collapse height)
  private src = { x: 0, z: 0, ux: 0, uz: 0 };
  // This tick's hits: pressure (kPa) and cause (index into CAUSES) per column, and the columns hit.
  readonly hitP: Float32Array;
  readonly hitCause: Uint8Array;
  readonly hits: number[] = [];

  constructor(w: number, d: number) {
    this.hitP = new Float32Array(w * d);
    this.hitCause = new Uint8Array(w * d);
  }

  get active(): boolean {
    return this.parcels.length > 0 || this.denseLeft > 0;
  }

  // A dome or column collapse: `n` dense parcels from (x, z) heading (ux, uz), DENSE_GAP ticks apart.
  collapse(x: number, z: number, ux: number, uz: number, n: number, head: number): void {
    this.denseLeft = n;
    this.denseHead = Math.min(DENSE_CAP, head);
    this.denseMu = DENSE_MU * Math.pow(DENSE_REF / n, DENSE_VOL_EXP);
    this.src = { x, z, ux, uz };
  }

  // A fan of `n` rays of kind SURGE or BLAST from (x, z), centred on heading angle `a` and `spread` radians either
  // side, starting at height h (default: the ground there).
  fan(g: Game, kind: number, x: number, z: number, a: number, spread: number, n: number, e: number, h = solidTop(g, Math.round(x), Math.round(z))): void {
    for (let k = 0; k < n; k++) {
      const t = n === 1 ? a : a - spread + (2 * spread * k) / (n - 1);
      this.parcels.push({ kind, x, z, ux: Math.cos(t), uz: Math.sin(t), e, h, r: 0, body: -1 });
    }
  }

  hashInto(mix: (n: number) => void): void {
    mix(this.denseLeft);
    mix(this.denseHead);
    mix(this.denseMu);
    for (const p of this.parcels) for (const v of [p.kind, p.x, p.z, p.ux, p.uz, p.e, p.h, p.r, p.body]) mix(v);
  }

  // Advances every parcel one tick; afterwards `hits` lists the columns hit this tick.
  step(g: Game): void {
    for (const c of this.hits) {
      this.hitP[c] = 0;
      this.hitCause[c] = 0;
    }
    this.hits.length = 0;
    if (this.denseLeft > 0 && g.world.tick % DENSE_GAP === 0) {
      this.denseLeft--;
      const s = this.src;
      this.parcels.push({ kind: DENSE, x: s.x, z: s.z, ux: s.ux, uz: s.uz, e: this.denseHead, h: -1, r: 0, body: -1 });
    }
    const keep: Parcel[] = [];
    // Parcels spawned this tick (decoupled surges) are appended and move from the next tick.
    const n = this.parcels.length;
    for (let k = 0; k < n; k++) {
      const p = this.parcels[k];
      const alive = p.kind === DENSE ? this.dense(g, p) : this.ray(g, p);
      if (alive) keep.push(p);
    }
    for (let k = n; k < this.parcels.length; k++) keep.push(this.parcels[k]);
    this.parcels = keep;
  }

  private hit(g: Game, x: number, z: number, p: number, cause: number): void {
    const w = g.world;
    if (x < 0 || z < 0 || x >= w.w || z >= w.d) return;
    const c = x + z * w.w;
    if (this.hitP[c] === 0) this.hits.push(c);
    if (p > this.hitP[c]) {
      this.hitP[c] = p;
      this.hitCause[c] = cause;
    }
  }

  private dense(g: Game, p: Parcel): boolean {
    const w = g.world;
    const pressure = (DENSE_RHO * G * CELL_M * Math.max(p.e, 0.5)) / 1000;
    this.hit(g, p.x, p.z, pressure, DENSE);
    for (const [dx, dz] of DIRS.slice(0, 4)) this.hit(g, p.x + dx, p.z + dz, pressure, DENSE);
    if (w.tick % DENSE_EVERY !== 0) return true;
    // Its own column's ground as it found it (its hot body sits on top and must not count as a drop).
    const h0 = p.h >= 0 ? p.h : solidTop(g, p.x, p.z);
    let best = -1;
    let bestScore = Infinity;
    for (let k = 0; k < 8; k++) {
      const [dx, dz] = DIRS[k];
      const nx = p.x + dx;
      const nz = p.z + dz;
      if (nx < 0 || nz < 0 || nx >= w.w || nz >= w.d) continue;
      if (dx * p.ux + dz * p.uz < 0) continue; // no turning back
      const hn = solidTop(g, nx, nz);
      if (hn - h0 > p.e) continue;
      const score = hn - 0.01 * (dx * p.ux + dz * p.uz) / Math.hypot(dx, dz);
      if (score < bestScore) {
        bestScore = score;
        best = k;
      }
    }
    if (best < 0) return this.stopDense(g, p, true);
    const [dx, dz] = DIRS[best];
    const nx = p.x + dx;
    const nz = p.z + dz;
    const hn = solidTop(g, nx, nz);
    const e = Math.min(DENSE_CAP, p.e + h0 - hn - this.denseMu * Math.hypot(dx, dz));
    if (e < 0) return this.stopDense(g, p, false);
    const turn = (dx * p.ux + dz * p.uz) / (Math.hypot(dx, dz) * (Math.hypot(p.ux, p.uz) || 1));
    if (p.r > 0 && turn < 0.5 && p.e >= DECOUPLE_E)
      this.fan(g, SURGE, p.x, p.z, Math.atan2(p.uz, p.ux), 0.35, 5, Math.min(SURGE_CAP, p.e * SURGE_FROM_DENSE));
    if (p.body >= 0 && w.cells[p.body] === Mat.PDC) w.set(...xyz(g, p.body), Mat.AIR);
    p.body = -1;
    p.ux = dx;
    p.uz = dz;
    p.x = nx;
    p.z = nz;
    p.e = e;
    p.h = hn;
    p.r++;
    const y = g.terrain.top[nx + nz * w.w];
    if (y < w.h && w.get(nx, y, nz) === Mat.AIR) {
      w.set(nx, y, nz, Mat.PDC, DENSE_HEAT);
      p.body = w.idx(nx, y, nz);
    }
    return true;
  }

  // The parcel's body stays as its deposit. A blocked parcel with head left sheds its surge over the obstacle.
  private stopDense(g: Game, p: Parcel, blocked: boolean): boolean {
    if (blocked && p.e >= DECOUPLE_E)
      this.fan(g, SURGE, p.x, p.z, Math.atan2(p.uz, p.ux), 0.35, 5, Math.min(SURGE_CAP, p.e * SURGE_FROM_DENSE));
    return false;
  }

  private ray(g: Game, p: Parcel): boolean {
    const w = g.world;
    const steps = p.kind === BLAST ? BLAST_SPEED : 1;
    for (let s = 0; s < steps; s++) {
      const nx = p.x + p.ux;
      const nz = p.z + p.uz;
      const ix = Math.round(nx);
      const iz = Math.round(nz);
      if (ix < 0 || iz < 0 || ix >= w.w || iz >= w.d) return false;
      const hn = solidTop(g, ix, iz);
      let pressure: number;
      if (p.kind === SURGE) {
        const dh = hn - p.h;
        if (dh > Math.max(1.5 * SURGE_THICK, SURGE_K * p.e)) {
          this.cloud(g, Math.round(p.x), Math.round(p.z), 5); // lift-off plume at the barrier
          return false;
        }
        p.e = Math.min(SURGE_CAP, p.e - dh - SURGE_MU);
        if (p.e <= 0) return false;
        pressure = (SURGE_RHO * G * CELL_M * p.e) / 1000;
      } else {
        if (p.r + 1 >= BLAST_RANGE || hn >= p.e - BLAST_LOSS * (p.r + 1)) return false; // range, or terrain shadow
        const v = BLAST_V0 * (1 - (p.r + 1) / BLAST_RANGE);
        pressure = (0.5 * BLAST_RHO * v * v) / 1000;
      }
      p.x = nx;
      p.z = nz;
      p.h = hn;
      p.r++;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.hit(g, ix + dx, iz + dz, pressure, p.kind);
      this.cloud(g, ix, iz, p.kind === BLAST ? 2 : 3);
      if (p.kind === BLAST && pressure >= P_TREE) flattenTree(g, ix, iz, p.ux, p.uz);
    }
    return true;
  }

  // Cloud cells on the column's top (above trees and roofs), `n` high where the air is free.
  private cloud(g: Game, x: number, z: number, n: number): void {
    const w = g.world;
    const y0 = g.terrain.top[x + z * w.w];
    for (let y = y0; y < Math.min(w.h, y0 + n); y++) if (w.get(x, y, z) === Mat.AIR) w.set(x, y, z, Mat.SURGE, SURGE_LIFE);
  }
}

function xyz(g: Game, i: number): [number, number, number] {
  const w = g.world;
  const x = i % w.w;
  const r = (i - x) / w.w;
  const z = r % w.d;
  return [x, (r - z) / w.d, z];
}

// The column's top under any trees and timber (houses and forest do not stop a current or shadow a blast).
export function solidTop(g: Game, x: number, z: number): number {
  const w = g.world;
  let y = g.terrain.top[x + z * w.w];
  while (y > 0 && (w.get(x, y - 1, z) === Mat.WOOD || w.get(x, y - 1, z) === Mat.LEAF)) y--;
  return y;
}

// Blast blowdown: a tree on (x, z) outside every building and shelter loses its crown and trunk down to a 1-cell
// stump, and its trunk is laid as a log on the ground in the blast direction (the radial blowdown fan of 1980).
function flattenTree(g: Game, x: number, z: number, ux: number, uz: number): void {
  const w = g.world;
  if (g.structureAt(x + z * w.w)) return;
  const ground = solidTop(g, x, z);
  let trunk = 0;
  for (let y = w.h - 1; y > ground; y--) {
    const m = w.get(x, y, z);
    if (m === Mat.LEAF || m === Mat.WOOD) {
      if (m === Mat.WOOD) trunk++;
      w.set(x, y, z, Mat.AIR);
    }
  }
  if (trunk === 0) return;
  for (let k = 1; k <= Math.min(trunk, 4); k++) {
    const lx = Math.round(x + ux * k);
    const lz = Math.round(z + uz * k);
    if (lx < 0 || lz < 0 || lx >= w.w || lz >= w.d || g.structureAt(lx + lz * w.w)) break;
    const y = solidTop(g, lx, lz);
    if (y < w.h && w.get(lx, y, lz) === Mat.AIR) w.set(lx, y, lz, Mat.WOOD);
  }
  g.terrain.rescan(x, z, 4);
}
