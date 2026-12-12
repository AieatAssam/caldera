import { Mat } from '../sim/materials';
import { BLOCK_SHIFT, type World } from '../sim/world';
import type { Building } from '../game/game';
import {
  BURN_EMISSIVE,
  BURN_RGBA,
  burnStep,
  colourOf,
  COLOR,
  DRY_GRASS,
  DRY_GRASS_HEIGHT,
  EMISSIVE,
  GRASS,
  isTranslucent,
  LAVA_EMISSIVE,
  LAVA_RAMP,
  lavaStep,
  SCORCH_KEEP,
  SCORCH_TO,
} from './palette';
import { CORNERS, Geometry, SHADOW_TAG } from './geometry';
import { emitHouse } from './houses';

export { VERTEX_BYTES } from './geometry';

const REGION = 16;
const DX = [1, -1, 0, 0, 0, 0];
const DY = [0, 0, 1, -1, 0, 0];
const DZ = [0, 0, 0, 0, 1, -1];
const SIDES = [0, 1, 4, 5];
const EMPTY = new Uint8Array(0);
const ALL_CORNERS = 15; // Geometry.quad flags: every corner of the face
// Tree blob shadows: an outer and an inner square, as inset from the column edge and alpha.
const SHADOW_RINGS: readonly [number, number][] = [
  [0.12, 90],
  [0.3, 110],
];
const LIQUID_TOP = 0.85; // exposed liquid surfaces sit this far up their cell
const AO_STEP = 0.1; // darkening of a surface corner per column standing higher there (the foot of a cut)
const AO_MIN = 0.7;
// Baked surface light: ambient plus a sun from the viewer's left in the default view (low enough that slopes facing
// it brighten). A level top gets exactly 1, the shaders' value for a top face, so the surface matches cubes and houses.
export const SUN = [-0.4183, 0.717, 0.5577] as const;
const SUN_GAIN = 0.55;
const AMBIENT = 1 - SUN_GAIN * SUN[1];
// Steepness blend: a surface vertex whose normal has y >= CUT_FROM keeps its top colour; at CUT_FULL it is all cut colour.
const CUT_FROM = 0.85;
const CUT_FULL = 0.55;
// Fan vertices: the four corners k = ox + 2*oz, then the column centre. FAN lists them counter-clockwise from above.
const CENTRE = 4;
const FAN = [0, 2, 3, 1];

// Natural ground: its top is a smooth surface. Each lattice corner joins the surrounding ground columns into clusters
// whose heights differ by at most GAP between neighbours in sorted order (the larger GAP of the two materials); a
// cluster shares one corner height, the mean of its tops, and a larger gap is a cut drawn as a vertical wall.
const GROUND = new Uint8Array(256);
const GAP = new Uint8Array(256);
for (const m of [Mat.SOIL, Mat.SAND, Mat.ROCK, Mat.ASH, Mat.GRAVEL, Mat.MUD, Mat.ICE, Mat.OBSIDIAN, Mat.LAVA]) {
  GROUND[m] = 1;
  GAP[m] = 1;
}
// The cone, its flows and the ash and ice dressing it step two a column; steeper drops stay cliffs.
for (const m of [Mat.ROCK, Mat.OBSIDIAN, Mat.ASH, Mat.ICE]) GAP[m] = 2;
// Ground a fire scorches: the soft earth under burnt grass and trees, and the ash that burnt wood leaves.
const SCORCHABLE = new Uint8Array(256);
for (const m of [Mat.SOIL, Mat.SAND, Mat.GRAVEL, Mat.ASH]) SCORCHABLE[m] = 1;
const LIQUID = new Uint8Array(256);
for (const m of [Mat.WATER, Mat.LAVA, Mat.OIL]) LIQUID[m] = 1;
const TRANSLUCENT = new Uint8Array(256);
for (let m = 0; m < COLOR.length; m++) TRANSLUCENT[m] = isTranslucent(m) ? 1 : 0;

export interface RegionMesh {
  opaque: Uint8Array; // vertex bytes
  translucent: Uint8Array;
}

// What the geometry depends on beyond the cells. refreshScene recomputes it over the columns that changed and the
// lattice around them, so any region meshes the same whether fresh or incremental. Cells below a column's ground are
// inside the surface and never drawn; anything above (an overhang, a crust over lava, ash on a canopy) is cubes.
export interface MeshScene {
  readonly w: World;
  readonly buildings: readonly Building[];
  readonly hidden: Uint8Array; // 1 = WOOD cell of a standing building: not drawn, the house stands in its place
  readonly ground: Int16Array; // per column: height of its natural ground, the unbroken run of GROUND cells from y=0
  readonly mat: Uint8Array; // per column: its top ground material
  readonly lavaStep: Uint8Array; // per column: the cooling band (palette.lavaStep) of its top cell when that is lava
  readonly scorch: Uint8Array; // per column: 1 once a fire has burnt over it (kept by WorldMesher; not part of the world's state)
  readonly top: Float32Array; // per column: rgb of its surface (grass on exposed soil)
  readonly cut: Float32Array; // per column: rgb of its walls and steep faces (soil under grass, else its own colour)
  readonly corner: Float32Array; // per column and corner k: the height of its surface there
  readonly centre: Float32Array; // per column: the height of its surface at its centre
  readonly shade: Float32Array; // per column and corner k: darkening at the foot of a cut
  readonly norm: Float32Array; // per column and fan vertex: sum of the area normals of its own fan triangles there
  readonly rgb: Float32Array; // per column and fan vertex (corners, centre): lit surface colour
}

