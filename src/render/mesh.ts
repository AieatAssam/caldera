import { Mat, PROPS } from '../sim/materials';
import type { World } from '../sim/world';
import type { Building } from '../game/game';
import { COLOR, EMISSIVE, GRASS, isTranslucent } from './palette';
import { CORNERS, DERIVED_NORMAL, Geometry } from './geometry';
import { emitHouse } from './houses';

export { VERTEX_BYTES } from './geometry';

const REGION = 16;
const DX = [1, -1, 0, 0, 0, 0];
const DY = [0, 0, 1, -1, 0, 0];
const DZ = [0, 0, 0, 0, 1, -1];
const EMPTY = new Uint8Array(0);
const LIQUID_TOP = 0.85; // exposed liquid surfaces sit this far up their cell
const AO_STEP = 0.07; // darkening per taller neighbouring column at a top corner
const AO_MIN = 0.8;
const EPS = 1e-6;

// Tops of these materials slope to the corner averages; WATER, LAVA and OIL keep flat, lowered tops.
const SLOPED = new Uint8Array(256);
for (const m of [Mat.SOIL, Mat.SAND, Mat.ROCK, Mat.ASH, Mat.GRAVEL, Mat.MUD, Mat.ICE, Mat.OBSIDIAN]) SLOPED[m] = 1;
const LIQUID = new Uint8Array(256);
for (const m of [Mat.WATER, Mat.LAVA, Mat.OIL]) LIQUID[m] = 1;
// Per material: 1 when it is a surface for heights (not air, not gas), 1 when it is translucent.
const SURFACE = new Uint8Array(256);
const TRANSLUCENT = new Uint8Array(256);
for (let m = 0; m < 256; m++) {
  SURFACE[m] = m !== Mat.AIR && m < PROPS.length && PROPS[m].phase !== 'gas' ? 1 : 0;
  TRANSLUCENT[m] = m < COLOR.length && isTranslucent(m) ? 1 : 0;
}

export interface RegionMesh {
  opaque: Uint8Array; // vertex bytes
  translucent: Uint8Array;
}

// What the geometry depends on beyond the cells: hidden WOOD of standing buildings, and each column's surface.
// surf[c] is the top y + 1 of the highest cell that is a surface and not hidden; 0 for an empty column.
export interface MeshScene {
  readonly w: World;
  readonly buildings: readonly Building[];
  readonly hidden: Uint8Array; // 1 = WOOD cell of a standing building: not drawn, the house stands in its place
  readonly surf: Int16Array;
}

export function refreshScene(s: MeshScene): void {
  const { w, hidden, surf } = s;
  hidden.fill(0);
  for (const b of s.buildings) if (!b.destroyed) for (const i of b.cells) hidden[i] = 1;
  const layer = w.w * w.d;
  const cells = w.cells;
  for (let col = 0; col < layer; col++) {
    let i = col + (w.h - 1) * layer;
    let y = w.h - 1;
    while (y >= 0 && (SURFACE[cells[i]] === 0 || hidden[i] === 1)) {
      i -= layer;
      y--;
    }
    surf[col] = y + 1;
  }
}

export function sceneOf(w: World, buildings: readonly Building[] = []): MeshScene {
  const s: MeshScene = { w, buildings, hidden: new Uint8Array(w.cells.length), surf: new Int16Array(w.w * w.d) };
  refreshScene(s);
  return s;
}

const opaqueSink = new Geometry();
const translucentSink = new Geometry();

// Meshes regions of one world. Hot loops read plain fields and tables only; nothing is allocated per face.
class Mesher {
  private readonly cells: Uint8Array;
  private readonly meta: Uint8Array;
  private readonly hidden: Uint8Array;
  private readonly surf: Int16Array;
  private readonly buildings: readonly Building[];
  private readonly W: number;
  private readonly D: number;
  private readonly H: number;
  private readonly layer: number;
  private readonly corners = new Float64Array(12);
  private readonly shades = new Float64Array(4);
  private readonly rgba: number[] = [0, 0, 0, 0];
  private readonly grassRgba: number[] = [0, 0, 0, 0];

  constructor(w: World, scene: MeshScene) {
    this.cells = w.cells;
    this.meta = w.meta;
    this.hidden = scene.hidden;
    this.surf = scene.surf;
    this.buildings = scene.buildings;
    this.W = w.w;
    this.D = w.d;
    this.H = w.h;
    this.layer = w.w * w.d;
  }

