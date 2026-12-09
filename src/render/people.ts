import type { Game, Villager } from '../game/game';
import { colourOf } from './palette';
import { box, compose, Geometry, type Frame, IDENTITY, rotation, SHADOW_TAG } from './geometry';

type Rgba = readonly [number, number, number, number];
const SHIRTS: readonly Rgba[] = [
  [206, 64, 52, 255],
  [52, 110, 200, 255],
  [236, 190, 52, 255],
  [70, 160, 90, 255],
  [236, 236, 240, 255],
];
const SKIN: Rgba = [224, 172, 130, 255];
const TROUSERS: Rgba = [84, 92, 116, 255];
const TOOL: Rgba = [150, 150, 160, 255];
const EVACUATING: Rgba = [60, 220, 230, 255]; // the cyan accent of the evacuation order
// Carry token for dynamite (orders.ts DYNAMITE): not a material id, so it has its own look.
export const CARRY_DYNAMITE = 255;
const DYNAMITE_RED: Rgba = [190, 30, 30, 255];
const FUSE: Rgba = [40, 36, 30, 255];
const SCALE = 1.6; // figures are a little larger than life so they read at the default zoom
export const FIGURE_HEIGHT = 0.96 * SCALE; // top of the head, world units above the ground
const LEG_LEN = 0.36;
const HIP_X = 0.1;
const TORSO_TOP = 0.7;
const SHOULDER_Y = 0.68;
const SHOULDER_X = 0.25;
const WALK_RATE = 6.5; // radians of gait per second
const RUN_RATE = 11;
const FADE_SEC = 4; // dead villagers grey out over this many seconds
const LIE = compose({ m: IDENTITY.m, t: [0, 0.2, 0] }, rotation('z', -Math.PI / 2)); // on its side, resting on the ground

// Per-villager display state. Positions slide between the columns of the last two steps; gait phase and heading persist
// between frames. Kept per game in a WeakMap, keyed by villager id.
interface Walker {
  fromX: number;
  fromZ: number;
  fromY: number;
  toX: number;
  toZ: number;
  changedAt: number; // render seconds at the last column change
  stepSec: number; // how long the slide between the two columns takes
  lastT: number;
  phase: number;
  yaw: number;
  deadSince: number; // render seconds the villager was first seen dead; -1 while alive
}

const walkers = new WeakMap<Game, Map<number, Walker>>();

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Rotation about the x axis through pivot p, as a figure-space frame.
function hinge(p: readonly number[], angle: number): Frame {
  const r = rotation('x', angle);
  const m = r.m;
  const rp = [0, 1, 2].map((i) => m[i * 3] * p[0] + m[i * 3 + 1] * p[1] + m[i * 3 + 2] * p[2]);
  return { m, t: [p[0] - rp[0], p[1] - rp[1], p[2] - rp[2]] };
}

// Moves the walker along its columns and returns the interpolated figure position (cell centre, ground height).
function advance(st: Walker, v: Villager, g: Game, t: number): { x: number; y: number; z: number } {
  const W = g.world.w;
  const f = clamp01((t - st.changedAt) / st.stepSec);
  const x = st.fromX + (st.toX - st.fromX) * f;
  const z = st.fromZ + (st.toZ - st.fromZ) * f;
  const y = st.fromY + (g.terrain.top[st.toX + st.toZ * W] - st.fromY) * f;
  if (v.x !== st.toX || v.z !== st.toZ) {
    const gap = t - st.changedAt;
    st.stepSec = gap < 0.5 ? Math.min(0.4, Math.max(0.02, gap)) : 1 / 30;
    st.yaw = Math.atan2(v.x - st.toX, v.z - st.toZ);
    st.fromX = x;
    st.fromZ = z;
    st.fromY = y;
    st.toX = v.x;
    st.toZ = v.z;
    st.changedAt = t;
  }
  return { x: x + 0.5, y, z: z + 0.5 };
}

function newWalker(v: Villager, g: Game, t: number): Walker {
  return {
    fromX: v.x,
    fromZ: v.z,
    fromY: g.terrain.top[v.x + v.z * g.world.w],
    toX: v.x,
    toZ: v.z,
    changedAt: t,
    stepSec: 1 / 30,
    lastT: t,
    phase: 0,
    yaw: 0,
    deadSince: -1,
  };
}