const SCRATCH = { cols: new Int32Array(4), ks: new Int32Array(4), hs: new Float64Array(4), mix: new Float64Array(6) };

// Recomputes the scene for a change in columns x0..x1, z0..z1 (inclusive; the whole world by default). Each stage
// widens the area by what it reads: corners touch the changed columns, normals the columns of those corners, and the
// lit corners the lattice around those columns.
export function refreshScene(s: MeshScene, x0 = 0, z0 = 0, x1 = s.w.w - 1, z1 = s.w.d - 1): void {
  const { w, hidden, ground, mat, top, cut, corner, centre, shade, norm, rgb } = s;
  const { lavaStep: lava, scorch } = s;
  hidden.fill(0);
  for (const b of s.buildings) if (!b.destroyed) for (const i of b.cells) hidden[i] = 1;
  const W = w.w;
  const D = w.d;
  const layer = W * D;
  const cells = w.cells;
  for (let z = z0; z <= z1; z++)
    for (let x = x0; x <= x1; x++) {
      const col = x + z * W;
      let n = 0;
      while (n < w.h && GROUND[cells[col + n * layer]] === 1) n++;
      ground[col] = n;
      const y = n - 1; // the top ground cell
      const i = col + y * layer;
      const m = n === 0 ? Mat.AIR : cells[i];
      mat[col] = m;
      // Ice is one smooth sheet: per-column tint would show as a diamond pattern on its bright surface.
      const jit = m === Mat.ICE ? 1 : jitter(x, y, z);
      const grass = m === Mat.SOIL && (y + 1 >= w.h || LIQUID[cells[i + layer]] === 0);
      lava[col] = m === Mat.LAVA ? lavaStep(w.meta[i]) : 0;
      const c = m === Mat.LAVA ? LAVA_RAMP[lava[col]] : colourOf(m);
      const t = grass ? GRASS : c;
      // Bake broad meadow patches and tilted mineral beds before averaging shared
      // corners. Anchoring them to the world keeps the colour stable across edits.
      const patch = grass ? Math.sin(x * 0.41 + z * 0.17) * Math.cos(z * 0.35 - x * 0.14) : 0;
      const bed = m === Mat.ROCK ? Math.sin(y * 1.38 + 0.17 * x + 0.11 * z + Math.sin(x * 0.39 - z * 0.2)) : 0;
      const char = scorch[col] === 1 && SCORCHABLE[m] === 1;
      for (let ch = 0; ch < 3; ch++) {
        const mineral = bed * (14 - ch * 4);
        const surface = (t[ch] + mineral + patch * (24 - ch * 16)) * jit;
        const wall = (c[ch] + mineral) * jit;
        top[col * 3 + ch] = char ? surface * SCORCH_KEEP + SCORCH_TO[ch] * (1 - SCORCH_KEEP) : surface;
        cut[col * 3 + ch] = char ? wall * SCORCH_KEEP + SCORCH_TO[ch] * (1 - SCORCH_KEEP) : wall;
      }
    }

  // Corner heights: cluster the ground columns around each lattice corner.
  const { cols, ks, hs, mix } = SCRATCH;
  for (let pz = z0; pz <= z1 + 1; pz++)
    for (let px = x0; px <= x1 + 1; px++) {
      const n = gather(W, D, px, pz, cols, ks);
      for (let a = 0; a < n; a++) hs[a] = ground[cols[a]];
      // Insertion sort by height, at most four.
      for (let a = 1; a < n; a++)
        for (let b = a; b > 0 && hs[b] < hs[b - 1]; b--) {
          swap(hs, b);
          swapI(cols, b);
          swapI(ks, b);
        }
      let start = 0;
      for (let a = 1; a <= n; a++) {
        if (a < n && hs[a] - hs[a - 1] <= Math.max(GAP[mat[cols[a]]], GAP[mat[cols[a - 1]]])) continue;
        let sum = 0;
        for (let b = start; b < a; b++) sum += hs[b];
        const mean = sum / (a - start);
        const ao = Math.max(AO_MIN, 1 - AO_STEP * (n - a));
        for (let b = start; b < a; b++) {
          corner[cols[b] * 4 + ks[b]] = mean;
          shade[cols[b] * 4 + ks[b]] = ao;
        }
        start = a;
      }
    }

  // Centres sit at the column's true height. On the cone's materials a column on a slope (not a ridge or a pit along
  // either axis) takes the mean of its corners instead, so rough two-step slopes do not bump once per column.
  // Smooth normals: each fan triangle's area normal is added to its three vertices; a corner shared by a cluster sums
  // over the cluster, so every column draws it with the same colour.
  const cx0 = Math.max(0, x0 - 1);
  const cz0 = Math.max(0, z0 - 1);
  const cx1 = Math.min(W - 1, x1 + 1);
  const cz1 = Math.min(D - 1, z1 + 1);
  for (let z = cz0; z <= cz1; z++)
    for (let x = cx0; x <= cx1; x++) {
      const col = x + z * W;
      let g = ground[col];
      if (GAP[mat[col]] > 1 && !extremum(ground, W, D, x, z)) {
        const c4 = col * 4;
        g = (corner[c4] + corner[c4 + 1] + corner[c4 + 2] + corner[c4 + 3]) / 4;
      }
      centre[col] = g;
      norm.fill(0, col * 15, col * 15 + 15);
      for (let t = 0; t < 4; t++) {
        const ka = FAN[t];
        const kb = FAN[(t + 1) % 4];
        const ax = (ka & 1) - 0.5;
        const az = (ka >> 1) - 0.5;
        const ay = corner[col * 4 + ka] - g;
        const bx = (kb & 1) - 0.5;
        const bz = (kb >> 1) - 0.5;
        const by = corner[col * 4 + kb] - g;
        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;
        add(norm, (col * 5 + ka) * 3, nx, ny, nz);
        add(norm, (col * 5 + kb) * 3, nx, ny, nz);
        add(norm, (col * 5 + CENTRE) * 3, nx, ny, nz);
      }
      const o = (col * 5 + CENTRE) * 3;
      light(rgb, o, norm[o], norm[o + 1], norm[o + 2], top, col * 3, cut, col * 3, 1, 1);
    }
  for (let pz = cz0; pz <= cz1 + 1; pz++)
    for (let px = cx0; px <= cx1 + 1; px++) {
      const n = gather(W, D, px, pz, cols, ks);
      for (let a = 0; a < n; a++) {
        const h = corner[cols[a] * 4 + ks[a]];
        let first = true;
        for (let b = 0; b < a; b++) if (corner[cols[b] * 4 + ks[b]] === h) first = false;
        if (!first) continue;
        // a is the first member of its cluster: sum normals and colours over the cluster, then light it once.
        let nx = 0;
        let ny = 0;
        let nz = 0;
        let members = 0;
        mix.fill(0);
        for (let b = a; b < n; b++) {
          const c = cols[b];
          if (corner[c * 4 + ks[b]] !== h) continue;
          const o = (c * 5 + ks[b]) * 3;
          nx += norm[o];
          ny += norm[o + 1];
          nz += norm[o + 2];
          for (let ch = 0; ch < 3; ch++) {
            mix[ch] += top[c * 3 + ch];
            mix[3 + ch] += cut[c * 3 + ch];
          }
          members++;
        }
        const o0 = (cols[a] * 5 + ks[a]) * 3;
        // A little colour variation per lattice corner keeps large slopes from reading as flat paint.
        const grain = mat[cols[a]] === Mat.ICE ? 1 : 0.5 + 0.5 * jitter(px, 0, pz);
        light(rgb, o0, nx, ny, nz, mix, 0, mix, 3, members, shade[cols[a] * 4 + ks[a]] * grain);
        for (let b = a + 1; b < n; b++) {
          if (corner[cols[b] * 4 + ks[b]] !== h) continue;
          const o = (cols[b] * 5 + ks[b]) * 3;
          rgb[o] = rgb[o0];
          rgb[o + 1] = rgb[o0 + 1];
          rgb[o + 2] = rgb[o0 + 2];
        }
      }
    }
}