  // Absolute height of the top of column (x,z) at corner (cx,cz) of layer L. The four columns around the corner
  // average their effective heights: a column whose surface is at L counts as L, anything else as L+1, so a one-high
  // step becomes a ramp and a cliff of two or more stays vertical. Liquids stay flat and drop when exposed.
  private cornerTop(x: number, L: number, z: number, cx: number, cz: number): number {
    const { W, D, surf } = this;
    if (surf[x + z * W] !== L + 1) return L + 1;
    const m = this.cells[x + z * W + L * this.layer];
    if (LIQUID[m] === 1 && (L + 1 >= this.H || this.cells[x + z * W + (L + 1) * this.layer] === Mat.AIR)) return L + LIQUID_TOP;
    if (SLOPED[m] === 0) return L + 1;
    const px = x + cx;
    const pz = z + cz;
    let sum = 0;
    let n = 0;
    for (let qz = pz - 1; qz <= pz; qz++) {
      if (qz < 0 || qz >= D) continue;
      for (let qx = px - 1; qx <= px; qx++) {
        if (qx < 0 || qx >= W) continue;
        sum += surf[qx + qz * W] === L ? L : L + 1;
        n++;
      }
    }
    const avg = sum / n;
    return avg < L ? L : avg > L + 1 ? L + 1 : avg;
  }

  // Darkening for a top corner in a concave corner: one step per taller neighbouring column.
  private cornerShade(x: number, L: number, z: number, cx: number, cz: number): number {
    const { W, D, surf } = this;
    const px = x + cx;
    const pz = z + cz;
    let taller = 0;
    for (let qz = pz - 1; qz <= pz; qz++) {
      if (qz < 0 || qz >= D) continue;
      for (let qx = px - 1; qx <= px; qx++) {
        if (qx < 0 || qx >= W || (qx === x && qz === z)) continue;
        if (surf[qx + qz * W] > L + 1) taller++;
      }
    }
    return Math.max(AO_MIN, 1 - AO_STEP * taller);
  }

  // Emits one face of the cell (x,y,z) of material m. special: a side whose lowest edge drops to the neighbour's top,
  // which lies at the base of this layer and may sag below it.
  private face(out: Geometry, f: number, x: number, y: number, z: number, meta: number, m: number, grass: boolean, special: boolean): void {
    const k = CORNERS[f];
    const corners = this.corners;
    for (let v = 0; v < 4; v++) {
      const ox = k[v * 3];
      const oy = k[v * 3 + 1];
      const oz = k[v * 3 + 2];
      let h: number;
      if (oy === 1) h = this.cornerTop(x, y, z, ox, oz);
      else if (special) h = this.cornerTop(x + DX[f], y - 1, z + DZ[f], ox - DX[f], oz - DZ[f]);
      else h = y;
      corners[v * 3] = x + ox;
      corners[v * 3 + 1] = h;
      corners[v * 3 + 2] = z + oz;
    }
    let normal = f;
    let shade: Float64Array | null = null;
    if (f === 2) {
      const h0 = corners[1];
      const flat = corners[4] === h0 && corners[7] === h0 && corners[10] === h0;
      normal = flat ? 2 : DERIVED_NORMAL;
      const top = CORNERS[2];
      for (let v = 0; v < 4; v++) this.shades[v] = this.cornerShade(x, y, z, top[v * 3], top[v * 3 + 2]);
      shade = this.shades;
    }
    const e = (m === Mat.WOOD || m === Mat.OIL || m === Mat.LEAF) && meta > 0 ? 160 : EMISSIVE[m];
    out.quad(corners, normal, grass ? this.grassRgba : this.rgba, e, shade);
  }

  // A side face of an opaque cell against an opaque neighbour is drawn only when that neighbour's top is lower at one
  // of the shared corners, so the step between two sloped tops is closed from the higher side.
  private stepLower(f: number, x: number, y: number, z: number): boolean {
    const k = CORNERS[f];
    for (let v = 0; v < 4; v++) {
      if (k[v * 3 + 1] !== 1) continue;
      const ox = k[v * 3];
      const oz = k[v * 3 + 2];
      const own = this.cornerTop(x, y, z, ox, oz);
      const there = this.cornerTop(x + DX[f], y, z + DZ[f], ox - DX[f], oz - DZ[f]);
      if (there < own - EPS) return true;
    }
    return false;
  }

