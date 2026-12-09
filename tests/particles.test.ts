import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { Fall, Smoke, puffColour } from '../src/render/particles';
import { VERTEX_BYTES } from '../src/render/mesh';
import { BILLBOARD_BYTES } from '../src/render/particles';

// Ground of rock at y=0, a lava pool one cell deep on y=1 (8x8 in the middle), air elsewhere.
function lavaPool(): World {
  const w = new World(16, 24, 16, 7);
  for (let x = 0; x < w.w; x++)
    for (let z = 0; z < w.d; z++) {
      w.set(x, 0, z, Mat.ROCK);
      if (x >= 4 && x < 12 && z >= 4 && z < 12) w.set(x, 1, z, Mat.LAVA);
    }
  return w;
}

// Highest top face (y + 1) over all puff vertices, or -1 when there are none.
function maxTop(v: Uint8Array): number {
  let top = -1;
  for (let o = 0; o < v.length; o += VERTEX_BYTES) top = Math.max(top, v[o + 1]);
  return top;
}

describe('Smoke', () => {
  it('spawns nothing in a world without hot cells', () => {
    const w = new World(16, 24, 16, 7);
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++) {
        w.set(x, 0, z, Mat.ROCK);
        w.set(x, 1, z, Mat.WATER);
      }
    const s = new Smoke();
    for (let t = 0; t < 200; t++) s.update(w);
    expect(s.count).toBe(0);
  });

  it('spawns puffs above a lava pool and lets them rise', () => {
    const w = lavaPool();
    const s = new Smoke();
    for (let t = 0; t < 100; t++) s.update(w);
    expect(s.count).toBeGreaterThan(0);
    expect(maxTop(s.vertices())).toBeGreaterThan(1 + 5);
  });

  it('never lets puffs enter a solid cell', () => {
    const w = lavaPool();
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++) w.set(x, 3, z, Mat.ROCK); // roof two cells above the pool
    const s = new Smoke();
    for (let t = 0; t < 200; t++) s.update(w);
    // Puffs sit in y=2 at the highest; their top face is at most y=3.
    expect(maxTop(s.vertices())).toBeLessThanOrEqual(3);
  });

  it('never exceeds maxPuffs', () => {
    const w = lavaPool();
    const s = new Smoke(10);
    for (let t = 0; t < 200; t++) {
      s.update(w);
      expect(s.count).toBeLessThanOrEqual(10);
    }
    expect(s.count).toBe(10);
  });

  it('leaves the world, its cells, meta and rng untouched', () => {
    const w = lavaPool();
    w.set(5, 2, 5, Mat.WOOD, 40);
    w.set(6, 2, 6, Mat.FIRE, 0);
    const cells = w.cells.slice();
    const meta = w.meta.slice();
    const rng = w.rng.state;
    const tick = w.tick;
    const s = new Smoke();
    for (let t = 0; t < 100; t++) s.update(w);
    expect(s.count).toBeGreaterThan(0);
    expect(w.cells).toEqual(cells);
    expect(w.meta).toEqual(meta);
    expect(w.rng.state).toBe(rng);
    expect(w.tick).toBe(tick);
  });

  it('emits 6 faces x 6 vertices x 12 bytes per puff', () => {
    const w = lavaPool();
    const s = new Smoke();
    for (let t = 0; t < 50; t++) s.update(w);
    expect(s.count).toBeGreaterThan(0);
    expect(s.vertices().length).toBe(s.count * 6 * 6 * VERTEX_BYTES);
  });

  it('fades alpha from young to old', () => {
    const young = puffColour(0, 60);
    const mid = puffColour(30, 60);
    const old = puffColour(60, 60);
    expect(young[3]).toBe(130);
    expect(old[3]).toBe(15);
    expect(mid[3]).toBeLessThan(young[3]);
    expect(mid[3]).toBeGreaterThan(old[3]);
    expect(young[0]).toBe(70);
    expect(old[0]).toBe(150);
  });

  it('writes only translucent grey with zero emissive', () => {
    const w = lavaPool();
    const s = new Smoke();
    for (let t = 0; t < 50; t++) s.update(w);
    const v = s.vertices();
    for (let o = 0; o < v.length; o += VERTEX_BYTES) {
      expect(v[o + 8]).toBe(0);
      expect(v[o + 4]).toBe(v[o + 5]);
      expect(v[o + 5]).toBe(v[o + 6]);
      expect(v[o + 7]).toBeLessThanOrEqual(130);
      expect(v[o + 7]).toBeGreaterThanOrEqual(15);
    }
  });
});

describe('billboard instances', () => {
  it('one 24-byte instance per puff, centred on the puff cell, with its colour', () => {
    const w = new World(8, 8, 8, 1);
    w.set(4, 2, 4, Mat.LAVA);
    const s = new Smoke();
    for (let t = 0; t < 40; t++) s.update(w);
    const bytes = s.instances();
    expect(bytes.length).toBe(s.count * BILLBOARD_BYTES);
    const f = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    for (let k = 0; k < s.count; k++) {
      const [x, y, z] = [f[k * 6], f[k * 6 + 1], f[k * 6 + 2]];
      expect(Number.isInteger(x - 0.5) && Number.isInteger(y - 0.5) && Number.isInteger(z - 0.5)).toBe(true);
      expect(f[k * 6 + 3]).toBe(0.5);
      expect(f[k * 6 + 4]).toBe(0.5);
    }
  });

  it('a falling particle keeps its rgba and half extents in every instance', () => {
    const fall = new Fall({ count: 5, x0: 0, z0: 0, x1: 7, z1: 7, top: 10, speed: 1, drift: 0, half: [0.02, 0.4, 0.02], rgba: [170, 190, 210, 190], seed: 3 });
    const bytes = fall.instances();
    expect(bytes.length).toBe(5 * BILLBOARD_BYTES);
    for (let k = 0; k < 5; k++) {
      const o = k * BILLBOARD_BYTES;
      expect(Array.from(bytes.subarray(o + 20, o + 24))).toEqual([170, 190, 210, 190]);
      const f = new Float32Array(bytes.buffer, bytes.byteOffset + o, 5);
      expect(f[3]).toBeCloseTo(0.02, 6);
      expect(f[4]).toBeCloseTo(0.4, 6);
    }
  });
});

describe('Fall', () => {
  const spec = { count: 40, x0: 0, z0: 0, x1: 9, z1: 9, top: 20, speed: 10, drift: 0.5, half: [0.1, 0.4, 0.1] as const, rgba: [1, 2, 3, 4], seed: 7 };
  const BYTES = spec.count * 36 * VERTEX_BYTES;

  it('draws one box per particle and moves with frame time, not with sim ticks', () => {
    const f = new Fall(spec);
    const before = f.vertices();
    expect(before.length).toBe(BYTES);
    f.update(0.5);
    expect(f.vertices()).not.toEqual(before);
  });

  it('is deterministic for a seed and keeps its count when particles reach the ground', () => {
    const a = new Fall(spec);
    const b = new Fall(spec);
    a.update(0.3);
    b.update(0.3);
    expect(a.vertices()).toEqual(b.vertices());
    a.update(100);
    expect(a.vertices().length).toBe(BYTES);
  });
});

