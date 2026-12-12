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
const WALK_RATE = 10; // radians of gait per second
const RUN_RATE = 15;
const FADE_SEC = 4; // dead villagers grey out over this many seconds
// Tip about the feet, accelerating until the shoulder touches down.
function collapse(elapsed: number): Frame {
  const f = clamp01(elapsed / 0.38);
  const a = f * f * Math.PI / 2;
  return { m: rotation('z', -a).m, t: [0, 0.2 * Math.sin(a), 0] };
}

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
  heading: number;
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
    st.heading = Math.atan2(v.x - st.toX, v.z - st.toZ);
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
    phase: v.id * 2.4,
    heading: 0,
    yaw: 0,
    deadSince: -1,
  };
}

interface Pose {
  swingL: number; // leg angles (radians about the hip)
  swingR: number;
  armL: number; // arm angles (radians about the shoulder; -pi/2 is forward)
  armR: number;
  loadFront: boolean; // carried load held in front (placing) rather than overhead
}

// The pose from state: running while evacuating, hauling with arms up, placing, digging, walking, or standing.
function poseOf(v: Villager, st: Walker, moving: boolean, t: number): Pose {
  const running = moving && v.evacuating;
  const carrying = v.carrying > 0;
  if (running) {
    const s = 0.82 * Math.sin(st.phase);
    return { swingL: s, swingR: -s, armL: -2.35 - 0.52 * s, armR: -2.35 + 0.52 * s, loadFront: false };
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
    return { swingL: 0, swingR: 0, armL: -0.4, armR: -1.35 + 0.8 * Math.sin(t * 5.5), loadFront: false };
  }
  return { swingL: 0, swingR: 0, armL: 0, armR: 0, loadFront: false };
}

