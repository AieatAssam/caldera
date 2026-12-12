import { Mat } from '../sim/materials';
import { Rng } from '../sim/rng';
import type { World } from '../sim/world';
import { VERTEX_BYTES } from './mesh';
import { FLAME_POINT, SMOKE_POINT } from './geometry';
import { LAVA_CRUST } from '../sim/reactions';

// Cosmetic voxel smoke and flames. Reads the world only and draws from its own RNG, so the sim's stream and hash are
// untouched. Both are sent as point vertices (see geometry.ts) that the renderer draws as camera-facing squares.
// ponytail: uniform sampling of the whole grid; hot cells are sparse, so this is many cheap samples. Scan hot cells from the sim if this shows up in profiles.
const SAMPLES_PER_TICK = 6000;
const SPAWN_LAVA = 0.5;
const SPAWN_BURNING = 0.5;
const FLAME_SHARE = 0.45; // share of burning-cell spawns that are short flames rather than a dark plume
const EMBER_SHARE = 0.1; // share of burning-cell spawns that are drifting sparks
const LAVA_EMBER_SHARE = 0.08; // share of spawns over lava still runny (not crusted) that are sparks
const RISE_EVERY = 3; // ticks per cell
const EMBER_RISE_EVERY = 2;
const EMBER_WIND_ONE_IN = 2; // sparks lean east more than smoke does
const EMBER_LIFE_MIN = 22;
const EMBER_LIFE_SPAN = 21; // sparks live 22..42 ticks
const MAX_EMBERS = 300;
const BURST_FLAMES = 5; // a villager lost to fire or lava: a short burst of flames, sparks and sooty smoke
const BURST_EMBERS = 4;
const BURST_SMOKE = 4;
const BURST_FLAME_LIFE = 22; // longer than a flame in a fire, so the burst reads for about a second
const WIND_DRIFT_ONE_IN = 4; // rise steps that drift east: one wind, so plumes lean the same way
const LIFE_MIN = 40;
const LIFE_SPAN = 51; // lives 40..90 ticks
const FLAME_MIN = 10;
const FLAME_SPAN = 8; // flames live 10..17 ticks and stay in their cell, licking up within it
const MAX_STEAM = 800;
const STEAM_SPAWN = 0.8; // chance per sampled steam cell
const STEAM_RISE_EVERY = 1; // steam climbs a cell a tick
const STEAM_LIFE_MIN = 14;
const STEAM_LIFE_SPAN = 20; // steam lives 14..33 ticks
const FLAME_WIDTH = 0.75; // a flame's billboard is this and FLAME_HEIGHT times its half size
const FLAME_HEIGHT = 1.4;
const POINT_SCALE = 128; // point size byte: half width in voxels = byte / 128

// A camera-facing quad drawn by the renderer's billboard pass: centre x,y,z and half width and height along the screen
// axes as float32, then rgba bytes. One instance per point, so a point costs 24 bytes instead of 36 faces.
export const BILLBOARD_BYTES = 24;

// Scratch for billboard instances: grown when needed, reused every frame. The view returned by view() is valid until
// the next begin().
class Instances {
  private bytes = new Uint8Array(0);
  private floats = new Float32Array(0);
  private n = 0;

  begin(count: number): void {
    if (this.bytes.length < count * BILLBOARD_BYTES) {
      this.bytes = new Uint8Array(count * BILLBOARD_BYTES);
      this.floats = new Float32Array(this.bytes.buffer);
    }
    this.n = 0;
  }

  push(x: number, y: number, z: number, hw: number, hh: number, rgba: readonly number[]): void {
    const f = this.n * (BILLBOARD_BYTES / 4);
    this.floats[f] = x;
    this.floats[f + 1] = y;
    this.floats[f + 2] = z;
    this.floats[f + 3] = hw;
    this.floats[f + 4] = hh;
    const b = this.n * BILLBOARD_BYTES + 20;
    this.bytes[b] = rgba[0];
    this.bytes[b + 1] = rgba[1];
    this.bytes[b + 2] = rgba[2];
    this.bytes[b + 3] = rgba[3];
    this.n++;
  }

