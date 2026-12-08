import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { step, hash } from '../src/sim/sim';
import { explode, SUPPORT_INTERVAL } from '../src/sim/structural';

function withFloor(w: World): World {
  for (let x = 0; x < w.w; x++) for (let z = 0; z < w.d; z++) w.set(x, 0, z, Mat.ROCK);
  return w;
}

function fill(w: World, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: number): void {
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) w.set(x, y, z, mat);
}

// Pillar at x=5 (y 1..5) with a beam at y=5 running x 6..9, attached at (5,5,5).
function pillarAndBeam(w: World): void {
  fill(w, 5, 5, 1, 5, 5, 5, Mat.ROCK);
  fill(w, 6, 9, 5, 5, 5, 5, Mat.ROCK);
}

function mass(w: World): number {
  let n = 0;
  for (const c of w.cells) if (c !== Mat.AIR) n++;
  for (const ch of w.chunks) n += ch.cells.length;
  return n;
}

function countWhere(w: World, pred: (m: number, y: number) => boolean): number {
  let n = 0;
  for (let y = 0; y < w.h; y++)
    for (let z = 0; z < w.d; z++)
      for (let x = 0; x < w.w; x++) if (pred(w.get(x, y, z), y)) n++;
  return n;
}

describe('explode', () => {
  it('carves a sphere out of solid rock', () => {
    const w = new World(20, 20, 20, 7);
    fill(w, 0, 19, 0, 19, 0, 19, Mat.ROCK);
    explode(w, 10, 10, 10, 3);
    let carved = 0;
    for (let y = 0; y < w.h; y++)
      for (let z = 0; z < w.d; z++)
        for (let x = 0; x < w.w; x++) {
          const d = Math.hypot(x - 10, y - 10, z - 10);
          const m = w.get(x, y, z);
          if (d <= 3) {
            expect(m === Mat.AIR || m === Mat.GRAVEL).toBe(true);
            if (m === Mat.AIR) carved++;
          } else {
            expect(m).toBe(Mat.ROCK);
          }
        }
    expect(carved).toBeGreaterThan(0);
  });

  it('leaves water and sand alone and turns gas into fire', () => {
    const w = new World(20, 20, 20, 3);
    w.set(10, 10, 10, Mat.WATER);
    w.set(11, 10, 10, Mat.SAND);
    w.set(10, 11, 10, Mat.GAS);
    explode(w, 10, 10, 10, 3);
    expect(w.get(10, 10, 10)).toBe(Mat.WATER);
    expect(w.get(11, 10, 10)).toBe(Mat.SAND);
    expect(w.get(10, 11, 10)).toBe(Mat.FIRE);
    expect(w.meta[w.idx(10, 11, 10)]).toBe(6);
  });
});

describe('settleStructures', () => {
  it('keeps an anchored pillar and beam in place', () => {
    const w = withFloor(new World(16, 12, 16, 1));
    pillarAndBeam(w);
    const before = w.cells.slice();
    for (let t = 0; t < 50; t++) step(w);
    expect(w.cells).toEqual(before);
    expect(w.chunks).toHaveLength(0);
  });

  it('detaches a floating block, which falls and crumbles to gravel', () => {
    const w = withFloor(new World(16, 12, 16, 5));
    fill(w, 4, 5, 6, 7, 4, 5, Mat.ROCK);
    step(w);
    expect(w.chunks).toHaveLength(1);
    expect(w.chunks[0].cells).toHaveLength(8);
    expect(w.get(4, 6, 4)).toBe(Mat.AIR);
    expect(w.get(5, 7, 5)).toBe(Mat.AIR);
    for (let t = 0; t < 100; t++) step(w);
    expect(w.chunks).toHaveLength(0);
    expect(countWhere(w, (m) => m === Mat.GRAVEL)).toBe(8);
    expect(countWhere(w, (m, y) => y > 4 && m !== Mat.AIR)).toBe(0);
    expect(countWhere(w, (m, y) => m === Mat.ROCK && y >= 1)).toBe(0);
  });

  it('crumbles a detached pillar and beam to gravel at floor level after its base is cut', () => {
    const w = withFloor(new World(16, 12, 16, 9));
    pillarAndBeam(w);
    explode(w, 5, 1, 5, 1.5);
    for (let t = 0; t < 200; t++) step(w);
    expect(w.chunks).toHaveLength(0);
    expect(countWhere(w, (m, y) => m === Mat.ROCK && y >= 1)).toBe(0);
    for (let x = 6; x <= 9; x++) {
      let low = false;
      for (let y = 0; y <= 1; y++) if (w.get(x, y, 5) === Mat.GRAVEL) low = true;
      expect(low, `beam column x=${x} has gravel at floor level`).toBe(true);
    }
  });

  it('crumbles detached soil to sand and lands wood as wood', () => {
    const w = withFloor(new World(16, 12, 16, 2));
    w.set(3, 6, 3, Mat.SOIL);
    w.set(12, 6, 12, Mat.WOOD, 4);
    step(w);
    expect(w.chunks).toHaveLength(2);
    for (let t = 0; t < 100; t++) step(w);
    expect(w.chunks).toHaveLength(0);
    expect(w.get(3, 1, 3)).toBe(Mat.SAND);
    expect(w.get(12, 1, 12)).toBe(Mat.WOOD);
    expect(w.meta[w.idx(12, 1, 12)]).toBe(0);
  });

  it('does not detach rock resting on a sand pile', () => {
    const w = withFloor(new World(16, 12, 16, 4));
    fill(w, 5, 7, 1, 1, 5, 7, Mat.SAND);
    fill(w, 5, 7, 2, 2, 5, 7, Mat.ROCK);
    for (let t = 0; t < 50; t++) step(w);
    expect(w.chunks).toHaveLength(0);
    expect(countWhere(w, (m, y) => m === Mat.ROCK && y === 2)).toBe(9);
  });

  it('conserves cell count while a block falls and crumbles', () => {
    const w = withFloor(new World(16, 12, 16, 6));
    fill(w, 4, 5, 6, 7, 4, 5, Mat.ROCK);
    const m0 = mass(w);
    for (let t = 0; t < 60; t++) {
      step(w);
      expect(mass(w)).toBe(m0);
    }
  });

  it('turns two separate floating blocks into two chunks', () => {
    const w = withFloor(new World(16, 12, 16, 8));
    fill(w, 2, 3, 6, 7, 4, 5, Mat.ROCK);
    fill(w, 10, 11, 6, 7, 4, 5, Mat.ROCK);
    step(w);
    expect(w.chunks).toHaveLength(2);
  });

  it('is deterministic with an explosion mid-run', () => {
    const scenario = (): World => {
      const w = withFloor(new World(24, 16, 24, 42));
      pillarAndBeam(w);
      fill(w, 14, 18, 1, 1, 14, 18, Mat.SAND);
      w.set(20, 1, 20, Mat.WATER);
      fill(w, 3, 4, 10, 11, 18, 19, Mat.ROCK);
      for (let t = 0; t < 200; t++) {
        if (w.tick === 10) explode(w, 12, 6, 12, 3);
        step(w);
      }
      return w;
    };
    expect(hash(scenario())).toBe(hash(scenario()));
  });

  it('runs a support check only on interval ticks', () => {
    const w = withFloor(new World(16, 12, 16, 10));
    w.tick = 1;
    fill(w, 4, 5, 6, 7, 4, 5, Mat.ROCK);
    for (let t = 0; t < SUPPORT_INTERVAL - 1; t++) step(w);
    expect(w.chunks).toHaveLength(0);
    step(w);
    expect(w.chunks).toHaveLength(1);
  });
});
