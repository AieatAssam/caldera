// Orthographic true-isometric camera. Pure math, no DOM.

const PITCH = Math.atan(1 / Math.SQRT2);
// Eye distance from target. The 64x40x64 world sits within ~50 units of any target, so [1, 200] covers it from every quarter.
const EYE_DISTANCE = 100;
const NEAR = 1;
const FAR = 200;
const MIN_ZOOM = 8;
const MAX_ZOOM = 200;

type Vec3 = [number, number, number];
type Mat4 = number[]; // column-major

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

export class Camera {
  target: [number, number, number] = [32, 12, 32];
  zoom = 96; // world units visible vertically; 96 frames the 64x40x64 island with margin
  quarter = 0; // yaw = 45deg + quarter * 90deg
  private aspect = 1; // last aspect given to viewProj, used to convert horizontal pan fractions

  private yaw(): number {
    return Math.PI / 4 + this.quarter * (Math.PI / 2);
  }

  viewProj(aspect: number): Float32Array {
    this.aspect = aspect;
    const yaw = this.yaw();
    const cp = Math.cos(PITCH);
    const dir: Vec3 = [cp * Math.sin(yaw), Math.sin(PITCH), cp * Math.cos(yaw)];
    const t = this.target;
    const eye: Vec3 = [t[0] + dir[0] * EYE_DISTANCE, t[1] + dir[1] * EYE_DISTANCE, t[2] + dir[2] * EYE_DISTANCE];
    const view = lookAt(eye, t);
    const h = this.zoom / 2;
    const depth = FAR - NEAR;
    const proj: Mat4 = [
      1 / (h * aspect), 0, 0, 0,
      0, 1 / h, 0, 0,
      0, 0, -2 / depth, 0,
      0, 0, -(FAR + NEAR) / depth, 1,
    ];
    return new Float32Array(mul(proj, view));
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

  zoomBy(factor: number): void {
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
  }
}