  view(): Uint8Array {
    return this.bytes.subarray(0, this.n * BILLBOARD_BYTES);
  }
}

const pointSink = new Instances();

// Billboard instances for point vertices (SMOKE_POINT or FLAME_POINT, see geometry.ts): centre from pos and fraction,
// half size from the aux x byte, colour from rgba. Smoke, steam and sparks are squares; a flame is a tongue, narrower
// than it is tall.
export function pointInstances(points: Uint8Array): Uint8Array {
  const n = points.length / VERTEX_BYTES;
  pointSink.begin(n);
  for (let v = 0; v < n; v++) {
    const o = v * VERTEX_BYTES;
    const x = points[o] + points[o + 9] / 255;
    const y = points[o + 1] + points[o + 10] / 255;
    const z = points[o + 2] + points[o + 11] / 255;
    const h = points[o + 8] / POINT_SCALE;
    const tongue = points[o + 3] === FLAME_POINT;
    pointSink.push(x, y, z, tongue ? h * FLAME_WIDTH : h, tongue ? h * FLAME_HEIGHT : h, [points[o + 4], points[o + 5], points[o + 6], points[o + 7]]);
  }
  return pointSink.view();
}

// Writes one point vertex at world centre (x, y, z), tagged, with rgba and a half size in voxels.
function writePoint(out: Uint8Array, o: number, x: number, y: number, z: number, tag: number, rgba: readonly number[], half: number): void {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  out[o] = ix;
  out[o + 1] = iy;
  out[o + 2] = iz;
  out[o + 3] = tag;
  out[o + 4] = rgba[0];
  out[o + 5] = rgba[1];
  out[o + 6] = rgba[2];
  out[o + 7] = rgba[3];
  out[o + 8] = Math.min(255, Math.round(half * POINT_SCALE));
  out[o + 9] = Math.round((x - ix) * 255);
  out[o + 10] = Math.round((y - iy) * 255);
  out[o + 11] = Math.round((z - iz) * 255);
}

type PuffKind = 'smoke' | 'dark' | 'flame' | 'ember' | 'steam';

interface Puff {
  x: number;
  y: number;
  z: number;
  dx: number; // most recent rise step, for interpolation between voxel centres
  dz: number;
  phase: number;
  age: number;
  life: number;
  kind: PuffKind; // flames stay put, flicker and lick upward; smoke and sparks rise; dark is a dense plume over a fire
}

// Young puffs are dark and opaque, old ones light and nearly clear. Returns [r, g, b, a]. A plume over a fire is sooty:
// near black and dense at the base, thinning to grey.
export function puffColour(age: number, life: number, dark = false): [number, number, number, number] {
  const t = Math.min(1, age / life);
  const lerp = (from: number, to: number): number => Math.round(from + (to - from) * t);
  if (dark) {
    const grey = lerp(22, 92);
    return [grey, grey, grey, lerp(190, 10)];
  }
  const grey = lerp(70, 150);
  return [grey, grey, grey, lerp(130, 15)];
}

// Steam is white and bright from the quench, then fades to nothing over its short life.
export function steamColour(age: number, life: number): [number, number, number, number] {
  const t = Math.min(1, age / life);
  return [246, 248, 250, Math.round(215 * (1 - t))];
}

// Flame colour: white-yellow at the base, orange, then deep red at the tip as it dies, fading out.
export function flameColour(age: number, life: number): [number, number, number, number] {
  const t = Math.min(1, age / life);
  return [255, Math.round(236 - 150 * t), Math.round(150 - 140 * t), Math.round(235 * (1 - t * t))];
}

// A spark: bright yellow when it leaves the fire, glowing orange, then a dull red ember as it goes out.
export function emberColour(age: number, life: number): [number, number, number, number] {
  const t = Math.min(1, age / life);
  return [255, Math.round(205 - 150 * t), Math.round(90 - 80 * t), Math.round(255 * (1 - t * t * t))];
}

