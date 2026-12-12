import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { Fall, Smoke, emberColour, flameColour, pointInstances, puffColour, steamColour } from '../src/render/particles';
import { VERTEX_BYTES } from '../src/render/mesh';
import { BILLBOARD_BYTES } from '../src/render/particles';
import { FLAME_POINT, SMOKE_POINT } from '../src/render/geometry';
import { LAVA_CRUST } from '../src/sim/reactions';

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

// The same pool with every lava cell crusted over: it smokes but throws no sparks.
function crustedPool(): World {
  const w = lavaPool();
  for (let x = 4; x < 12; x++) for (let z = 4; z < 12; z++) w.set(x, 1, z, Mat.LAVA, LAVA_CRUST);
  return w;
}

// A burning wooden floor on rock, with air above.
function burningFloor(): World {
  const w = new World(16, 24, 16, 7);
  for (let x = 0; x < w.w; x++)
    for (let z = 0; z < w.d; z++) {
      w.set(x, 0, z, Mat.ROCK);
      w.set(x, 1, z, Mat.WOOD, 60);
    }
  return w;
}

function points(v: Uint8Array): number[][] {
  const out: number[][] = [];
  for (let o = 0; o < v.length; o += VERTEX_BYTES) out.push(Array.from(v.subarray(o, o + VERTEX_BYTES)));
  return out;
}

// Highest voxel top (y + 1) over all puff points, or -1 when there are none. A point's y byte is its cell.
function maxTop(v: Uint8Array): number {
  let top = -1;
  for (let o = 0; o < v.length; o += VERTEX_BYTES) top = Math.max(top, v[o + 1] + 1);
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
    const w = crustedPool();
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

  it('emits one 12-byte point per puff', () => {
    const w = lavaPool();
    const s = new Smoke();
    for (let t = 0; t < 50; t++) s.update(w);
    expect(s.count).toBeGreaterThan(0);
    expect(s.vertices().length).toBe(s.count * VERTEX_BYTES);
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

  it('writes only translucent grey points tagged as smoke over crusted lava', () => {
    const w = crustedPool();
    const s = new Smoke();
    for (let t = 0; t < 50; t++) s.update(w);
    const v = s.vertices();
    for (let o = 0; o < v.length; o += VERTEX_BYTES) {
      expect(v[o + 3]).toBe(SMOKE_POINT);
      expect(v[o + 8]).toBeGreaterThan(0);
      expect(v[o + 4]).toBe(v[o + 5]);
      expect(v[o + 5]).toBe(v[o + 6]);
      expect(v[o + 7]).toBeLessThanOrEqual(130);
      expect(v[o + 7]).toBeGreaterThanOrEqual(15);
    }
  });
});

// A quenched pool: one steam cell over lava's place, in a room of air, with rock below.
function steamPool(): World {
  const w = new World(16, 24, 16, 7);
  for (let x = 0; x < w.w; x++)
    for (let z = 0; z < w.d; z++) w.set(x, 0, z, Mat.ROCK);
  for (let x = 4; x < 12; x++) for (let z = 4; z < 12; z++) w.set(x, 1, z, Mat.STEAM);
  return w;
}

describe('steam', () => {
  it('vents white puffs from steam cells, not from air above lava', () => {
    const w = steamPool();
    const s = new Smoke();
    for (let t = 0; t < 40; t++) s.update(w);
    expect(s.count).toBeGreaterThan(0);
    const v = s.vertices();
    for (let o = 0; o < v.length; o += VERTEX_BYTES) {
      expect(v[o + 3]).toBe(SMOKE_POINT);
      expect(v[o + 4]).toBeGreaterThan(230); // white, not grey smoke
      expect(v[o + 5]).toBeGreaterThan(230);
      expect(v[o + 6]).toBeGreaterThan(230);
    }
  });

  it('has its own budget, so a full smoke list does not starve it', () => {
    const w = steamPool();
    const s = new Smoke(0);
    for (let t = 0; t < 40; t++) s.update(w);
    expect(s.count).toBeGreaterThan(0);
  });

  it('rises a cell a tick, faster than smoke, and fades to nothing', () => {
    const w = new World(8, 24, 8, 3);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 0, z, Mat.ROCK);
    w.set(4, 1, 4, Mat.STEAM);
    const s = new Smoke();
    s.update(w);
    const first = maxTop(s.vertices());
    s.update(w);
    expect(maxTop(s.vertices())).toBeGreaterThan(first);
    expect(steamColour(0, 20)[3]).toBeGreaterThan(steamColour(10, 20)[3]);
    expect(steamColour(20, 20)[3]).toBe(0);
  });
});

