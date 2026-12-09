// Orthographic true-isometric camera. Pure math, no DOM.

const PITCH = Math.atan(1 / Math.SQRT2);
// Eye distance from target. The 128x56x128 world reaches ~100 units from a target at its centre, so the depth range
// covers it from every quarter with the target panned to the edge.
const EYE_DISTANCE = 200;
const NEAR = 1;
const FAR = 600;
// Closest view: at 720 px a person (1.54 units tall, see people.ts) is about 45 px, and the sea and HUD stay readable.
export const MIN_ZOOM = 20;
// The farthest view is the island fit with this much margin, so the wheel cannot zoom out to a small island.
const FARTHEST_MARGIN = 1.15;
const DEFAULT_MAX_ZOOM = 200;

export type Vec3 = [number, number, number];
type Mat4 = number[]; // column-major

export interface Ray {
  origin: Vec3;
  dir: Vec3; // unit length, points away from the eye
}

function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

function lookAt(eye: Vec3, target: Vec3): Mat4 {
  const f = norm(sub(target, eye));
  const s = norm(cross(f, [0, 1, 0]));
  const u = cross(s, f);
  return [
    s[0], u[0], -f[0], 0,
    s[1], u[1], -f[1], 0,
    s[2], u[2], -f[2], 0,
    -dot(s, eye), -dot(u, eye), dot(f, eye), 1,
  ];
}

// Screen axes of the current view: s = right, u = screen up, f = forward (eye to target).
interface Axes {
  s: Vec3;
  u: Vec3;
  f: Vec3;
}

export class Camera {
  target: [number, number, number] = [64, 12, 64];
  zoom = 96; // world units visible vertically; a smaller number is closer
  maxZoom = DEFAULT_MAX_ZOOM; // set by fitPoints to the island fit with a margin
  quarter = 0; // yaw = 45deg + quarter * 90deg
  spin = 0; // extra yaw in radians on top of the quarter, for the slow title-screen turn
  // NDC shift of the whole projection: puts the target off the view centre, so the island can sit in a free area.
  offset: [number, number] = [0, 0];
  private aspect = 1; // last aspect given to viewProj, used to convert horizontal pan fractions

  private yaw(): number {
    return Math.PI / 4 + this.quarter * (Math.PI / 2) + this.spin;
  }

  private eye(): Vec3 {
    const yaw = this.yaw();
    const cp = Math.cos(PITCH);
    const dir: Vec3 = [cp * Math.sin(yaw), Math.sin(PITCH), cp * Math.cos(yaw)];
    const t = this.target;
    return [t[0] + dir[0] * EYE_DISTANCE, t[1] + dir[1] * EYE_DISTANCE, t[2] + dir[2] * EYE_DISTANCE];
  }

  private axes(): Axes {
    const f = norm(sub(this.target, this.eye()));
    const s = norm(cross(f, [0, 1, 0]));
    return { s, u: cross(s, f), f };
  }

  viewProj(aspect: number): Float32Array {
    this.aspect = aspect;
    const view = lookAt(this.eye(), this.target);
    const h = this.zoom / 2;
    const depth = FAR - NEAR;
    const proj: Mat4 = [
      1 / (h * aspect), 0, 0, 0,
      0, 1 / h, 0, 0,
      0, 0, -2 / depth, 0,
      0, 0, -(FAR + NEAR) / depth, 1,
    ];
    const m = mul(proj, view);
    m[12] += this.offset[0]; // the last row is (0,0,0,1), so this shifts clip x and y directly
    m[13] += this.offset[1];
    return new Float32Array(m);
  }

  // Orthographic ray through NDC point (ndcX, ndcY); aspect is the drawing buffer width / height, as in viewProj.
  ray(ndcX: number, ndcY: number, aspect: number): Ray {
    const { s, u, f } = this.axes();
    const h = this.zoom / 2;
    const t = this.target;
    const x = ndcX - this.offset[0];
    const y = ndcY - this.offset[1];
    // Start a full eye distance behind the target so the origin is outside any world box in front of the camera.
    const origin: Vec3 = [0, 1, 2].map(
      (k) => t[k] + s[k] * x * h * aspect + u[k] * y * h - f[k] * EYE_DISTANCE,
    ) as Vec3;
    return { origin, dir: f };
  }

  // Frames a set of points: their projected bounds are centred on NDC `centre`, and span at most `span` (NDC width,
  // height). Yaw sets the screen axes and the target moves only within the screen plane, so the framing holds at any yaw.
  fitPoints(points: readonly Vec3[], centre: readonly [number, number], span: readonly [number, number], aspect: number): void {
    const { s, u } = this.axes();
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    const c: Vec3 = [0, 0, 0];
    for (const p of points) {
      const a = dot(s, p);
      const b = dot(u, p);
      minA = Math.min(minA, a);
      maxA = Math.max(maxA, a);
      minB = Math.min(minB, b);
      maxB = Math.max(maxB, b);
      for (let k = 0; k < 3; k++) c[k] += p[k] / points.length;
    }
    // The target is the centroid moved in the screen plane until its projection is the middle of the bounds.
    const dA = (minA + maxA) / 2 - dot(s, c);
    const dB = (minB + maxB) / 2 - dot(u, c);
    this.target = [0, 1, 2].map((k) => c[k] + dA * s[k] + dB * u[k]) as Vec3;
    // NDC half-extent is half-extent / (zoom / 2), x further divided by aspect.
    const fit = Math.max((2 * (maxA - minA)) / (aspect * span[0]), (2 * (maxB - minB)) / span[1]);
    this.maxZoom = Math.max(MIN_ZOOM, fit * FARTHEST_MARGIN);
    this.zoom = Math.min(this.maxZoom, Math.max(MIN_ZOOM, fit));
    this.offset = [centre[0], centre[1]];
  }

  // dxScreen, dyScreen: drag as fractions of the viewport (positive dy = down). Content follows the pointer.
  pan(dxScreen: number, dyScreen: number): void {
    const yaw = this.yaw();
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const dRight = -dxScreen * this.zoom * this.aspect;
    // Ground moves along the horizontal forward axis appear scaled by sin(pitch) on screen.
    const dForward = (dyScreen * this.zoom) / Math.sin(PITCH);
    this.target[0] += cy * dRight - sy * dForward;
    this.target[2] += -sy * dRight - cy * dForward;
  }

  rotate(dir: 1 | -1): void {
    this.quarter = (((this.quarter + dir) % 4) + 4) % 4;
  }

  // Zooms by factor (below 1 is closer) keeping the world point under NDC (ndcX, ndcY) where it is on screen.
  zoomAt(factor: number, ndcX: number, ndcY: number): void {
    const zoom = Math.min(this.maxZoom, Math.max(MIN_ZOOM, this.zoom * factor));
    const shift = (this.zoom - zoom) / 2; // change in the half-height, which moves the target in the screen plane
    const { s, u } = this.axes();
    const x = (ndcX - this.offset[0]) * this.aspect;
    const y = ndcY - this.offset[1];
    this.target = [0, 1, 2].map((k) => this.target[k] + shift * (s[k] * x + u[k] * y)) as Vec3;
    this.zoom = zoom;
  }
}

// World point to NDC (x, y) and depth z, for a viewProj matrix from viewProj().
export function project(m: Float32Array, p: Vec3): [number, number, number] {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}