// Emits one villager as two shadow quads and ten boxes, always the same count so the vertex count is fixed: two legs,
// torso, head, two arms, a shovel blade (zero-sized unless digging), the carried load (zero-sized unless carrying), a
// dynamite fuse (zero-sized unless carrying dynamite) and a cyan marker over the head (zero-sized unless evacuating).
function emitFigure(geo: Geometry, v: Villager, st: Walker, g: Game, t: number, calm: boolean): void {
  const p = advance(st, v, g, t);
  const dt = Math.min(0.1, t - st.lastT);
  const clock = t + v.id * 0.53;
  const bob = calm ? 0 : 0.09 * Math.sin(clock * 4);
  // Follow the shortest arc, even at the -pi/pi seam.
  const delta = st.heading - st.yaw;
  st.yaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * (calm ? 1 : 1 - Math.exp(-18 * dt));
  st.lastT = t;
  const moving = v.alive && (v.path !== null || t - st.changedAt < st.stepSec && (st.fromX !== st.toX || st.fromZ !== st.toZ));
  if (!v.alive && st.deadSince < 0) st.deadSince = t;
  if (v.alive) st.deadSince = -1;
  if (moving) {
    const rate = v.evacuating ? RUN_RATE : WALK_RATE;
    st.phase += dt * (calm ? WALK_RATE : Math.min(20, Math.max(rate, 1.6 / st.stepSec)));
  }

  const turn = rotation('y', st.yaw).m;
  const base: Frame = { m: turn.map((c) => c * SCALE), t: [p.x, p.y, p.z] };
  const body = v.alive ? base : compose(base, collapse(calm ? 1 : t - st.deadSince));
  const fade = v.alive ? 0 : clamp01((t - st.deadSince) / FADE_SEC);
  const paint = (c: Rgba): Rgba => {
    if (fade === 0) return c;
    const lum = Math.round(0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]);
    const mix = (a: number, b: number): number => Math.round(a + (b - a) * fade);
    return [mix(c[0], lum), mix(c[1], lum), mix(c[2], lum), 255];
  };
  const shirt = SHIRTS[v.id % SHIRTS.length];
  const pose = v.alive ? poseOf(v, st, moving, clock) : { swingL: 0, swingR: 0, armL: 0, armR: 0, loadFront: false };

  const legL = compose(body, hinge([-HIP_X, LEG_LEN, 0], pose.swingL));
  const legR = compose(body, hinge([HIP_X, LEG_LEN, 0], pose.swingR));
  const digging = v.alive && v.task >= 0 && v.carrying === 0 && !moving;
  // Keep the legs anchored. Shoulders dip into the shovel stroke, lift on
  // the passing stride and counter-rotate as the feet change places.
  let upper = body;
  let head = body;
  if (v.alive && !calm) {
    const stride = moving ? Math.cos(st.phase) : 0;
    const lift = moving ? (v.evacuating ? 0.062 : 0.035) * stride * stride : 0.009 * Math.sin(clock * 3);
    const lean = digging ? 0.26 + 0.24 * Math.sin(clock * 5.5) : pose.loadFront ? 0.28 : moving ? (v.evacuating ? 0.29 : 0.1) : 0;
    const twist = moving ? 0.14 * Math.sin(st.phase) : digging ? -0.16 * Math.cos(clock * 5.5) : 0;
    upper = compose(body, { m: rotation('y', twist).m, t: [0, lift, 0] });
    upper = compose(upper, hinge([0, LEG_LEN, 0], lean));
    const look = moving || digging || v.carrying ? -twist : 0.4 * Math.sin(clock * 1.8);
    head = compose(compose(upper, hinge([0, TORSO_TOP, 0], -lean * 0.65)), rotation('y', look));
  }
  const armL = compose(upper, hinge([-SHOULDER_X, SHOULDER_Y, 0], pose.armL));
  const armR = compose(upper, hinge([SHOULDER_X, SHOULDER_Y, 0], pose.armR));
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
  box(geo, [-0.17, LEG_LEN - 0.02, -0.1], [0.17, TORSO_TOP, 0.1], upper, paint(shirt));
  box(geo, [-0.12, TORSO_TOP, -0.12], [0.12, 0.96, 0.12], head, paint(SKIN));
  box(geo, [-SHOULDER_X - 0.06, SHOULDER_Y - 0.34, -0.06], [-SHOULDER_X + 0.06, SHOULDER_Y, 0.06], armL, paint(shirt));
  box(geo, [SHOULDER_X - 0.06, SHOULDER_Y - 0.34, -0.06], [SHOULDER_X + 0.06, SHOULDER_Y, 0.06], armR, paint(shirt));
  const blade: [number[], number[]] = digging
    ? [
        [SHOULDER_X - 0.08, SHOULDER_Y - 0.67, -0.03],
        [SHOULDER_X + 0.08, SHOULDER_Y - 0.33, 0.05],
      ]
    : [
        [0, 0, 0],
        [0, 0, 0],
      ];
  box(geo, blade[0], blade[1], armR, paint(TOOL));
  const load: [number[], number[]] = pose.loadFront
    ? [
        [-0.2, -0.41, -0.12],
        [0.2, -0.26, 0.12],
      ]
    : v.carrying > 0
      ? [
          [-0.2, 1.01, -0.16],
          [0.2, 1.34, 0.16],
        ]
      : [
          [0, 0, 0],
          [0, 0, 0],
        ];
  const carried: Rgba = v.carrying === CARRY_DYNAMITE ? DYNAMITE_RED : v.carrying > 0 ? colourOf(v.carrying) : TOOL;
  const hands = pose.loadFront ? compose(upper, { m: rotation('x', pose.armL).m, t: [0, SHOULDER_Y, 0] }) : upper;
  box(geo, load[0], load[1], hands, paint(carried));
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
  box(geo, fuse[0], fuse[1], upper, paint(FUSE));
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
export function villagerBytes(g: Game, timeSec: number = performance.now() / 1000, reducedMotion = false): Uint8Array {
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
    emitFigure(geo, v, st, g, timeSec, reducedMotion);
  }
  return geo.bytes();
}