describe('billboard instances', () => {
  it('one 24-byte instance per point, centred on the puff cell, with its colour and half size', () => {
    const w = new World(8, 8, 8, 1);
    w.set(4, 2, 4, Mat.LAVA, LAVA_CRUST);
    const s = new Smoke();
    for (let t = 0; t < 40; t++) s.update(w);
    const bytes = pointInstances(s.vertices());
    expect(bytes.length).toBe(s.count * BILLBOARD_BYTES);
    const f = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    for (let k = 0; k < s.count; k++) {
      const [x, y, z] = [f[k * 6], f[k * 6 + 1], f[k * 6 + 2]];
      for (const c of [x, y, z]) expect(Math.abs(c - Math.floor(c) - 0.5)).toBeLessThan(0.01);
      // Smoke grows from 0.3 to 0.6 voxels half width as it ages, square.
      expect(f[k * 6 + 3]).toBeGreaterThanOrEqual(0.29);
      expect(f[k * 6 + 3]).toBeLessThanOrEqual(0.61);
      expect(f[k * 6 + 4]).toBe(f[k * 6 + 3]);
    }
  });
});

describe('fire', () => {
  it('a burning floor throws flames, sparks and a sooty plume', () => {
    const s = new Smoke();
    const w = burningFloor();
    for (let t = 0; t < 60; t++) s.update(w);
    const pts = points(s.vertices());
    const flames = pts.filter((p) => p[3] === FLAME_POINT);
    const sparks = pts.filter((p) => p[3] === SMOKE_POINT && p[4] === 255 && p[5] > 40);
    const plume = pts.filter((p) => p[3] === SMOKE_POINT && p[4] === p[5] && p[4] < 60);
    expect(flames.length).toBeGreaterThan(0);
    expect(sparks.length).toBeGreaterThan(0);
    expect(plume.length).toBeGreaterThan(0);
    expect(s.count).toBe(pts.length);
  });

  it('burning grass and leaves smoke too, unlit ones do not', () => {
    const field = (meta: number): World => {
      const w = new World(16, 24, 16, 7);
      for (let x = 0; x < w.w; x++)
        for (let z = 0; z < w.d; z++) {
          w.set(x, 0, z, Mat.ROCK);
          w.set(x, 1, z, Mat.LEAF, meta);
        }
      return w;
    };
    const lit = new Smoke();
    const unlit = new Smoke();
    for (let t = 0; t < 40; t++) {
      lit.update(field(8));
      unlit.update(field(0));
    }
    expect(lit.count).toBeGreaterThan(0);
    expect(unlit.count).toBe(0);
  });

  it('draws a flame as a tongue taller than wide and everything else as a square', () => {
    const s = new Smoke();
    const w = burningFloor();
    for (let t = 0; t < 60; t++) s.update(w);
    const v = s.vertices();
    const tags = points(v).map((p) => p[3]);
    const bytes = pointInstances(v);
    const f = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    expect(tags).toContain(FLAME_POINT);
    tags.forEach((tag, k) => {
      if (tag === FLAME_POINT) expect(f[k * 6 + 4]).toBeGreaterThan(f[k * 6 + 3]);
      else expect(f[k * 6 + 4]).toBe(f[k * 6 + 3]);
    });
  });

  it('flames lick upward as they age, and hold still with reduced motion', () => {
    const w = new World(8, 24, 8, 3);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) w.set(x, 0, z, Mat.ROCK);
    w.set(4, 1, 4, Mat.FIRE, 5);
    const heights = (calm: boolean): number[] => {
      const s = new Smoke();
      s.reducedMotion = calm;
      const out: number[] = [];
      for (let t = 0; t < 30; t++) {
        s.update(w);
        for (const p of points(s.vertices())) if (p[3] === FLAME_POINT) out.push(p[1] + p[10] / 255);
      }
      return out;
    };
    const lively = heights(false);
    const calm = heights(true);
    expect(Math.max(...lively) - Math.min(...lively)).toBeGreaterThan(0.4);
    expect(Math.max(...calm) - Math.min(...calm)).toBeLessThan(0.01);
  });

  it('flame colour runs white-yellow to red and fades; sparks run yellow to dull red and fade', () => {
    expect(flameColour(0, 12).slice(0, 3)).toEqual([255, 236, 150]);
    expect(flameColour(12, 12)[3]).toBe(0);
    expect(flameColour(6, 12)[1]).toBeLessThan(flameColour(0, 12)[1]);
    expect(emberColour(0, 30)[1]).toBeGreaterThan(emberColour(30, 30)[1]);
    expect(emberColour(30, 30)[3]).toBe(0);
  });

  it('throws sparks from runny lava only, never with reduced motion, and keeps them bounded', () => {
    const sparks = (w: World, calm = false): number => {
      const s = new Smoke();
      s.reducedMotion = calm;
      for (let t = 0; t < 200; t++) s.update(w);
      return points(s.vertices()).filter((p) => p[4] === 255 && p[5] > 40).length;
    };
    expect(sparks(lavaPool())).toBeGreaterThan(0);
    expect(sparks(lavaPool(), true)).toBe(0);
    expect(sparks(crustedPool())).toBe(0);
    const s = new Smoke();
    const w = lavaPool();
    for (let t = 0; t < 400; t++) s.update(w);
    expect(points(s.vertices()).filter((p) => p[4] === 255 && p[5] > 40).length).toBeLessThanOrEqual(300);
  });
});

