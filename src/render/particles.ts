import { Mat } from '../sim/materials';
import { Rng } from '../sim/rng';
import type { World } from '../sim/world';
import { VERTEX_BYTES } from './mesh';
import { FLAME_POINT, SMOKE_POINT } from './geometry';

// Cosmetic voxel smoke and flames. Reads the world only and draws from its own RNG, so the sim's stream and hash are
// untouched. Both are sent as point vertices (see geometry.ts) that the renderer draws as camera-facing squares.
// ponytail: uniform sampling of the whole grid; hot cells are sparse, so this is many cheap samples. Scan hot cells from the sim if this shows up in profiles.
const SAMPLES_PER_TICK = 6000;
const SPAWN_LAVA = 0.5;
const SPAWN_BURNING = 0.5;
const FLAME_SHARE = 0.4; // share of burning-cell spawns that are short flames rather than a dark plume
const RISE_EVERY = 3; // ticks per cell
const WIND_DRIFT_ONE_IN = 4; // rise steps that drift east: one wind, so plumes lean the same way
const LIFE_MIN = 40;
const LIFE_SPAN = 51; // lives 40..90 ticks
const FLAME_MIN = 10;
const FLAME_SPAN = 8; // flames live 10..17 ticks and do not rise
const MAX_STEAM = 500;
const STEAM_SPAWN = 0.5; // chance per sampled steam cell
const STEAM_RISE_EVERY = 1; // steam climbs a cell a tick
const STEAM_LIFE_MIN = 12;
const STEAM_LIFE_SPAN = 16; // steam lives 12..27 ticks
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
// square half size from the aux x byte, colour from rgba.
export function pointInstances(points: Uint8Array): Uint8Array {
  const n = points.length / VERTEX_BYTES;
  pointSink.begin(n);
  for (let v = 0; v < n; v++) {
    const o = v * VERTEX_BYTES;
    const x = points[o] + points[o + 9] / 255;
    const y = points[o + 1] + points[o + 10] / 255;
    const z = points[o + 2] + points[o + 11] / 255;
    const h = points[o + 8] / POINT_SCALE;
    pointSink.push(x, y, z, h, h, [points[o + 4], points[o + 5], points[o + 6], points[o + 7]]);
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

interface Puff {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  flame: boolean; // flames stay put and glow; smoke rises
  dark: boolean; // born over a burning cell: a dense plume
  steam: boolean; // white vapour from a quench: rises a cell a tick and thins out
}

// Young puffs are dark and opaque, old ones light and nearly clear. Returns [r, g, b, a]. Dark plumes start darker.
export function puffColour(age: number, life: number, dark = false): [number, number, number, number] {
  const t = Math.min(1, age / life);
  const lerp = (from: number, to: number): number => Math.round(from + (to - from) * t);
  if (dark) {
    const grey = lerp(34, 120);
    return [grey, grey, grey, lerp(170, 12)];
  }
  const grey = lerp(70, 150);
  return [grey, grey, grey, lerp(130, 15)];
}

// Steam is white and bright from the quench, then fades to nothing over its short life.
export function steamColour(age: number, life: number): [number, number, number, number] {
  const t = Math.min(1, age / life);
  return [246, 248, 250, Math.round(200 * (1 - t))];
}

// Flame colour: white-yellow at birth, deep orange as it dies, fading out.
function flameColour(age: number, life: number): [number, number, number, number] {
  const t = Math.min(1, age / life);
  return [255, Math.round(214 - 110 * t), Math.round(70 - 50 * t), Math.round(235 * (1 - t * t))];
}

function hotChance(w: World, i: number): number {
  const m = w.cells[i];
  if (m === Mat.LAVA) return SPAWN_LAVA;
  // A pyroclastic deposit throws flames (incandescent fragments) and dark plumes; a surge cloud churns dark.
  if (m === Mat.FIRE || m === Mat.PDC || m === Mat.SURGE || ((m === Mat.WOOD || m === Mat.OIL) && w.meta[i] > 0)) return SPAWN_BURNING;
  return 0;
}

export class Smoke {
  readonly maxPuffs: number;
  private puffs: Puff[] = [];
  private vapour: Puff[] = []; // steam, on its own budget so an eruption's smoke cannot starve a quench
  private rng = new Rng(0x5a0e);

  constructor(maxPuffs = 1500) {
    this.maxPuffs = maxPuffs;
  }

  get count(): number {
    return this.puffs.length + this.vapour.length;
  }

  // Call once per sim tick.
  update(w: World): void {
    this.advance(w);
    this.spawn(w);
  }

  // One point per puff, flame or steam puff: 12 bytes each, tagged so the renderer draws billboards. Smoke grows as it ages.
  vertices(): Uint8Array {
    const out = new Uint8Array(this.count * VERTEX_BYTES);
    let o = 0;
    for (const p of this.puffs) {
      const t = Math.min(1, p.age / p.life);
      if (p.flame) {
        const flicker = 0.42 + 0.08 * (((p.age * 7 + p.x * 13 + p.z * 31) % 5) / 4);
        writePoint(out, o, p.x + 0.5, p.y + 0.4, p.z + 0.5, FLAME_POINT, flameColour(p.age, p.life), flicker * (1 - 0.3 * t));
      } else {
        writePoint(out, o, p.x + 0.5, p.y + 0.5, p.z + 0.5, SMOKE_POINT, puffColour(p.age, p.life, p.dark), 0.3 + 0.3 * t);
      }
      o += VERTEX_BYTES;
    }
    for (const p of this.vapour) {
      const t = Math.min(1, p.age / p.life);
      writePoint(out, o, p.x + 0.5, p.y + 0.5, p.z + 0.5, SMOKE_POINT, steamColour(p.age, p.life), 0.22 + 0.3 * t);
      o += VERTEX_BYTES;
    }
    return out;
  }

  private advance(w: World): void {
    advanceList(this.puffs, (p) => p.flame || this.rise(w, p));
    advanceList(this.vapour, (p) => this.rise(w, p));
  }

  // Returns false when the puff has to die (blocked, or it left the world).
  private rise(w: World, p: Puff): boolean {
    if (p.age % (p.steam ? STEAM_RISE_EVERY : RISE_EVERY) !== 0) return true;
    const dx = this.rng.int(WIND_DRIFT_ONE_IN) === 0 ? 1 : 0;
    const dz = this.rng.int(3) - 1;
    const x = p.x + dx;
    const y = p.y + 1;
    const z = p.z + dz;
    if (!w.inBounds(x, y, z)) return false;
    const c = w.cells[w.idx(x, y, z)];
    if (c !== Mat.AIR && c !== Mat.STEAM) return false;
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
        if (this.vapour.length < MAX_STEAM && this.rng.float() < STEAM_SPAWN) this.vapour.push(this.puffAt(w, i, false, false));
        continue;
      }
      if (this.puffs.length >= this.maxPuffs) continue;
      const chance = hotChance(w, i);
      if (chance === 0 || this.rng.float() >= chance) continue;
      const above = i + layer;
      if (above >= n || w.cells[above] !== Mat.AIR) continue;
      // Lava breathes grey smoke; a burning cell gives a dark plume, or a short flame for a share of its spawns.
      const burning = w.cells[i] !== Mat.LAVA;
      const flame = burning && this.rng.float() < FLAME_SHARE;
      this.puffs.push(this.puffAt(w, i, flame, burning && !flame));
    }
  }

  // A new puff in cell i. Flames and smoke start one cell above their cell; steam starts in its own cell.
  private puffAt(w: World, i: number, flame: boolean, dark: boolean): Puff {
    const layer = w.w * w.d;
    const steam = w.cells[i] === Mat.STEAM;
    const life = steam
      ? STEAM_LIFE_MIN + this.rng.int(STEAM_LIFE_SPAN)
      : flame
        ? FLAME_MIN + this.rng.int(FLAME_SPAN)
        : LIFE_MIN + this.rng.int(LIFE_SPAN);
    return {
      x: i % w.w,
      y: Math.floor(i / layer) + (steam ? 0 : 1),
      z: Math.floor(i / w.w) % w.d,
      age: 0,
      life,
      flame,
      dark,
      steam,
    };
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
    const s = this.spec;
    for (let i = 0; i < s.count; i++) {
      this.pos[i * 3] += s.drift * dtSec * (this.rng.float() - 0.5) * 2;
      this.pos[i * 3 + 2] += s.drift * dtSec * (this.rng.float() - 0.5) * 2;
      this.pos[i * 3 + 1] -= s.speed * dtSec;
      if (this.pos[i * 3 + 1] < 0) this.respawn(i);
    }
  }


  // One camera-facing billboard per particle, half[0] wide and half[1] tall, so rain reads as streaks.
  instances(): Uint8Array {
    const { half, rgba, count } = this.spec;
    this.sink.begin(count);
    for (let i = 0; i < count; i++) this.sink.push(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2], half[0], half[1], rgba);
    return this.sink.view();
  }
}
