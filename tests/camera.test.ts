import { describe, it, expect } from 'vitest';
import { Camera } from '../src/render/camera';

// Column-major 4x4 times vec4 (w assumed 1 for orthographic).
function project(m: Float32Array, p: number[]): number[] {
  const out = [0, 0, 0];
  for (let r = 0; r < 3; r++) out[r] = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
  return out;
}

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

  it('clamps zoom to 8..200', () => {
    const c = new Camera();
    c.zoomBy(1000);
    expect(c.zoom).toBe(200);
    c.zoomBy(0.0001);
    expect(c.zoom).toBe(8);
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