// A column higher or lower than both its neighbours along x or along z: a ridge, a pit, a berm or a trench.
function extremum(ground: Int16Array, W: number, D: number, x: number, z: number): boolean {
  if (x === 0 || z === 0 || x === W - 1 || z === D - 1) return false;
  const col = x + z * W;
  const g = ground[col];
  const a = ground[col - 1];
  const b = ground[col + 1];
  const c = ground[col - W];
  const d = ground[col + W];
  return (g > a && g > b) || (g < a && g < b) || (g > c && g > d) || (g < c && g < d);
}

function add(a: Float32Array, o: number, x: number, y: number, z: number): void {
  a[o] += x;
  a[o + 1] += y;
  a[o + 2] += z;
}

// Columns around lattice corner (px,pz) inside the world, with the index k of that corner in each column.
function gather(W: number, D: number, px: number, pz: number, cols: Int32Array, ks: Int32Array): number {
  let n = 0;
  for (let dz = -1; dz <= 0; dz++)
    for (let dx = -1; dx <= 0; dx++) {
      const x = px + dx;
      const z = pz + dz;
      if (x < 0 || z < 0 || x >= W || z >= D) continue;
      cols[n] = x + z * W;
      ks[n] = -dx + 2 * -dz;
      n++;
    }
  return n;
}

function swap(a: Float64Array, b: number): void {
  const t = a[b];
  a[b] = a[b - 1];
  a[b - 1] = t;
}

function swapI(a: Int32Array, b: number): void {
  const t = a[b];
  a[b] = a[b - 1];
  a[b - 1] = t;
}