interface Pose {
  swingL: number; // leg angles (radians about the hip)
  swingR: number;
  armL: number; // arm angles (radians about the shoulder; -pi/2 is straight up)
  armR: number;
  loadFront: boolean; // carried load held in front (placing) rather than overhead
}

// The pose from state: running while evacuating, hauling with arms up, placing, digging, walking, or standing.
function poseOf(v: Villager, st: Walker, moving: boolean, t: number): Pose {
  const running = moving && v.evacuating;
  const carrying = v.carrying > 0;
  if (running) {
    const s = Math.sin(st.phase);
    return { swingL: s, swingR: -s, armL: -2.5 + 0.15 * Math.sin(st.phase * 2), armR: -2.5 - 0.15 * Math.sin(st.phase * 2), loadFront: false };
  }
  if (carrying && (moving || v.task < 0)) {
    const s = moving ? Math.sin(st.phase) * 0.55 : 0;
    return { swingL: s, swingR: -s, armL: -2.9, armR: -2.9, loadFront: false };
  }
  if (carrying) {
    // Placing: both hands bring the load down in front of the body.
    const a = -1 + 0.35 * Math.sin(t * 5);
    return { swingL: 0, swingR: 0, armL: a, armR: a, loadFront: true };
  }
  if (moving) {
    const s = Math.sin(st.phase) * 0.55;
    return { swingL: s, swingR: -s, armL: -s * 0.6, armR: s * 0.6, loadFront: false };
  }
  if (v.task >= 0) {
    // Digging: the shovel arm swings from overhead down into the ground.
    return { swingL: 0, swingR: 0, armL: -0.4, armR: -0.85 + 1.35 * Math.sin(t * 5.5), loadFront: false };
  }
  return { swingL: 0, swingR: 0, armL: 0, armR: 0, loadFront: false };
}

