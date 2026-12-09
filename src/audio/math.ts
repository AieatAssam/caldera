import { isGameEventKind, type GameEvent, type GameEventKind } from './events';

export type Phase = 'survey' | 'prepare' | 'eruption' | 'over';

export interface Volumes {
  master: number;
  music: number;
  ambience: number;
  effects: number;
}

export interface Listener {
  x: number;
  z: number;
  zoom: number; // world units visible vertically (Camera.zoom)
  yaw: number; // camera yaw in radians (Camera: PI/4 + quarter * PI/2 + spin)
}

export interface LayerGains {
  pad: number;
  pulse: number;
  rhythm: number;
  tension: number;
}

export interface Burst {
  kind: GameEventKind;
  x: number;
  z: number;
  n: number;
  cause?: string;
  id?: number;
  tick: number;
}

export const defaultVolumes: Volumes = { master: 0.8, music: 0.6, ambience: 0.6, effects: 0.8 };

const VOLUME_KEYS: readonly (keyof Volumes)[] = ['master', 'music', 'ambience', 'effects'];

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// Unknown, missing or non-numeric fields fall back to the default for that field; invalid JSON gives all defaults.
export function parseVolumes(json: string | null | undefined): Volumes {
  const out: Volumes = { ...defaultVolumes };
  if (typeof json !== 'string') return out;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return out;
  }
  if (typeof raw !== 'object' || raw === null) return out;
  const rec = raw as Record<string, unknown>;
  for (const k of VOLUME_KEYS) {
    const v = rec[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = clamp(v, 0, 1);
  }
  return out;
}

export function serializeVolumes(v: Volumes): string {
  const out: Record<string, number> = {};
  for (const k of VOLUME_KEYS) out[k] = clamp(v[k], 0, 1);
  return JSON.stringify(out);
}

// Screen-space pan and distance gain. Screen right on the ground plane is (cos yaw, -sin yaw), from Camera.axes.
export function spatial(x: number, z: number, l: Listener): { pan: number; gain: number } {
  const dx = x - l.x;
  const dz = z - l.z;
  const right = dx * Math.cos(l.yaw) - dz * Math.sin(l.yaw);
  const dist = Math.hypot(dx, dz);
  const near = 12 + l.zoom * 0.2; // full level inside this many cells
  const far = 40 + l.zoom * 0.8; // silent beyond this; grows with zoom-out so overview still hears the island
  const gain = dist <= near ? 1 : dist >= far ? 0 : 1 - (dist - near) / (far - near);
  const pan = clamp(right / Math.max(8, l.zoom * 0.5), -1, 1);
  return { pan, gain };
}

// Attack 1 s, release 2 s (time constants): rises at 63 % of the gap after 1 s, falls to 37 % after 2 s.
export function smoothDanger(prev: number, target: number, dt: number): number {
  const tau = target > prev ? 1 : 2;
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  return prev + (target - prev) * k;
}

export function layerTargets(phase: Phase, danger: number): LayerGains {
  const tension = phase === 'over' ? 0 : clamp(danger, 0, 1);
  switch (phase) {
    case 'survey':
      return { pad: 0.8, pulse: 0, rhythm: 0, tension };
    case 'prepare':
      return { pad: 0.4, pulse: 0.9, rhythm: 0, tension };
    case 'eruption':
      return { pad: 0.2, pulse: 0.3, rhythm: 1, tension };
    case 'over':
      return { pad: 0.5, pulse: 0, rhythm: 0, tension };
  }
}

// Fixed-size cells: same-kind events in one cell (or in the same drain) become a single burst.
export function groupEvents(events: readonly GameEvent[], cell = 8): Burst[] {
  const groups = new Map<string, { burst: Burst; sx: number; sz: number }>();
  for (const e of events) {
    if (!isGameEventKind(e.kind)) continue;
    const n = Math.max(1, e.n ?? 1);
    // Machine events drive per-machine loops and stops, so each machine stays its own burst.
    const perMachine = e.kind.startsWith('machine-') || e.cause === 'machine';
    const key = perMachine
      ? `${e.kind}|machine|${e.id ?? ''}|${e.cause ?? ''}`
      : `${e.kind}|${Math.floor(e.x / cell)}|${Math.floor(e.z / cell)}`;
    const g = groups.get(key);
    if (g) {
      g.burst.n += n;
      g.sx += e.x * n;
      g.sz += e.z * n;
    } else {
      groups.set(key, {
        burst: { kind: e.kind, x: e.x, z: e.z, n, cause: e.cause, id: e.id, tick: e.tick },
        sx: e.x * n,
        sz: e.z * n,
      });
    }
  }
  return [...groups.values()].map(({ burst, sx, sz }) => ({ ...burst, x: sx / burst.n, z: sz / burst.n }));
}

export type TrackId = 'survey' | 'prepare' | 'eruption';

// Menu and game-over use the survey track. Preparation and eruption each have their own.
export function musicTrackFor(phase: Phase): TrackId {
  switch (phase) {
    case 'prepare':
      return 'prepare';
    case 'eruption':
      return 'eruption';
    case 'survey':
    case 'over':
      return 'survey';
  }
}

// Equal-power fade over n samples: out^2 + in^2 = 1 at every point, so the summed power stays constant.
export function equalPowerCurves(n: number): { out: Float32Array; in: Float32Array } {
  const out = new Float32Array(n);
  const fadeIn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (Math.PI / 2) * (i / (n - 1));
    out[i] = Math.cos(a);
    fadeIn[i] = Math.sin(a);
  }
  return { out, in: fadeIn };
}

// Loop seam for a recorded track, baked in place before it loops. The first `fade` samples of each channel become an
// equal-power blend of the continuation past the loop end (the tail) into the head, and the loop plays [0, length - fade).
// The wrap is then the file's own continuation (an ordinary sample step), so the encoder's handling of the last
// samples never reaches the loop. Returns the loop length in samples. A clip shorter than twice the fade is left as it is.
export function bakeLoopSeam(channels: Float32Array[], fade: number): number {
  const n = channels[0].length;
  if (n < 2 * fade) return n;
  const loop = n - fade;
  const { out, in: fadeIn } = equalPowerCurves(fade);
  for (const x of channels) {
    for (let i = 0; i < fade; i++) x[i] = x[i] * fadeIn[i] + x[loop + i] * out[i];
  }
  return loop;
}

// Linear gain for a bus duck: attack 0.05 s to the depth, hold for hold seconds, release 0.25 s back to 1.
// Sampled at `rate` per second, starting at 1 so it can be set as a value curve at the current time.
export function duckCurve(depthDb: number, hold: number, rate = 200): { values: Float32Array; duration: number } {
  const depth = 10 ** (-Math.abs(depthDb) / 20);
  const attack = 0.05;
  const release = 0.25;
  const duration = attack + hold + release;
  const n = Math.ceil(duration * rate) + 1;
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = Math.min(i / rate, duration);
    if (t < attack) values[i] = 1 + (depth - 1) * (t / attack);
    else if (t < attack + hold) values[i] = depth;
    else values[i] = depth + (1 - depth) * ((t - attack - hold) / release);
  }
  return { values, duration };
}