// Writes the lit colour of a surface vertex with normal n (the shaders light it as a flat top, so this is all its light):
// the top colour blended to the cut colour on steep ground, times the sun and the corner shade. top (at to) and cut (at
// co) are rgb summed over `count` columns.
function light(
  out: Float32Array,
  at: number,
  nx: number,
  ny: number,
  nz: number,
  top: ArrayLike<number>,
  to: number,
  cut: ArrayLike<number>,
  co: number,
  count: number,
  shade: number,
): void {
  const len = Math.hypot(nx, ny, nz);
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;
  const lit = (AMBIENT + SUN_GAIN * Math.max(0, ux * SUN[0] + uy * SUN[1] + uz * SUN[2])) * shade;
  const t = Math.min(1, Math.max(0, (CUT_FROM - uy) / (CUT_FROM - CUT_FULL)));
  for (let ch = 0; ch < 3; ch++) {
    const a = top[to + ch];
    const b = cut[co + ch];
    out[at + ch] = ((a + (b - a) * t) / count) * lit;
  }
}

export function sceneOf(w: World, buildings: readonly Building[] = []): MeshScene {
  const layer = w.w * w.d;
  const s: MeshScene = {
    w,
    buildings,
    hidden: new Uint8Array(w.cells.length),
    ground: new Int16Array(layer),
    mat: new Uint8Array(layer),
    lavaStep: new Uint8Array(layer),
    scorch: new Uint8Array(layer),
    top: new Float32Array(layer * 3),
    cut: new Float32Array(layer * 3),
    corner: new Float32Array(layer * 4),
    centre: new Float32Array(layer),
    shade: new Float32Array(layer * 4),
    norm: new Float32Array(layer * 5 * 3),
    rgb: new Float32Array(layer * 5 * 3),
  };
  refreshScene(s);
  return s;
}

// The region layer that draws a column's surface: the one holding its top ground cell.
function surfaceLayer(ground: number): number {
  return Math.floor(Math.max(0, ground - 1) / REGION);
}

const opaqueSink = new Geometry();
const translucentSink = new Geometry();

// Meshes regions of one world. Hot loops read plain fields and tables only; nothing is allocated per face.
class Mesher {
  private readonly cells: Uint8Array;
  private readonly meta: Uint8Array;
  private readonly hidden: Uint8Array;
  private readonly ground: Int16Array;
  private readonly corner: Float32Array;
  private readonly centre: Float32Array;
  private readonly rgb: Float32Array;
  private readonly cut: Float32Array;
  private readonly mat: Uint8Array;
  private readonly lava: Uint8Array;
  private readonly buildings: readonly Building[];
  private readonly W: number;
  private readonly D: number;
  private readonly H: number;
  private readonly layer: number;
  private readonly corners = new Float64Array(12);
  private readonly colours = new Float64Array(12);
  private readonly rgba: number[] = [0, 0, 0, 0];
  private readonly grassRgba: number[] = [0, 0, 0, 0];

  constructor(w: World, scene: MeshScene) {
    this.cells = w.cells;
    this.meta = w.meta;
    this.hidden = scene.hidden;
    this.ground = scene.ground;
    this.corner = scene.corner;
    this.centre = scene.centre;
    this.rgb = scene.rgb;
    this.cut = scene.cut;
    this.mat = scene.mat;
    this.lava = scene.lavaStep;
    this.buildings = scene.buildings;
    this.W = w.w;
    this.D = w.d;
    this.H = w.h;
    this.layer = w.w * w.d;
  }

  // One fan vertex of column col into slot s of corners/colours.
  private fanVertex(col: number, x: number, z: number, v: number, s: number): void {
    const c = this.corners;
    if (v === CENTRE) {
      c[s * 3] = x + 0.5;
      c[s * 3 + 1] = this.centre[col];
      c[s * 3 + 2] = z + 0.5;
    } else {
      c[s * 3] = x + (v & 1);
      c[s * 3 + 1] = this.corner[col * 4 + v];
      c[s * 3 + 2] = z + (v >> 1);
    }
    const o = (col * 5 + v) * 3;
    this.colours[s * 3] = this.rgb[o];
    this.colours[s * 3 + 1] = this.rgb[o + 1];
    this.colours[s * 3 + 2] = this.rgb[o + 2];
  }

