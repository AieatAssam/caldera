import { Mat } from '../sim/materials';
import { Rng } from '../sim/rng';
import type { World } from '../sim/world';
import { VERTEX_BYTES } from './mesh';
import { box, Geometry, IDENTITY } from './geometry';

// Cosmetic voxel smoke. Reads the world only and draws from its own RNG, so the sim's stream and hash are untouched.
// ponytail: uniform sampling of the whole grid; hot cells are sparse, so this is many cheap samples. Scan hot cells from the sim if this shows up in profiles.
const SAMPLES_PER_TICK = 6000;
const SPAWN_LAVA = 0.5;
const SPAWN_BURNING = 0.5;
const RISE_EVERY = 3; // ticks per cell
const DRIFT_ONE_IN = 4; // rise steps that also drift sideways
const LIFE_MIN = 40;
const LIFE_SPAN = 51; // lives 40..90 ticks
const CUBE_BYTES = 6 * 6 * VERTEX_BYTES;

// Face corners in mesh.ts order (+x,-x,+y,-y,+z,-z); each face is two triangles seen from outside.
const CORNERS: readonly number[][] = [
  [1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1],
  [0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0],
  [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0],
  [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
  [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
  [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0],
];
const TRI = [0, 1, 2, 0, 2, 3];

// A camera-facing quad drawn by the renderer's billboard pass: centre x,y,z and half width and height along the screen
// axes as float32, then rgba bytes. One instance per particle, so a particle costs 24 bytes instead of 36 faces.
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

interface Puff {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
}

// Young puffs are dark and opaque, old ones light and nearly clear. Returns [r, g, b, a].
export function puffColour(age: number, life: number): [number, number, number, number] {
  const t = Math.min(1, age / life);
  const lerp = (from: number, to: number): number => Math.round(from + (to - from) * t);
  const grey = lerp(70, 150);
  return [grey, grey, grey, lerp(130, 15)];
}

function hotChance(w: World, i: number): number {
  const m = w.cells[i];
  if (m === Mat.LAVA) return SPAWN_LAVA;
  if (m === Mat.FIRE || ((m === Mat.WOOD || m === Mat.OIL) && w.meta[i] > 0)) return SPAWN_BURNING;
  return 0;
}

export class Smoke {
  readonly maxPuffs: number;
  private puffs: Puff[] = [];
  private rng = new Rng(0x5a0e);
  private readonly sink = new Instances();

  constructor(maxPuffs = 1500) {
    this.maxPuffs = maxPuffs;
  }

  get count(): number {
    return this.puffs.length;
  }

  // Call once per sim tick.
  update(w: World): void {
    this.advance(w);
    this.spawn(w);
  }

  // Billboard instances, one per puff: a half-voxel square at the puff's centre, shaded like a top face.
  instances(): Uint8Array {
    this.sink.begin(this.puffs.length);
    for (const p of this.puffs) {
      const [r, g, b, a] = puffColour(p.age, p.life);
      this.sink.push(p.x + 0.5, p.y + 0.5, p.z + 0.5, 0.5, 0.5, [r, g, b, a]);
    }
    return this.sink.view();
  }

  // 12-byte vertices (mesh.ts layout), 36 per puff, emissive 0.
  vertices(): Uint8Array {
    const out = new Uint8Array(this.puffs.length * CUBE_BYTES);
    let o = 0;
    for (const p of this.puffs) {
      const [r, g, b, a] = puffColour(p.age, p.life);
      for (let f = 0; f < 6; f++)
        for (const k of TRI) {
          out[o] = p.x + CORNERS[f][k * 3];
          out[o + 1] = p.y + CORNERS[f][k * 3 + 1];
          out[o + 2] = p.z + CORNERS[f][k * 3 + 2];
          out[o + 3] = f;
          out[o + 4] = r;
          out[o + 5] = g;
          out[o + 6] = b;
          out[o + 7] = a;
          o += VERTEX_BYTES;
        }
    }
    return out;
  }

  private advance(w: World): void {
    let n = 0;
    for (const p of this.puffs) {
      p.age++;
      if (p.age < p.life && this.rise(w, p)) this.puffs[n++] = p;
    }
    this.puffs.length = n;
  }

  // Returns false when the puff has to die (blocked, or it left the world).
  private rise(w: World, p: Puff): boolean {
    if (p.age % RISE_EVERY !== 0) return true;
    let dx = 0;
    let dz = 0;
    if (this.rng.int(DRIFT_ONE_IN) === 0) {
      dx = this.rng.int(3) - 1;
      dz = this.rng.int(3) - 1;
    }
    const x = p.x + dx;
    const y = p.y + 1;
    const z = p.z + dz;
    if (!w.inBounds(x, y, z) || w.cells[w.idx(x, y, z)] !== Mat.AIR) return false;
    p.x = x;
    p.y = y;
    p.z = z;
    return true;
  }

  private spawn(w: World): void {
    const n = w.cells.length;
    const layer = w.w * w.d;
    for (let s = 0; s < SAMPLES_PER_TICK && this.puffs.length < this.maxPuffs; s++) {
      const i = this.rng.int(n);
      const chance = hotChance(w, i);
      if (chance === 0 || this.rng.float() >= chance) continue;
      const above = i + layer;
      if (above >= n || w.cells[above] !== Mat.AIR) continue;
      this.puffs.push({
        x: i % w.w,
        y: Math.floor(i / layer) + 1,
        z: Math.floor(i / w.w) % w.d,
        age: 0,
        life: LIFE_MIN + this.rng.int(LIFE_SPAN),
      });
    }
  }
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
  private readonly geo = new Geometry();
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

  // Billboard instances, one per particle, sized by its half extents x and y.
  instances(): Uint8Array {
    const { half, rgba } = this.spec;
    this.sink.begin(this.spec.count);
    for (let i = 0; i < this.spec.count; i++) this.sink.push(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2], half[0], half[1], rgba);
    return this.sink.view();
  }

  vertices(): Uint8Array {
    const { half, rgba } = this.spec;
    this.geo.n = 0;
    for (let i = 0; i < this.spec.count; i++) {
      const x = this.pos[i * 3];
      const y = this.pos[i * 3 + 1];
      const z = this.pos[i * 3 + 2];
      box(this.geo, [x - half[0], y - half[1], z - half[2]], [x + half[0], y + half[1], z + half[2]], IDENTITY, rgba);
    }
    return this.geo.bytes();
  }
}