describe('burst', () => {
  it('a death by fire throws flames, sparks and sooty smoke around the cell, within the budgets', () => {
    const w = burningFloor();
    const s = new Smoke(5);
    s.burst(w, 8, 2, 8);
    const pts = points(s.vertices());
    expect(pts.filter((p) => p[3] === FLAME_POINT).length).toBeGreaterThan(0);
    expect(pts.filter((p) => p[3] === SMOKE_POINT && p[4] === 255).length).toBe(4); // the sparks
    expect(s.count).toBeLessThanOrEqual(5 + 4); // maxPuffs for flames and smoke, plus the spark budget
    for (const p of pts) {
      expect(Math.abs(p[0] - 8)).toBeLessThanOrEqual(1);
      expect(Math.abs(p[2] - 8)).toBeLessThanOrEqual(1);
    }
  });

  it('throws no sparks with reduced motion', () => {
    const s = new Smoke();
    s.reducedMotion = true;
    s.burst(burningFloor(), 8, 2, 8);
    expect(points(s.vertices()).filter((p) => p[3] === SMOKE_POINT && p[4] === 255).length).toBe(0);
  });
});

describe('Fall', () => {
  const spec = { count: 40, x0: 0, z0: 0, x1: 9, z1: 9, top: 20, speed: 10, drift: 0.5, half: [0.1, 0.4, 0.1] as const, rgba: [1, 2, 3, 4], seed: 7 };
  const BYTES = spec.count * BILLBOARD_BYTES; // one billboard per particle

  it('draws one streak billboard per particle, taller than wide, and moves with frame time', () => {
    const f = new Fall(spec);
    const before = f.instances().slice();
    expect(before.length).toBe(BYTES);
    const fl = new Float32Array(before.buffer, 0, 5);
    expect(fl[3]).toBeCloseTo(0.1);
    expect(fl[4]).toBeCloseTo(0.4);
    f.update(0.5);
    expect(f.instances()).not.toEqual(before);
  });

  it('is deterministic for a seed and keeps its count when particles reach the ground', () => {
    const a = new Fall(spec);
    const b = new Fall(spec);
    a.update(0.3);
    b.update(0.3);
    expect(a.instances().slice()).toEqual(b.instances().slice());
    a.update(100);
    expect(a.instances().length).toBe(BYTES);
  });
});