function hotChance(w: World, i: number): number {
  const m = w.cells[i];
  if (m === Mat.LAVA) return SPAWN_LAVA;
  // A pyroclastic deposit throws flames (incandescent fragments) and dark plumes; a surge cloud churns dark; burning
  // wood, oil and leaves (grass and canopy) smoke too.
  if (m === Mat.FIRE || m === Mat.PDC || m === Mat.SURGE || ((m === Mat.WOOD || m === Mat.OIL || m === Mat.LEAF) && w.meta[i] > 0)) return SPAWN_BURNING;
  return 0;
}

export class Smoke {
  readonly maxPuffs: number;
  // With reduced motion flames burn steady and no sparks fly. Set by the caller before update.
  reducedMotion = false;
  private puffs: Puff[] = [];
  private vapour: Puff[] = []; // steam, on its own budget so an eruption's smoke cannot starve a quench
  private embers: Puff[] = []; // sparks, likewise
  private rng = new Rng(0x5a0e);

  constructor(maxPuffs = 1500) {
    this.maxPuffs = maxPuffs;
  }

  get count(): number {
    return this.puffs.length + this.vapour.length + this.embers.length;
  }

  // Call once per sim tick.
  update(w: World): void {
    this.advance(w);
    this.spawn(w);
  }

  // One point per puff (smoke, flame, spark or steam): 12 bytes each, tagged so the renderer draws billboards. Smoke
  // grows as it ages; a flame flickers, sways and licks upward as it dies; a spark wobbles as it climbs.
  // Raw points preserve voxel centres for inspection. In the game, draw each
  // rise across its tick interval and add a small curl confined to the cell.
  vertices(animate = false): Uint8Array {
    const out = new Uint8Array(this.count * VERTEX_BYTES);
    const calm = this.reducedMotion;
    let o = 0;
    for (const list of [this.puffs, this.vapour, this.embers]) {
      for (const p of list) {
        const t = p.age / p.life;
        const phase = p.phase + p.age * 0.32;
        if (p.kind === 'flame') {
          const flicker = calm ? 0.45 : 0.46 + 0.07 * Math.sin(phase * 2);
          const sway = calm ? 0 : (0.08 + 0.16 * t) * Math.sin(phase);
          const lift = calm ? 0.2 : 1.05 * t;
          writePoint(out, o, p.x + 0.5 + sway, p.y + 0.35 + lift, p.z + 0.5 - sway, FLAME_POINT, flameColour(p.age, p.life), flicker * (1 - 0.5 * t));
        } else {
          const spark = p.kind === 'ember';
          const steam = p.kind === 'steam';
          const every = steam ? STEAM_RISE_EVERY : spark ? EMBER_RISE_EVERY : RISE_EVERY;
          const lag = animate && p.age >= every ? (every - 1 - p.age % every) / every : 0;
          const curl = animate && !calm ? (spark ? 0.35 : 0.14 + 0.22 * t) : 0;
          const x = p.x + 0.5 - lag * p.dx + curl * Math.sin(phase);
          const z = p.z + 0.5 - lag * p.dz + curl * Math.cos(phase);
          const y = p.y + 0.5 - lag;
          const dark = p.kind === 'dark';
          const colour = spark ? emberColour(p.age, p.life) : steam ? steamColour(p.age, p.life) : puffColour(p.age, p.life, dark);
          const radius = spark ? 0.13 * (1 - 0.55 * t) : steam ? 0.26 + 0.62 * t : dark ? 0.34 + 0.66 * t : 0.3 + 0.3 * t;
          writePoint(out, o, x, y, z, SMOKE_POINT, colour, radius);
        }
        o += VERTEX_BYTES;
      }
    }
    return out;
  }

  private advance(w: World): void {
    advanceList(this.puffs, (p) => p.kind === 'flame' || this.rise(w, p));
    advanceList(this.vapour, (p) => this.rise(w, p));
    advanceList(this.embers, (p) => this.rise(w, p));
  }