// Emits one villager as two shadow quads and eleven boxes, always the same count so the vertex count is fixed: two legs,
// torso, head, two arms, a shovel blade (zero-sized unless digging), the carried load (zero-sized unless carrying), a
// dynamite fuse (zero-sized unless carrying dynamite) and a cyan marker over the head (zero-sized unless evacuating).
function emitFigure(geo: Geometry, v: Villager, st: Walker, g: Game, t: number): void {
  const p = advance(st, v, g, t);
  const dt = Math.min(0.1, t - st.lastT);
  const bob = 0.04 * Math.sin(t * 4); // the marker bobs over the head
  st.lastT = t;
  const moving = v.alive && v.path !== null;
  if (!v.alive && st.deadSince < 0) st.deadSince = t;
  if (v.alive) st.deadSince = -1;
  if (moving) st.phase += dt * (v.evacuating ? RUN_RATE : WALK_RATE);

  const turn = rotation('y', st.yaw).m;
  const base: Frame = { m: turn.map((c) => c * SCALE), t: [p.x, p.y, p.z] };
  const body = v.alive ? base : compose(base, LIE);
  const fade = v.alive ? 0 : clamp01((t - st.deadSince) / FADE_SEC);
  const paint = (c: Rgba): Rgba => {
    if (fade === 0) return c;
    const lum = Math.round(0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]);
    const mix = (a: number, b: number): number => Math.round(a + (b - a) * fade);
    return [mix(c[0], lum), mix(c[1], lum), mix(c[2], lum), 255];
  };
  const shirt = SHIRTS[v.id % SHIRTS.length];
  const pose = v.alive ? poseOf(v, st, moving, t) : { swingL: 0, swingR: 0, armL: 0, armR: 0, loadFront: false };

  const legL = compose(body, hinge([-HIP_X, LEG_LEN, 0], pose.swingL));
  const legR = compose(body, hinge([HIP_X, LEG_LEN, 0], pose.swingR));
  const armL = compose(body, hinge([-SHOULDER_X, SHOULDER_Y, 0], pose.armL));
  const armR = compose(body, hinge([SHOULDER_X, SHOULDER_Y, 0], pose.armR));
  const digging = v.alive && v.task >= 0 && v.carrying === 0 && !moving;
  // A dark slab under the feet keeps the figure readable on any ground colour and marks where it stands.
  // Contact shadow: two soft translucent rings on the ground under the figure (see houses.ts groundShadow).
  for (const [r, alpha] of [
    [0.3, 70],
    [0.18, 110],
  ] as const) {
    const y = p.y + 0.01;
    geo.quad([p.x - r, y, p.z - r, p.x + r, y, p.z - r, p.x + r, y, p.z + r, p.x - r, y, p.z + r], SHADOW_TAG, [0, 0, 0, alpha], 0, [0, 1, 0]);
  }

  box(geo, [-HIP_X - 0.07, 0, -0.07], [-HIP_X + 0.07, LEG_LEN, 0.07], legL, paint(TROUSERS));
  box(geo, [HIP_X - 0.07, 0, -0.07], [HIP_X + 0.07, LEG_LEN, 0.07], legR, paint(TROUSERS));
  box(geo, [-0.17, LEG_LEN - 0.02, -0.1], [0.17, TORSO_TOP, 0.1], body, paint(shirt));
  box(geo, [-0.12, TORSO_TOP, -0.12], [0.12, 0.96, 0.12], body, paint(SKIN));
  box(geo, [-SHOULDER_X - 0.06, SHOULDER_Y - 0.34, -0.06], [-SHOULDER_X + 0.06, SHOULDER_Y, 0.06], armL, paint(shirt));
  box(geo, [SHOULDER_X - 0.06, SHOULDER_Y - 0.34, -0.06], [SHOULDER_X + 0.06, SHOULDER_Y, 0.06], armR, paint(shirt));
  const blade: [number[], number[]] = digging
    ? [
        [SHOULDER_X - 0.05, SHOULDER_Y - 0.5, 0],
        [SHOULDER_X + 0.05, SHOULDER_Y - 0.42, 0.26],
      ]
    : [
        [0, 0, 0],
        [0, 0, 0],
      ];
  box(geo, blade[0], blade[1], armR, paint(TOOL));
  const load: [number[], number[]] = pose.loadFront
    ? [
        [-0.14, 0.44, 0.1],
        [0.14, 0.58, 0.4],
      ]
    : v.carrying > 0
      ? [
          [-0.16, 1.02, -0.16],
          [0.16, 1.34, 0.16],
        ]
      : [
          [0, 0, 0],
          [0, 0, 0],
        ];
  const carried: Rgba = v.carrying === CARRY_DYNAMITE ? DYNAMITE_RED : v.carrying > 0 ? colourOf(v.carrying) : TOOL;
  box(geo, load[0], load[1], body, paint(carried));
  // A dynamite bundle's fuse sticks out of the top; zero-sized otherwise.
  const fuse: [number[], number[]] =
    v.carrying === CARRY_DYNAMITE && !pose.loadFront
      ? [
          [-0.03, 1.34, -0.03],
          [0.03, 1.5, 0.03],
        ]
      : [
          [0, 0, 0],
          [0, 0, 0],
        ];
  box(geo, fuse[0], fuse[1], body, paint(FUSE));
  const marker: [number[], number[]] = v.alive && v.evacuating
    ? [
        [p.x - 0.09, p.y + FIGURE_HEIGHT + 0.3 + bob, p.z - 0.09],
        [p.x + 0.09, p.y + FIGURE_HEIGHT + 0.48 + bob, p.z + 0.09],
      ]
    : [
        [0, 0, 0],
        [0, 0, 0],
      ];
  box(geo, marker[0], marker[1], IDENTITY, EVACUATING, 255);
}

// Vertex bytes for every villager that has not evacuated, alive or dead. timeSec is the render clock in seconds and
// defaults to the wall clock; each call advances the per-villager display state, so call it once per frame.
export function villagerBytes(g: Game, timeSec: number = performance.now() / 1000): Uint8Array {
  let book = walkers.get(g);
  if (!book) {
    book = new Map();
    walkers.set(g, book);
  }
  const geo = new Geometry();
  for (const v of g.villagers) {
    if (v.evacuated) continue;
    let st = book.get(v.id);
    if (!st) {
      st = newWalker(v, g, timeSec);
      book.set(v.id, st);
    }
    emitFigure(geo, v, st, g, timeSec);
  }
  return geo.bytes();
}