  // The ground surface of a column: a flat quad when level, else a fan of four triangles around its centre; then a wall
  // down each side where the neighbour's surface is lower along that edge.
  private surface(out: Geometry, x: number, z: number): void {
    const { W, D, corner, ground } = this;
    const col = x + z * W;
    const g = ground[col];
    const c4 = col * 4;
    const h0 = corner[c4];
    if (g === 0 && h0 === 0 && corner[c4 + 1] === 0 && corner[c4 + 2] === 0 && corner[c4 + 3] === 0) return;
    const m = this.centre[col];
    // Ground that is lava is a glowing sheet: its surface and walls carry the emissive value. Mud is flagged (matte, creeping).
    const e = this.mat[col] === Mat.LAVA ? LAVA_EMISSIVE[this.lava[col]] : EMISSIVE[this.mat[col]];
    const flags = this.mat[col] === Mat.MUD ? ALL_CORNERS : 0;
    if (h0 === m && corner[c4 + 1] === m && corner[c4 + 2] === m && corner[c4 + 3] === m) {
      for (let s = 0; s < 4; s++) this.fanVertex(col, x, z, FAN[s], s);
      out.quadRgb(this.corners, 2, this.colours, 255, e, flags);
    } else {
      this.fanVertex(col, x, z, CENTRE, 0);
      this.fanVertex(col, x, z, FAN[0], 1);
      this.fanVertex(col, x, z, FAN[1], 2);
      this.fanVertex(col, x, z, FAN[2], 3);
      out.quadRgb(this.corners, 2, this.colours, 255, e, flags);
      this.fanVertex(col, x, z, FAN[2], 1);
      this.fanVertex(col, x, z, FAN[3], 2);
      this.fanVertex(col, x, z, FAN[0], 3);
      out.quadRgb(this.corners, 2, this.colours, 255, e, flags);
    }
    const cut = this.cut;
    this.rgba[0] = cut[col * 3];
    this.rgba[1] = cut[col * 3 + 1];
    this.rgba[2] = cut[col * 3 + 2];
    this.rgba[3] = 255;
    for (const f of SIDES) {
      const nx = x + DX[f];
      const nz = z + DZ[f];
      const inside = nx >= 0 && nz >= 0 && nx < W && nz < D;
      const n = nx + nz * W;
      if (inside && ground[n] >= g) continue;
      const k = CORNERS[f];
      let open = false;
      for (let v = 0; v < 4; v++) {
        const ox = k[v * 3];
        const oz = k[v * 3 + 2];
        let h = corner[c4 + ox + 2 * oz];
        if (k[v * 3 + 1] === 0) {
          const below = inside ? corner[n * 4 + (ox - DX[f]) + 2 * (oz - DZ[f])] : 0;
          if (below < h) open = true;
          h = below;
        }
        this.corners[v * 3] = x + ox;
        this.corners[v * 3 + 1] = h;
        this.corners[v * 3 + 2] = z + oz;
      }
      if (open) out.quad(this.corners, f, this.rgba, e, null, flags);
    }
  }

  // Height of column n's surface at the lower of its two corners on the edge it shares with column col across face f.
  private edgeLow(n: number, f: number): number {
    const k = CORNERS[f];
    let low = Infinity;
    for (let v = 0; v < 4; v++) {
      if (k[v * 3 + 1] !== 1) continue;
      const h = this.corner[n * 4 + (k[v * 3] - DX[f]) + 2 * (k[v * 3 + 2] - DZ[f])];
      if (h < low) low = h;
    }
    return low;
  }

  // Emits one face of the cell (x,y,z) of material m. A side of a cell resting on the ground reaches down to the
  // surface where it lies lower, so nothing standing on a slope floats.
  private face(out: Geometry, f: number, x: number, y: number, z: number, e: number, m: number, rgba: readonly number[], liquidTop: number): void {
    const k = CORNERS[f];
    const corners = this.corners;
    const col = x + z * this.W;
    const resting = f !== 2 && f !== 3 && y === this.ground[col];
    for (let v = 0; v < 4; v++) {
      const ox = k[v * 3];
      const oz = k[v * 3 + 2];
      let h = k[v * 3 + 1] === 1 ? y + liquidTop : y;
      if (resting && k[v * 3 + 1] === 0) h = Math.min(y, this.corner[col * 4 + ox + 2 * oz]);
      corners[v * 3] = x + ox;
      corners[v * 3 + 1] = h;
      corners[v * 3 + 2] = z + oz;
    }
    let flags = m === Mat.MUD ? ALL_CORNERS : 0;
    if (m === Mat.WATER && f === 2 && liquidTop === LIQUID_TOP) flags = this.shoreMask(x, y, z);
    out.quad(corners, f, rgba, e, null, flags);
  }

  // Corners of a water top that meet land: corner v is set when a face neighbour along its x or z side is land. Those
  // corners carry the shoreline foam; the flag fades inland.
  private shoreMask(x: number, y: number, z: number): number {
    const k = CORNERS[2];
    let mask = 0;
    for (let v = 0; v < 4; v++) {
      const ox = k[v * 3] ? 1 : -1;
      const oz = k[v * 3 + 2] ? 1 : -1;
      if (this.landAt(x + ox, y, z) || this.landAt(x, y, z + oz)) mask |= 1 << v;
    }
    return mask;
  }

  // Whether column (x, z) is land at the water level y: its natural ground reaches down to within one voxel of y and its
  // first cell above the ground is not water (a neighbouring sea floor is water, not shore). Covers banks, walls and steps.
  private landAt(x: number, y: number, z: number): boolean {
    if (x < 0 || z < 0 || x >= this.W || z >= this.D) return false;
    const col = x + z * this.W;
    const g = this.ground[col];
    return g > 0 && g < this.H && g >= y - 1 && this.cells[col + g * this.layer] !== Mat.WATER;
  }

  // Blob shadow under a tree: a dark translucent square on the ground under its trunk base, lifted off the surface and
  // following the slope (bilinear corner heights). The trunk is the WOOD cell resting on the column's natural ground.
  private trunkShadow(out: Geometry, x: number, z: number): void {
    const col = x + z * this.W;
    const n = this.ground[col];
    if (n >= this.H) return;
    const i = col + n * this.layer;
    if (this.cells[i] !== Mat.WOOD || this.hidden[i] === 1) return;
    const c = this.corner;
    const c4 = col * 4;
    const lift = 0.04;
    for (const [inset, alpha] of SHADOW_RINGS) {
      const lo = inset;
      const hi = 1 - inset;
      const pts = [lo, lo, hi, lo, hi, hi, lo, hi];
      for (let v = 0; v < 4; v++) {
        const u = pts[v * 2];
        const w = pts[v * 2 + 1];
        this.corners[v * 3] = x + u;
        this.corners[v * 3 + 1] =
          (1 - u) * (1 - w) * c[c4] + u * (1 - w) * c[c4 + 1] + (1 - u) * w * c[c4 + 2] + u * w * c[c4 + 3] + lift;
        this.corners[v * 3 + 2] = z + w;
      }
      out.quad(this.corners, SHADOW_TAG, [0, 0, 0, alpha], 0, [0, 1, 0]);
    }
  }