  region(rx: number, ry: number, rz: number): RegionMesh {
    opaqueSink.n = 0;
    translucentSink.n = 0;
    const { W, D, H, layer, cells, meta, hidden, surf } = this;
    const x0 = rx * REGION;
    const y0 = ry * REGION;
    const z0 = rz * REGION;
    const x1 = Math.min(x0 + REGION, W);
    const y1 = Math.min(y0 + REGION, H);
    const z1 = Math.min(z0 + REGION, D);
    for (let y = y0; y < y1; y++)
      for (let z = z0; z < z1; z++)
        for (let x = x0; x < x1; x++) {
          const i = x + z * W + y * layer;
          const m = cells[i];
          if (m === Mat.AIR || hidden[i] === 1) continue;
          const trans = TRANSLUCENT[m] === 1;
          const out = trans ? translucentSink : opaqueSink;
          const jit = jitter(x, y, z);
          const rgb = COLOR[m];
          this.rgba[0] = Math.round(rgb[0] * jit);
          this.rgba[1] = Math.round(rgb[1] * jit);
          this.rgba[2] = Math.round(rgb[2] * jit);
          this.rgba[3] = rgb[3];
          for (let f = 0; f < 6; f++) {
            const cx = x + DX[f];
            const cy = y + DY[f];
            const cz = z + DZ[f];
            // Out of the world reads as AIR, except below y=0 which is ROCK so the underside is never drawn.
            const inside = cx >= 0 && cy >= 0 && cz >= 0 && cx < W && cy < H && cz < D;
            const j = inside ? cx + cz * W + cy * layer : -1;
            const nb = cy < 0 ? Mat.ROCK : inside ? cells[j] : Mat.AIR;
            if (nb === Mat.AIR || (!trans && TRANSLUCENT[nb] === 1)) {
              // Translucent faces only show against air; opaque faces show against air or translucent.
              const grass = f === 2 && m === Mat.SOIL && nb === Mat.AIR;
              if (grass) {
                this.grassRgba[0] = Math.round(GRASS[0] * jit);
                this.grassRgba[1] = Math.round(GRASS[1] * jit);
                this.grassRgba[2] = Math.round(GRASS[2] * jit);
                this.grassRgba[3] = rgb[3];
              }
              const side = f !== 2 && f !== 3;
              const special = side && inside && cy === y && surf[cx + cz * W] === y;
              this.face(out, f, x, y, z, meta[i], m, grass, special);
              continue;
            }
            // Opaque cell against an opaque neighbour: only a step down on that side needs its own face.
            if (trans || f === 2 || f === 3 || !inside || hidden[j] === 1 || surf[cx + cz * W] !== y + 1) continue;
            if (this.stepLower(f, x, y, z)) this.face(out, f, x, y, z, meta[i], m, false, false);
          }
        }
    for (let k = 0; k < this.buildings.length; k++) {
      const b = this.buildings[k];
      if (b.destroyed) continue;
      if (Math.floor(b.def.x / REGION) === rx && Math.floor(b.floor / REGION) === ry && Math.floor(b.def.z / REGION) === rz)
        emitHouse(opaqueSink, b, k);
    }
    return { opaque: opaqueSink.bytes(), translucent: translucentSink.bytes() };
  }
}

function jitter(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return 0.9 + 0.1 * ((h >>> 0) / 4294967296); // [0.90, 1.0)
}

export function meshRegion(w: World, rx: number, ry: number, rz: number, scene: MeshScene = sceneOf(w)): RegionMesh {
  return new Mesher(w, scene).region(rx, ry, rz);
}

