import { describe, it, expect } from 'vitest';
import { Camera, MIN_ZOOM, project } from '../src/render/camera';
import { FIGURE_HEIGHT } from '../src/render/people';

describe('Camera', () => {
  it('projects the target to NDC (0,0)', () => {
    const c = new Camera();
    const ndc = project(c.viewProj(16 / 9), [...c.target]);
    expect(ndc[0]).toBeCloseTo(0, 6);
    expect(ndc[1]).toBeCloseTo(0, 6);
  });

  it('puts a point above the target at +y on screen', () => {
    const c = new Camera();
    const m = c.viewProj(1);
    const up = project(m, [c.target[0], c.target[1] + 1, c.target[2]]);
    expect(up[1]).toBeGreaterThan(0);
  });

  it('returns the same matrix after four rotations', () => {
    const c = new Camera();
    const before = c.viewProj(1.5);
    for (let i = 0; i < 4; i++) c.rotate(1);
    expect(c.viewProj(1.5)).toEqual(before);
    for (let i = 0; i < 4; i++) c.rotate(-1);
    expect(c.viewProj(1.5)).toEqual(before);
  });

  it('clamps zoom to MIN_ZOOM..maxZoom', () => {
    const c = new Camera();
    c.zoomAt(1000, 0, 0);
    expect(c.zoom).toBe(c.maxZoom);
    c.zoomAt(0.0001, 0, 0);
    expect(c.zoom).toBe(MIN_ZOOM);
  });

  it('wheel zoom keeps the point under the cursor where it is on screen', () => {
    for (const [nx, ny] of [[0.6, -0.4], [-0.7, 0.5], [0, 0]]) {
      const c = new Camera();
      c.quarter = 2;
      const aspect = 16 / 9;
      c.viewProj(aspect);
      const before = c.ray(nx, ny, aspect);
      const p = before.origin.map((v, k) => v + before.dir[k] * 100) as [number, number, number];
      c.zoomAt(0.6, nx, ny);
      const after = project(c.viewProj(aspect), p);
      expect(after[0]).toBeCloseTo(nx, 6);
      expect(after[1]).toBeCloseTo(ny, 6);
    }
  });

  it('closest zoom shows a 720 px tall person at least 40 px tall', () => {
    const c = new Camera();
    c.zoom = MIN_ZOOM;
    const m = c.viewProj(16 / 9);
    const [x, , z] = c.target;
    const feet = project(m, [x, 0, z]);
    const head = project(m, [x, FIGURE_HEIGHT, z]);
    // NDC spans 2 units over the viewport height, so the difference in NDC y maps to pixels by 720 / 2.
    expect(((head[1] - feet[1]) * 720) / 2).toBeGreaterThanOrEqual(40);
  });

  it('keeps all corners of a 64x40x64 box centred on target inside NDC depth at default zoom', () => {
    const c = new Camera();
    const [tx, ty, tz] = c.target;
    for (let quarter = 0; quarter < 4; quarter++) {
      c.quarter = quarter;
      const m = c.viewProj(16 / 9);
      for (const sx of [-32, 32])
        for (const sy of [-20, 20])
          for (const sz of [-32, 32]) {
            const ndcZ = project(m, [tx + sx, ty + sy, tz + sz])[2];
            expect(ndcZ).toBeGreaterThanOrEqual(-1);
            expect(ndcZ).toBeLessThanOrEqual(1);
          }
    }
  });

  it('pan moves the target on the ground plane', () => {
    const c = new Camera();
    const [x0, y0, z0] = c.target;
    c.pan(0.1, -0.05);
    expect(c.target[1]).toBe(y0);
    expect(c.target[0] !== x0 || c.target[2] !== z0).toBe(true);
  });
});

describe('Camera picking ray', () => {
  it('the centre ray passes through the target', () => {
    const c = new Camera();
    const { origin, dir } = c.ray(0, 0, 1.5);
    // The origin sits one eye distance behind the target, so stepping forward reaches it.
    const p = origin.map((v, k) => v + dir[k] * 200);
    p.forEach((v, k) => expect(v).toBeCloseTo(c.target[k], 6));
  });

  it('rays agree with viewProj when the projection has an NDC offset', () => {
    const c = new Camera();
    c.quarter = 1;
    c.offset = [0.3, -0.2];
    const aspect = 4 / 3;
    const m = c.viewProj(aspect);
    for (const [nx, ny] of [[-0.8, 0.6], [0.3, -0.9]]) {
      const { origin, dir } = c.ray(nx, ny, aspect);
      const q = project(m, origin.map((v, k) => v + dir[k] * 7) as [number, number, number]);
      expect(q[0]).toBeCloseTo(nx, 6);
      expect(q[1]).toBeCloseTo(ny, 6);
    }
  });

  it('rays agree with viewProj: projecting a ray point returns the NDC it was cast from', () => {
    const c = new Camera();
    c.quarter = 3;
    const aspect = 16 / 9;
    const m = c.viewProj(aspect);
    for (const [nx, ny] of [[-0.8, 0.6], [0.3, -0.9], [0.99, 0.99]]) {
      const { origin, dir } = c.ray(nx, ny, aspect);
      const q = project(m, origin.map((v, k) => v + dir[k] * 7) as [number, number, number]);
      expect(q[0]).toBeCloseTo(nx, 6);
      expect(q[1]).toBeCloseTo(ny, 6);
    }
  });

  it('fitPoints keeps all 8 corners of the land box inside a 0.88 NDC span for 16:9 and 4:3, at every yaw', () => {
    const lo: [number, number, number] = [18, 0, 14];
    const hi: [number, number, number] = [46, 22, 50];
    const corners: [number, number, number][] = [];
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) corners.push([x, y, z]);
    for (const aspect of [16 / 9, 4 / 3])
      for (let quarter = 0; quarter < 4; quarter++) {
        const c = new Camera();
        c.quarter = quarter;
        c.fitPoints(corners, [0, 0], [1.76, 1.76], aspect);
        const m = c.viewProj(aspect);
        for (const p of corners) {
          const [nx, ny] = project(m, p);
          // Float32 projection: allow a millionth of rounding past the span.
          expect(Math.abs(nx)).toBeLessThanOrEqual(0.88 + 1e-6);
          expect(Math.abs(ny)).toBeLessThanOrEqual(0.88 + 1e-6);
        }
      }
  });

  it('fitPoints centres the projected bounds on the requested NDC point', () => {
    const pts: [number, number, number][] = [
      [18, 0, 14],
      [46, 0, 14],
      [18, 22, 50],
      [46, 22, 50],
    ];
    const c = new Camera();
    c.fitPoints(pts, [0.25, -0.3], [1.2, 1.2], 16 / 9);
    const m = c.viewProj(16 / 9);
    const ndc = pts.map((p) => project(m, p));
    const cx = (Math.min(...ndc.map((q) => q[0])) + Math.max(...ndc.map((q) => q[0]))) / 2;
    const cy = (Math.min(...ndc.map((q) => q[1])) + Math.max(...ndc.map((q) => q[1]))) / 2;
    expect(cx).toBeCloseTo(0.25, 6);
    expect(cy).toBeCloseTo(-0.3, 6);
  });
});