  region(rx: number, ry: number, rz: number): RegionMesh {
    opaqueSink.n = 0;
    translucentSink.n = 0;
    const { W, D, H, layer, cells, meta, hidden, ground } = this;
    const x0 = rx * REGION;
    const y0 = ry * REGION;
    const z0 = rz * REGION;
    const x1 = Math.min(x0 + REGION, W);
    const y1 = Math.min(y0 + REGION, H);
    const z1 = Math.min(z0 + REGION, D);
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const col = x + z * W;
        if (surfaceLayer(ground[col]) === ry) {
          this.surface(opaqueSink, x, z);
          this.trunkShadow(translucentSink, x, z);
        }
        for (let y = Math.max(y0, ground[col]); y < y1; y++) {
          const i = col + y * layer;
          const m = cells[i];
          if (m === Mat.AIR || hidden[i] === 1) continue;
          const trans = TRANSLUCENT[m] === 1;
          const out = trans ? translucentSink : opaqueSink;
          const jit = jitter(x, y, z);
          // Ground-level LEAF on soil or sand is dry grass: a straw slab DRY_GRASS_HEIGHT high.
          const dry = m === Mat.LEAF && y === ground[col] && y > 0 && (cells[i - layer] === Mat.SOIL || cells[i - layer] === Mat.SAND);
          let rgb = dry ? DRY_GRASS : colourOf(m);
          let e = EMISSIVE[m];
          if (m === Mat.LAVA) {
            // Lava takes its colour and heat from its age: white-yellow at the vent, deep red as it crusts.
            const s = lavaStep(meta[i]);
            rgb = LAVA_RAMP[s];
            e = LAVA_EMISSIVE[s];
          } else {
            const b = burnStep(m, meta[i]);
            if (b >= 0) {
              rgb = BURN_RGBA[m][b];
              e = BURN_EMISSIVE[b];
            }
          }
          this.rgba[0] = rgb[0] * jit;
          // A single layer over a bed reads turquoise. Only inspect the direct
          // neighbour below, already covered by incremental mesh invalidation.
          const shallow = m === Mat.WATER && y > 0 && GROUND[cells[i - layer]] === 1;
          this.rgba[1] = (rgb[1] + (shallow ? 55 : 0)) * jit;
          this.rgba[2] = rgb[2] * jit;
          this.rgba[3] = rgb[3];
          const above = y + 1 < H ? cells[i + layer] : Mat.AIR;
          const liquidTop = dry ? DRY_GRASS_HEIGHT : LIQUID[m] === 1 && above === Mat.AIR ? LIQUID_TOP : 1;
          for (let f = 0; f < 6; f++) {
            const cx = x + DX[f];
            const cy = y + DY[f];
            const cz = z + DZ[f];
            // Out of the world reads as AIR, except below y=0 which is ROCK so the underside is never drawn.
            const inside = cx >= 0 && cy >= 0 && cz >= 0 && cx < W && cy < H && cz < D;
            const n = cx + cz * W;
            const nb = cy < 0 ? Mat.ROCK : inside ? cells[n + cy * layer] : Mat.AIR;
            let show: boolean;
            if (inside && f !== 2 && f !== 3 && cy < ground[n]) {
              // Beside the neighbour's ground: shown where that surface lies below this cell's top along the edge.
              show = y + liquidTop > this.edgeLow(n, f);
            } else {
              // Translucent faces only show against air; opaque faces show against air or translucent.
              show = nb === Mat.AIR || (!trans && TRANSLUCENT[nb] === 1);
            }
            if (!show) continue;
            const grass = f === 2 && m === Mat.SOIL && nb === Mat.AIR;
            let paint = this.rgba;
            if (grass) {
              this.grassRgba[0] = GRASS[0] * jit;
              this.grassRgba[1] = GRASS[1] * jit;
              this.grassRgba[2] = GRASS[2] * jit;
              this.grassRgba[3] = rgb[3];
              paint = this.grassRgba;
            }
            this.face(out, f, x, y, z, e, m, paint, liquidTop);
          }
        }
      }
    for (let k = 0; k < this.buildings.length; k++) {
      const b = this.buildings[k];
      if (b.destroyed) continue;
      if (Math.floor(b.def.x / REGION) === rx && Math.floor(b.floor / REGION) === ry && Math.floor(b.def.z / REGION) === rz)
        emitHouse(opaqueSink, b, k, this.footing(b));
    }
    return { opaque: opaqueSink.bytes(), translucent: translucentSink.bytes() };
  }

  // The lowest surface corner under a building's footprint: its plinth reaches down to it.
  private footing(b: Building): number {
    let low = b.floor;
    for (let z = b.def.z; z < b.def.z + b.def.d; z++)
      for (let x = b.def.x; x < b.def.x + b.def.w; x++)
        for (let k = 0; k < 4; k++) low = Math.min(low, this.corner[(x + z * this.W) * 4 + k]);
    return low;
  }
}

