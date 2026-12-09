// Vertex bytes shared by the terrain mesher, houses, figures and cube overlays.
// Layout: x,y,z integer voxel part (0-2), normal index (3), rgba (4-7), emissive (8), fractional x,y,z in 1/255 (9-11).
// Normal index 0..5 is a face of CORNERS (+x,-x,+y,-y,+z,-z); DERIVED_NORMAL takes the normal from screen-space
// derivatives, used for sloped and rotated faces. WINDOW_BIT on the normal byte marks house window glass: it is dark by
// day and lit at night, so the shaders choose the brightness from a uniform rather than the baked emissive value.
export const VERTEX_BYTES = 12;
export const DERIVED_NORMAL = 6;
export const WINDOW_BIT = 64;
// Surface flag on the normal byte, per vertex: foam on water tops that meet land, matte creeping mud. The shaders read it
// as a 0..1 value that interpolates across the face (see webgl2.ts and webgpu.ts).
export const SURFACE_BIT = 128;

// Face order +x,-x,+y,-y,+z,-z. Each face is four corners (x,y,z offsets 0/1) counter-clockwise seen from outside.
export const CORNERS: readonly number[][] = [
  [1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1],
  [0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0],
  [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0],
  [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
  [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
  [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0],
];
export const TRI = [0, 1, 2, 0, 2, 3];
const TRI_REVERSED = [0, 3, 2, 0, 2, 1];

// A rigid placement: row-major 3x3 rotation m and translation t.
export interface Frame {
  readonly m: readonly number[];
  readonly t: readonly number[];
}
export const IDENTITY: Frame = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };

// Growable byte sink. Callers reuse one instance per mesh and take bytes() once.
export class Geometry {
  private out = new Uint8Array(1 << 16);
  n = 0;
  window = false; // faces emitted while set carry WINDOW_BIT

  bytes(): Uint8Array {
    return this.out.slice(0, this.n);
  }

  // c holds four corners (x,y,z each) counter-clockwise seen from outside.
  // With outward given the winding is flipped when it faces inward, so callers need not order corners exactly.
  // flags: bit k set puts SURFACE_BIT on corner k's vertices, so the flag interpolates across the face.
  quad(
    c: ArrayLike<number>,
    normal: number,
    rgba: readonly number[],
    emissive: number,
    outward: readonly number[] | null = null,
    flags = 0,
  ): void {
    let order = TRI;
    if (outward) {
      const ax = c[3] - c[0];
      const ay = c[4] - c[1];
      const az = c[5] - c[2];
      const bx = c[6] - c[0];
      const by = c[7] - c[1];
      const bz = c[8] - c[2];
      const dot = (ay * bz - az * by) * outward[0] + (az * bx - ax * bz) * outward[1] + (ax * by - ay * bx) * outward[2];
      if (dot < 0) order = TRI_REVERSED;
    }
    this.reserve();
    const out = this.out;
    let o = this.n;
    for (let j = 0; j < 6; j++) {
      const k = order[j] * 3;
      const bits = normal | (this.window ? WINDOW_BIT : 0) | (((flags >> order[j]) & 1) * SURFACE_BIT);
      o = this.vertex(out, o, c[k], c[k + 1], c[k + 2], bits, rgba[0], rgba[1], rgba[2], rgba[3], emissive);
    }
    this.n = o;
  }

  // Like quad, with a colour per corner: rgb holds r,g,b for each of the four corners of c, alpha is shared.
  quadRgb(c: ArrayLike<number>, normal: number, rgb: ArrayLike<number>, alpha: number, emissive: number, flags = 0): void {
    this.reserve();
    const out = this.out;
    let o = this.n;
    for (let j = 0; j < 6; j++) {
      const k = TRI[j] * 3;
      const bits = normal | (((flags >> TRI[j]) & 1) * SURFACE_BIT);
      o = this.vertex(out, o, c[k], c[k + 1], c[k + 2], bits, rgb[k], rgb[k + 1], rgb[k + 2], alpha, emissive);
    }
    this.n = o;
  }

  private reserve(): void {
    if (this.n + 6 * VERTEX_BYTES <= this.out.length) return;
    const grown = new Uint8Array(this.out.length * 2);
    grown.set(this.out);
    this.out = grown;
  }

  private vertex(
    out: Uint8Array,
    o: number,
    x: number,
    y: number,
    z: number,
    normal: number,
    r: number,
    g: number,
    b: number,
    a: number,
    emissive: number,
  ): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    out[o] = clampByte(xi);
    out[o + 1] = clampByte(yi);
    out[o + 2] = clampByte(zi);
    out[o + 3] = normal;
    out[o + 4] = Math.min(255, Math.round(r));
    out[o + 5] = Math.min(255, Math.round(g));
    out[o + 6] = Math.min(255, Math.round(b));
    out[o + 7] = a;
    out[o + 8] = emissive;
    out[o + 9] = Math.round((x - xi) * 255);
    out[o + 10] = Math.round((y - yi) * 255);
    out[o + 11] = Math.round((z - zi) * 255);
    return o + VERTEX_BYTES;
  }
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

const boxCorners = new Float64Array(12);

// Axis-aligned box lo..hi in local space, placed by f, with its six faces drawn with derived normals.
export function box(
  g: Geometry,
  lo: readonly number[],
  hi: readonly number[],
  f: Frame,
  rgba: readonly number[],
  emissive = 0,
): void {
  for (let face = 0; face < 6; face++) {
    const k = CORNERS[face];
    for (let j = 0; j < 4; j++) {
      const lx = lo[0] + (hi[0] - lo[0]) * k[j * 3];
      const ly = lo[1] + (hi[1] - lo[1]) * k[j * 3 + 1];
      const lz = lo[2] + (hi[2] - lo[2]) * k[j * 3 + 2];
      const m = f.m;
      const t = f.t;
      boxCorners[j * 3] = m[0] * lx + m[1] * ly + m[2] * lz + t[0];
      boxCorners[j * 3 + 1] = m[3] * lx + m[4] * ly + m[5] * lz + t[1];
      boxCorners[j * 3 + 2] = m[6] * lx + m[7] * ly + m[8] * lz + t[2];
    }
    const axis = [0, 0, 0];
    axis[Math.floor(face / 2)] = face % 2 === 0 ? 1 : -1;
    const m = f.m;
    const outward = [
      m[0] * axis[0] + m[1] * axis[1] + m[2] * axis[2],
      m[3] * axis[0] + m[4] * axis[1] + m[5] * axis[2],
      m[6] * axis[0] + m[7] * axis[1] + m[8] * axis[2],
    ];
    g.quad(boxCorners, DERIVED_NORMAL, rgba, emissive, outward);
  }
}

// Composes placements: a then b, so a point p maps to a(b(p)).
export function compose(a: Frame, b: Frame): Frame {
  const m = new Array<number>(9);
  const t = new Array<number>(3);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) m[r * 3 + c] = a.m[r * 3] * b.m[c] + a.m[r * 3 + 1] * b.m[3 + c] + a.m[r * 3 + 2] * b.m[6 + c];
    t[r] = a.m[r * 3] * b.t[0] + a.m[r * 3 + 1] * b.t[1] + a.m[r * 3 + 2] * b.t[2] + a.t[r];
  }
  return { m, t };
}