// Chunk cubes (falling material) are flat-shaded cubes of their material, drawn opaque.
export function meshChunks(w: World): Uint8Array {
  const g = new Geometry();
  const corners = new Float64Array(12);
  for (const chunk of w.chunks)
    for (let k = 0; k < chunk.cells.length; k++) {
      const c = chunk.cells[k];
      const x = c % w.w;
      const z = Math.floor(c / w.w) % w.d;
      const y = Math.floor(c / (w.w * w.d));
      for (let f = 0; f < 6; f++) {
        for (let v = 0; v < 4; v++) {
          corners[v * 3] = x + CORNERS[f][v * 3];
          corners[v * 3 + 1] = y + CORNERS[f][v * 3 + 1];
          corners[v * 3 + 2] = z + CORNERS[f][v * 3 + 2];
        }
        g.quad(corners, f, COLOR[chunk.mats[k]], 0);
      }
    }
  return g.bytes();
}

export class WorldMesher {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly meshes: RegionMesh[];
  private readonly w: World;
  private readonly scene: MeshScene;
  private prevCells: Uint8Array;
  private prevMeta: Uint8Array;
  private prevDestroyed: Uint8Array;
  private primed = false;

  constructor(w: World, buildings: readonly Building[] = []) {
    this.w = w;
    this.nx = Math.ceil(w.w / REGION);
    this.ny = Math.ceil(w.h / REGION);
    this.nz = Math.ceil(w.d / REGION);
    this.meshes = Array.from({ length: this.nx * this.ny * this.nz }, () => ({
      opaque: EMPTY,
      translucent: EMPTY,
    }));
    this.scene = sceneOf(w, buildings);
    this.prevCells = new Uint8Array(w.cells);
    this.prevMeta = new Uint8Array(w.meta);
    this.prevDestroyed = Uint8Array.from(buildings, (b) => (b.destroyed ? 1 : 0));
  }

  private regionOf(x: number, y: number, z: number): number {
    return Math.floor(x / REGION) + Math.floor(z / REGION) * this.nx + Math.floor(y / REGION) * this.nx * this.nz;
  }

  // Marks every region whose geometry can depend on cell i: its own, and the columns one step away, two layers down
  // and one up (corner heights and step faces read those).
  private markAround(dirty: Uint8Array, i: number): void {
    const { w } = this;
    const x = i % w.w;
    const z = Math.floor(i / w.w) % w.d;
    const y = Math.floor(i / (w.w * w.d));
    const rx1 = Math.floor(Math.min(w.w - 1, x + 1) / REGION);
    const rz1 = Math.floor(Math.min(w.d - 1, z + 1) / REGION);
    const ry1 = Math.floor(Math.min(w.h - 1, y + 1) / REGION);
    for (let ry = Math.floor(Math.max(0, y - 2) / REGION); ry <= ry1; ry++)
      for (let rz = Math.floor(Math.max(0, z - 1) / REGION); rz <= rz1; rz++)
        for (let rx = Math.floor(Math.max(0, x - 1) / REGION); rx <= rx1; rx++)
          dirty[rx + rz * this.nx + ry * this.nx * this.nz] = 1;
  }

  // Re-mesh every region that changed since the last call; returns their indices.
  update(): number[] {
    const { w, scene } = this;
    const dirty = new Uint8Array(this.meshes.length);
    let stale = !this.primed;
    if (!this.primed) {
      dirty.fill(1);
    } else {
      // ponytail: full-array diff per frame; have the sim report dirty regions if worlds grow past ~500k cells
      for (let i = 0; i < w.cells.length; i++) {
        if (w.cells[i] === this.prevCells[i] && w.meta[i] === this.prevMeta[i]) continue;
        this.markAround(dirty, i);
        stale = true;
      }
      scene.buildings.forEach((b, k) => {
        const d = b.destroyed ? 1 : 0;
        if (d === this.prevDestroyed[k]) return;
        for (const i of b.cells) this.markAround(dirty, i);
        dirty[this.regionOf(b.def.x, b.floor, b.def.z)] = 1;
        this.prevDestroyed[k] = d;
        stale = true;
      });
    }
    this.prevCells.set(w.cells);
    this.prevMeta.set(w.meta);
    this.primed = true;
    if (stale) refreshScene(scene);

    const changed: number[] = [];
    const mesher = new Mesher(w, scene);
    for (let r = 0; r < dirty.length; r++) {
      if (!dirty[r]) continue;
      const rx = r % this.nx;
      const rz = Math.floor(r / this.nx) % this.nz;
      const ry = Math.floor(r / (this.nx * this.nz));
      this.meshes[r] = mesher.region(rx, ry, rz);
      changed.push(r);
    }
    return changed;
  }
}