// Natural ground height of column col as the cells stand now: the unbroken run of GROUND cells from y=0.
function groundNow(w: World, col: number): number {
  const layer = w.w * w.d;
  let n = 0;
  while (n < w.h && GROUND[w.cells[col + n * layer]] === 1) n++;
  return n;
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
        g.quad(corners, f, colourOf(chunk.mats[k]), 0);
      }
    }
  return g.bytes();
}

// A cell's geometry reads columns up to two away (corner clusters and the normals and walls built on them).
const REACH = 2;
// The cell itself, then its six face neighbours in DX/DY/DZ order.
const NEIGHBOUR_X = [0, ...DX];
const NEIGHBOUR_Y = [0, ...DY];
const NEIGHBOUR_Z = [0, ...DZ];
// How the cell looks beyond its material: 0 plain, else 1 + its lava cooling band or its burn step. Other meta values
// draw the same.
function lookOf(cell: number, meta: number): number {
  return cell === Mat.LAVA ? 1 + lavaStep(meta) : burnStep(cell, meta) + 1;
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
  private readonly dirty: Uint8Array; // regions to re-mesh in the current update (reused)
  private primed = false;
  // Blocks that held lava when last looked at. Lava ages by a bare meta write the world does not flag (reactions.ts),
  // so these are looked at again whenever the sim has ticked.
  private readonly lavaBlocks = new Set<number>();
  private polledTick = -1;
  private readonly changedCols = [0, 0, -1, -1]; // x0, z0, x1, z1 of the columns changed this update; empty when x1 < x0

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
    this.dirty = new Uint8Array(this.meshes.length);
    for (let i = 0; i < w.cells.length; i++) if (w.cells[i] === Mat.LAVA) this.lavaBlocks.add(this.blockOf(i));
  }

  // The world's dirty-block index of cell i (see World.markDirty).
  private blockOf(i: number): number {
    const { w } = this;
    const x = i % w.w;
    const r = (i - x) / w.w;
    const z = r % w.d;
    const y = (r - z) / w.d;
    return (x >> BLOCK_SHIFT) + (z >> BLOCK_SHIFT) * w.bw + (y >> BLOCK_SHIFT) * w.bw * w.bd;
  }

  // Per column: 1 once a fire has burnt over it. The only mesh input that is not a function of the world's cells and meta.
  get scorched(): Uint8Array {
    return this.scene.scorch;
  }

  private regionOf(x: number, y: number, z: number): number {
    return Math.floor(x / REGION) + Math.floor(z / REGION) * this.nx + Math.floor(y / REGION) * this.nx * this.nz;
  }

  // Marks what a change to cell i can alter. Above the column's natural ground the change reaches only the cell and
  // its six neighbours, which draw their faces against it: their regions are dirty and the scene is unchanged. At or
  // below the ground the surface, walls and corner heights of the columns within REACH can move, so every layer over
  // those columns is dirty (a column's surface moves between layers as its ground changes) and the scene is refreshed.
  private markChange(dirty: Uint8Array, i: number): void {
    const { w } = this;
    const x = i % w.w;
    const z = Math.floor(i / w.w) % w.d;
    const y = Math.floor(i / (w.w * w.d));
    if (y > this.scene.ground[x + z * w.w]) {
      for (let k = 0; k < 7; k++) {
        const cx = x + NEIGHBOUR_X[k];
        const cy = y + NEIGHBOUR_Y[k];
        const cz = z + NEIGHBOUR_Z[k];
        if (cx >= 0 && cy >= 0 && cz >= 0 && cx < w.w && cy < w.h && cz < w.d) dirty[this.regionOf(cx, cy, cz)] = 1;
      }
    } else {
      this.markLayers(dirty, x, z);
    }
    this.markHouses(dirty, x, z);
  }

  // The columns within REACH of (x, z) and their surfaces, walls and cubes reach no higher than the tallest natural
  // ground among them (before or after the change), so the layers above it are not dirtied; the scene is refreshed.
  private markLayers(dirty: Uint8Array, x: number, z: number): void {
    const { w } = this;
    this.extendBox(x, z);
    const x0 = Math.max(0, x - REACH);
    const x1 = Math.min(w.w - 1, x + REACH);
    const z0 = Math.max(0, z - REACH);
    const z1 = Math.min(w.d - 1, z + REACH);
    let top = 0;
    for (let cz = z0; cz <= z1; cz++)
      for (let cx = x0; cx <= x1; cx++) top = Math.max(top, this.scene.ground[cx + cz * w.w], groundNow(w, cx + cz * w.w));
    const ryTop = Math.min(this.ny - 1, Math.floor(top / REGION));
    for (let ry = 0; ry <= ryTop; ry++)
      for (let rz = Math.floor(z0 / REGION); rz <= Math.floor(z1 / REGION); rz++)
        for (let rx = Math.floor(x0 / REGION); rx <= Math.floor(x1 / REGION); rx++)
          dirty[rx + rz * this.nx + ry * this.nx * this.nz] = 1;
  }

  // The region of any house whose footing touches column (x, z).
  private markHouses(dirty: Uint8Array, x: number, z: number): void {
    for (const b of this.scene.buildings) {
      const d = b.def;
      if (x >= d.x - 1 && x <= d.x + d.w && z >= d.z - 1 && z <= d.z + d.d) dirty[this.regionOf(d.x, b.floor, d.z)] = 1;
    }
  }

  private extendBox(x: number, z: number): void {
    const box = this.changedCols;
    if (box[2] < box[0]) {
      box[0] = box[2] = x;
      box[1] = box[3] = z;
    } else {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], z);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], z);
    }
  }

  // A cell's meshed output reads its meta only through lookOf: lava's cooling band, and the burn step of WOOD, OIL and
  // LEAF. A burning cell (or fire) also scorches the ground of its column, once, for good.
  private markAndKeep(dirty: Uint8Array, i: number): void {
    const { w } = this;
    const cell = w.cells[i];
    const meta = w.meta[i];
    if (cell !== this.prevCells[i] || lookOf(cell, meta) !== lookOf(this.prevCells[i], this.prevMeta[i])) this.markChange(dirty, i);
    if (cell === Mat.FIRE || burnStep(cell, meta) >= 0) {
      const x = i % w.w;
      const z = Math.floor(i / w.w) % w.d;
      if (this.scene.scorch[x + z * w.w] === 0) {
        this.scene.scorch[x + z * w.w] = 1;
        this.markLayers(dirty, x, z);
      }
    }
    this.prevCells[i] = cell;
    this.prevMeta[i] = meta;
  }

  // Whether every building's destroyed flag matches the last update (buildings are not in the world's cells).
  private buildingsSettled(): boolean {
    const bs = this.scene.buildings;
    for (let k = 0; k < bs.length; k++) if ((bs[k].destroyed ? 1 : 0) !== this.prevDestroyed[k]) return false;
    return true;
  }

  // Diffs every cell of block b against its previous copy, marking the regions of changed cells, and brings the copy up
  // to date. Cells of clean blocks were not written since the last update, so their copy is current.
  private diffBlock(dirty: Uint8Array, b: number): void {
    const { w } = this;
    const layer = w.bw * w.bd;
    const plane = w.w * w.d;
    const x0 = (b % w.bw) << BLOCK_SHIFT;
    const z0 = (Math.floor(b / w.bw) % w.bd) << BLOCK_SHIFT;
    const y0 = Math.floor(b / layer) << BLOCK_SHIFT;
    const x1 = Math.min(x0 + (1 << BLOCK_SHIFT), w.w);
    const z1 = Math.min(z0 + (1 << BLOCK_SHIFT), w.d);
    const y1 = Math.min(y0 + (1 << BLOCK_SHIFT), w.h);
    let lava = false;
    for (let y = y0; y < y1; y++)
      for (let z = z0; z < z1; z++)
        for (let x = x0; x < x1; x++) {
          const i = x + z * w.w + y * plane;
          if (w.cells[i] === Mat.LAVA) lava = true;
          this.markAndKeep(dirty, i);
        }
    if (lava) this.lavaBlocks.add(b);
    else this.lavaBlocks.delete(b);
  }

  private diffDirtyBlocks(dirty: Uint8Array): void {
    const { w } = this;
    if (w.dirtyCount > 0) for (let b = 0; b < w.dirtyBlocks.length; b++) if (w.dirtyBlocks[b] !== 0) this.diffBlock(dirty, b);
    // Lava blocks the world did not flag: only their ageing can have changed.
    if (w.tick !== this.polledTick) for (const b of this.lavaBlocks) if (w.dirtyBlocks[b] === 0) this.diffBlock(dirty, b);
    this.polledTick = w.tick;
  }

  // Re-mesh every region that changed since the last call; returns their indices. The world's dirty signal says which
  // blocks to diff, so an idle call returns at once. This mesher is the signal's single consumer: it clears it.
  update(): number[] {
    const { w, scene } = this;
    if (this.primed && w.dirtyCount === 0 && w.tick === this.polledTick && this.buildingsSettled()) return [];
    const dirty = this.dirty;
    dirty.fill(0);
    const box = this.changedCols;
    box[0] = box[1] = 0;
    box[2] = box[3] = -1;
    this.diffDirtyBlocks(dirty);
    w.clearDirty();
    // The scene was refreshed when constructed: from then on only the changed columns need it.
    if (!this.primed) dirty.fill(1);
    scene.buildings.forEach((b, k) => {
      const d = b.destroyed ? 1 : 0;
      if (d === this.prevDestroyed[k]) return;
      for (const i of b.cells) {
        const x = i % w.w;
        const z = Math.floor(i / w.w) % w.d;
        this.markLayers(dirty, x, z);
        this.markHouses(dirty, x, z);
      }
      dirty[this.regionOf(b.def.x, b.floor, b.def.z)] = 1;
      this.prevDestroyed[k] = d;
    });
    this.primed = true;
    if (box[2] >= box[0]) refreshScene(scene, box[0], box[1], box[2], box[3]);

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