  // Returns false when the puff has to die (blocked, or it left the world).
  private rise(w: World, p: Puff): boolean {
    const every = p.kind === 'steam' ? STEAM_RISE_EVERY : p.kind === 'ember' ? EMBER_RISE_EVERY : RISE_EVERY;
    if (p.age % every !== 0) return true;
    const dx = this.rng.int(p.kind === 'ember' ? EMBER_WIND_ONE_IN : WIND_DRIFT_ONE_IN) === 0 ? 1 : 0;
    const dz = this.rng.int(3) - 1;
    const x = p.x + dx;
    const y = p.y + 1;
    const z = p.z + dz;
    if (!w.inBounds(x, y, z)) return false;
    const c = w.cells[w.idx(x, y, z)];
    if (c !== Mat.AIR && c !== Mat.STEAM) return false;
    p.dx = dx;
    p.dz = dz;
    p.x = x;
    p.y = y;
    p.z = z;
    return true;
  }

  private spawn(w: World): void {
    const n = w.cells.length;
    const layer = w.w * w.d;
    for (let s = 0; s < SAMPLES_PER_TICK; s++) {
      const i = this.rng.int(n);
      if (w.cells[i] === Mat.STEAM) {
        // A quench's steam cell vents white vapour from where it formed, whether or not air lies above.
        if (this.vapour.length < MAX_STEAM && this.rng.float() < STEAM_SPAWN) this.vapour.push(this.puffAt(w, i, 'steam'));
        continue;
      }
      const chance = hotChance(w, i);
      if (chance === 0 || this.rng.float() >= chance) continue;
      const above = i + layer;
      if (above >= n || w.cells[above] !== Mat.AIR) continue;
      // Lava breathes grey smoke, and throws sparks while it is still runny; a burning cell gives flames, sparks and a
      // sooty plume.
      const roll = this.rng.float();
      let kind: PuffKind;
      if (w.cells[i] === Mat.LAVA) kind = roll < LAVA_EMBER_SHARE && w.meta[i] < LAVA_CRUST ? 'ember' : 'smoke';
      else kind = roll < FLAME_SHARE ? 'flame' : roll < FLAME_SHARE + EMBER_SHARE ? 'ember' : 'dark';
      if (kind === 'ember') {
        if (this.embers.length < MAX_EMBERS && !this.reducedMotion) this.embers.push(this.puffAt(w, i, kind));
      } else if (this.puffs.length < this.maxPuffs) this.puffs.push(this.puffAt(w, i, kind));
    }
  }

  // A burst of flames, sparks and sooty smoke over the cell (x, y, z) and its neighbours, for a villager lost to fire or
  // lava. y is the cell the villager stood in. Respects the same budgets and reduced motion as the fires.
  burst(w: World, x: number, y: number, z: number): void {
    const kinds: PuffKind[] = [
      ...Array<PuffKind>(BURST_FLAMES).fill('flame'),
      ...Array<PuffKind>(BURST_EMBERS).fill('ember'),
      ...Array<PuffKind>(BURST_SMOKE).fill('dark'),
    ];
    for (const kind of kinds) {
      const px = x + this.rng.int(3) - 1;
      const pz = z + this.rng.int(3) - 1;
      if (!w.inBounds(px, y, pz)) continue;
      const puff = this.make(px, y, pz, kind, kind === 'flame' ? BURST_FLAME_LIFE : undefined);
      if (kind === 'ember') {
        if (this.embers.length < MAX_EMBERS && !this.reducedMotion) this.embers.push(puff);
      } else if (this.puffs.length < this.maxPuffs) this.puffs.push(puff);
    }
  }

  // A new puff in cell i. Everything but steam starts one cell above its cell; steam starts in its own cell.
  private puffAt(w: World, i: number, kind: PuffKind): Puff {
    const layer = w.w * w.d;
    return this.make(i % w.w, Math.floor(i / layer) + (kind === 'steam' ? 0 : 1), Math.floor(i / w.w) % w.d, kind);
  }