// Rotation about the x, y or z axis by angle a (radians), about the origin.
export function rotation(axis: 'x' | 'y' | 'z', a: number): Frame {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const m =
    axis === 'x'
      ? [1, 0, 0, 0, c, -s, 0, s, c]
      : axis === 'y'
        ? [c, 0, s, 0, 1, 0, -s, 0, c]
        : [c, -s, 0, s, c, 0, 0, 0, 1];
  return { m, t: [0, 0, 0] };
}

// Normal-byte tags above the six face indices (below WINDOW_BIT). A shadow quad is flat dark ground drawn translucent,
// with its alpha in the colour. A point is one vertex per particle, expanded by the renderer into a camera-facing square:
// centre in pos plus fraction, colour in rgba, half size in aux.x / 128 voxels.
export const SHADOW_TAG = 7;
export const SMOKE_POINT = 8;
export const FLAME_POINT = 9;

const NO_BYTES = new Uint8Array(0);

// Pulls shadow quads and point vertices out of a vertex stream. Quads are whole, six vertices each, so the rest of the
// stream keeps its triangles. Returns the input untouched when nothing is tagged.
export function splitTagged(bytes: Uint8Array): { plain: Uint8Array; shadow: Uint8Array; points: Uint8Array } {
  const n = bytes.length / VERTEX_BYTES;
  let shadows = 0;
  let points = 0;
  for (let v = 0; v < n; v++) {
    const tag = bytes[v * VERTEX_BYTES + 3] & 63;
    if (tag === SHADOW_TAG) shadows++;
    else if (tag === SMOKE_POINT || tag === FLAME_POINT) points++;
  }
  if (shadows === 0 && points === 0) return { plain: bytes, shadow: NO_BYTES, points: NO_BYTES };
  const plain = new Uint8Array((n - shadows - points) * VERTEX_BYTES);
  const shadow = new Uint8Array(shadows * VERTEX_BYTES);
  const pts = new Uint8Array(points * VERTEX_BYTES);
  let p = 0;
  let s = 0;
  let q = 0;
  for (let v = 0; v < n; v++) {
    const src = bytes.subarray(v * VERTEX_BYTES, (v + 1) * VERTEX_BYTES);
    const tag = bytes[v * VERTEX_BYTES + 3] & 63;
    if (tag === SHADOW_TAG) shadow.set(src, s++ * VERTEX_BYTES);
    else if (tag === SMOKE_POINT || tag === FLAME_POINT) pts.set(src, q++ * VERTEX_BYTES);
    else plain.set(src, p++ * VERTEX_BYTES);
  }
  return { plain, shadow, points: pts };
}

// Bytes of several streams, end to end.
export function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}
