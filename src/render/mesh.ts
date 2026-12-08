import { Mat } from '../sim/materials';
import type { World } from '../sim/world';
import { COLOR, EMISSIVE, GRASS, isTranslucent } from './palette';

// Vertex: x,y,z (byte 0-2), normal index (3), rgba (4-7), emissive (8), padding (9-11).
export const VERTEX_BYTES = 12;
export const REGION = 16;

export interface RegionMesh {
  opaque: Uint8Array; // vertex bytes
  translucent: Uint8Array;
}

// Face order +x,-x,+y,-y,+z,-z. Each face is two CCW triangles (0,1,2) and (0,2,3) seen from outside.
export const CORNERS: readonly number[][] = [
  [1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1],
  [0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0],
  [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0],
  [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
  [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
  [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0],
];
export const TRI = [0, 1, 2, 0, 2, 3];
const DX = [1, -1, 0, 0, 0, 0];
const DY = [0, 0, 1, -1, 0, 0];
const DZ = [0, 0, 0, 0, 1, -1];
const EMPTY = new Uint8Array(0);

function jitter(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return 0.9 + 0.1 * ((h >>> 0) / 4294967296); // [0.90, 1.0)
}

// Growable scratch buffer; callers reset n and take bytes() once per mesh.
class Sink {
  private out = new Uint8Array(1 << 16);
  n = 0;

  quad(x: number, y: number, z: number, face: number, m: number, meta: number, grass = false): void {
    if (this.n + 6 * VERTEX_BYTES > this.out.length) {
      const grown = new Uint8Array(this.out.length * 2);
      grown.set(this.out);
      this.out = grown;
    }
    const c = COLOR[m];
    const rgb = grass ? GRASS : c;
    const j = jitter(x, y, z);
    const r = Math.round(rgb[0] * j);
    const g = Math.round(rgb[1] * j);
    const b = Math.round(rgb[2] * j);
    const e = (m === Mat.WOOD || m === Mat.OIL || m === Mat.LEAF) && meta > 0 ? 160 : EMISSIVE[m];
    const corners = CORNERS[face];
    const out = this.out;
    let o = this.n;
    for (const k of TRI) {
      const p = k * 3;
      out[o] = x + corners[p];
      out[o + 1] = y + corners[p + 1];
      out[o + 2] = z + corners[p + 2];
      out[o + 3] = face;
      out[o + 4] = r;
      out[o + 5] = g;
      out[o + 6] = b;
      out[o + 7] = c[3];
      out[o + 8] = e;
      out[o + 9] = 0;
      out[o + 10] = 0;
      out[o + 11] = 0;
      o += VERTEX_BYTES;
    }
    this.n = o;
  }

  bytes(): Uint8Array {
    return this.out.slice(0, this.n);
  }
}

const opaqueSink = new Sink();
const translucentSink = new Sink();

// Out of the world reads as AIR, except below y=0 which is solid so the underside is never drawn.
function neighbour(w: World, x: number, y: number, z: number): number {
  if (y < 0) return Mat.ROCK;
  if (!w.inBounds(x, y, z)) return Mat.AIR;
  return w.cells[w.idx(x, y, z)];
}

export function meshRegion(w: World, rx: number, ry: number, rz: number): RegionMesh {
  opaqueSink.n = 0;
  translucentSink.n = 0;
  const x0 = rx * REGION;
  const y0 = ry * REGION;
  const z0 = rz * REGION;
  const x1 = Math.min(x0 + REGION, w.w);
  const y1 = Math.min(y0 + REGION, w.h);
  const z1 = Math.min(z0 + REGION, w.d);
  for (let y = y0; y < y1; y++)
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const i = w.idx(x, y, z);
        const m = w.cells[i];
        if (m === Mat.AIR) continue;
        const trans = isTranslucent(m);
        const sink = trans ? translucentSink : opaqueSink;
        for (let f = 0; f < 6; f++) {
          const nb = neighbour(w, x + DX[f], y + DY[f], z + DZ[f]);
          // Translucent faces only show against air; opaque faces show against air or translucent.
          const open = nb === Mat.AIR || (!trans && isTranslucent(nb));
          // Exposed SOIL shows grass on its top face only.
          if (open) sink.quad(x, y, z, f, m, w.meta[i], f === 2 && m === Mat.SOIL && nb === Mat.AIR);
        }
      }
  return { opaque: opaqueSink.bytes(), translucent: translucentSink.bytes() };
}

export function meshChunks(w: World): Uint8Array {
  opaqueSink.n = 0;
  for (const chunk of w.chunks)
    for (let k = 0; k < chunk.cells.length; k++) {
      const g = chunk.cells[k];
      const x = g % w.w;
      const z = Math.floor(g / w.w) % w.d;
      const y = Math.floor(g / (w.w * w.d));
      for (let f = 0; f < 6; f++) opaqueSink.quad(x, y, z, f, chunk.mats[k], 0);
    }
  return opaqueSink.bytes();
}

export class WorldMesher {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly meshes: RegionMesh[];
  private readonly w: World;
  private prevCells: Uint8Array;
  private prevMeta: Uint8Array;
  private primed = false;

  constructor(w: World) {
    this.w = w;
    this.nx = Math.ceil(w.w / REGION);
    this.ny = Math.ceil(w.h / REGION);
    this.nz = Math.ceil(w.d / REGION);
    this.meshes = Array.from({ length: this.nx * this.ny * this.nz }, () => ({
      opaque: EMPTY,
      translucent: EMPTY,
    }));
    this.prevCells = new Uint8Array(w.cells);
    this.prevMeta = new Uint8Array(w.meta);
  }

  private regionOf(x: number, y: number, z: number): number {
    return Math.floor(x / REGION) + Math.floor(z / REGION) * this.nx + Math.floor(y / REGION) * this.nx * this.nz;
  }

  // Re-mesh every region that changed since the last call; returns their indices.
  update(): number[] {
    const { w } = this;
    const dirty = new Uint8Array(this.meshes.length);
    if (!this.primed) {
      dirty.fill(1);
    } else {
      // ponytail: full-array diff per frame; have the sim report dirty regions if worlds grow past ~500k cells
      for (let i = 0; i < w.cells.length; i++) {
        if (w.cells[i] === this.prevCells[i] && w.meta[i] === this.prevMeta[i]) continue;
        const x = i % w.w;
        const z = Math.floor(i / w.w) % w.d;
        const y = Math.floor(i / (w.w * w.d));
        // The cell's own region plus the regions across each face (their faces may change).
        dirty[this.regionOf(x, y, z)] = 1;
        for (let f = 0; f < 6; f++) {
          const nx = x + DX[f];
          const ny = y + DY[f];
          const nz = z + DZ[f];
          if (w.inBounds(nx, ny, nz)) dirty[this.regionOf(nx, ny, nz)] = 1;
        }
      }
    }
    this.prevCells.set(w.cells);
    this.prevMeta.set(w.meta);
    this.primed = true;

    const changed: number[] = [];
    for (let r = 0; r < dirty.length; r++) {
      if (!dirty[r]) continue;
      const rx = r % this.nx;
      const rz = Math.floor(r / this.nx) % this.nz;
      const ry = Math.floor(r / (this.nx * this.nz));
      this.meshes[r] = meshRegion(w, rx, ry, rz);
      changed.push(r);
    }
    return changed;
  }
}