  private make(x: number, y: number, z: number, kind: PuffKind, fixedLife?: number): Puff {
    let life: number;
    if (fixedLife !== undefined) life = fixedLife;
    else if (kind === 'steam') life = STEAM_LIFE_MIN + this.rng.int(STEAM_LIFE_SPAN);
    else if (kind === 'flame') life = FLAME_MIN + this.rng.int(FLAME_SPAN);
    else if (kind === 'ember') life = EMBER_LIFE_MIN + this.rng.int(EMBER_LIFE_SPAN);
    else life = LIFE_MIN + this.rng.int(LIFE_SPAN);
    return { x, y, z, dx: 0, dz: 0, phase: x * 2.1 + z * 3.7 + life, age: 0, life, kind };
  }
}

// Ages each puff by a tick and keeps those that survive (keep returns false for the ones that die).
function advanceList(list: Puff[], keep: (p: Puff) => boolean): void {
  let n = 0;
  for (const p of list) {
    p.age++;
    if (p.age >= p.life) continue;
    if (keep(p)) list[n++] = p;
  }
  list.length = n;
}

// Cosmetic falling particles (rain streaks, ash flecks). They step by frame time, so they keep falling while the sim is
// paused, and draw from a private RNG like Smoke.
interface FallSpec {
  count: number;
  x0: number; // columns they fall within, inclusive
  z0: number;
  x1: number;
  z1: number;
  top: number; // height they fall from
  speed: number; // units per second
  drift: number; // sideways units per second
  half: readonly [number, number, number]; // half extents of one particle: x, y, z
  rgba: readonly number[];
  seed: number;
}

export class Fall {
  private readonly spec: FallSpec;
  private readonly rng: Rng;
  private readonly pos: Float64Array; // x, y, z per particle
  private readonly sink = new Instances();
  private elapsed = 0;

  constructor(spec: FallSpec) {
    this.spec = spec;
    this.rng = new Rng(spec.seed);
    this.pos = new Float64Array(spec.count * 3);
    for (let i = 0; i < spec.count; i++) {
      this.respawn(i);
      this.pos[i * 3 + 1] = this.rng.float() * spec.top;
    }
  }

  private respawn(i: number): void {
    const s = this.spec;
    this.pos[i * 3] = s.x0 + this.rng.float() * (s.x1 - s.x0 + 1);
    this.pos[i * 3 + 1] = s.top;
    this.pos[i * 3 + 2] = s.z0 + this.rng.float() * (s.z1 - s.z0 + 1);
  }

  // Advances every particle by dtSec; those that reach the ground start again at the top.
  update(dtSec: number): void {
    this.elapsed += dtSec;
    const s = this.spec;
    for (let i = 0; i < s.count; i++) {
      // Uneven descent breaks up sheets of identically moving rain.
      this.pos[i * 3 + 1] -= s.speed * dtSec * (0.85 + 0.03 * (i % 11));
      if (this.pos[i * 3 + 1] < 0) this.respawn(i);
    }
  }


  // One camera-facing billboard per particle, half[0] wide and half[1] tall, so rain reads as streaks.
  instances(reducedMotion = false): Uint8Array {
    const { half, rgba, count } = this.spec;
    this.sink.begin(count);
    const ash = half[1] === half[0];
    const drift = reducedMotion ? 0 : this.spec.drift;
    const gust = drift * Math.sin(this.elapsed * 0.75);
    for (let i = 0; i < count; i++) {
      const phase = this.elapsed * 1.9 + i * 2.4;
      // A shared crosswind catches the whole field. Individual ash flakes
      // also spiral and turn edge-on as they descend.
      const x = this.pos[i * 3] + gust + (ash ? drift * 0.45 * Math.cos(phase) : 0);
      const z = this.pos[i * 3 + 2] + (ash ? drift * 0.55 * Math.sin(phase) : 0);
      const width = ash && !reducedMotion ? half[0] * (0.9 + 0.5 * Math.sin(phase * 2)) : half[0];
      this.sink.push(x, this.pos[i * 3 + 1], z, width, half[1], rgba);
    }
    return this.sink.view();
  }
}
