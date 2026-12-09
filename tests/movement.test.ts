import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { step } from '../src/sim/sim';
import { LAVA_CRUST } from '../src/sim/reactions';

function withFloor(w: World): World {
  for (let x = 0; x < w.w; x++) for (let z = 0; z < w.d; z++) w.set(x, 0, z, Mat.ROCK);
  return w;
}

function run(w: World, n: number): void {
  for (let i = 0; i < n; i++) step(w);
}

function countNonAir(w: World): number {
  let n = 0;
  for (const c of w.cells) if (c !== Mat.AIR) n++;
  return n;
}

function countMat(w: World, mat: number): number {
  let n = 0;
  for (const c of w.cells) if (c === mat) n++;
  return n;
}

function columnHeight(w: World, x: number, z: number): number {
  for (let y = w.h - 1; y >= 0; y--) if (w.get(x, y, z) !== Mat.AIR) return y + 1;
  return 0;
}

describe('movement', () => {
  it('sand falls to the floor and stops', () => {
    const w = withFloor(new World(5, 8, 5, 1));
    w.set(2, 5, 2, Mat.SAND);
    run(w, 20);
    expect(w.get(2, 1, 2)).toBe(Mat.SAND);
    expect(countMat(w, Mat.SAND)).toBe(1);
  });

  it('a sand column on a flat floor spreads into a pile (no column 3 high)', () => {
    const w = withFloor(new World(16, 10, 16, 7));
    for (let y = 1; y <= 8; y++) w.set(8, y, 8, Mat.SAND);
    run(w, 200);
    let maxStack = 0;
    for (let x = 0; x < w.w; x++) {
      for (let z = 0; z < w.d; z++) {
        let n = 0;
        for (let y = 0; y < w.h; y++) if (w.get(x, y, z) === Mat.SAND) n++;
        maxStack = Math.max(maxStack, n);
      }
    }
    expect(maxStack).toBeLessThan(3);
    expect(countMat(w, Mat.SAND)).toBe(8);
  });

  it('water poured in a rock basin levels out', () => {
    const w = new World(10, 12, 10, 3);
    // Rock floor and walls around an 8x8 interior.
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++)
        for (let y = 0; y < w.h; y++) {
          const wall = x === 0 || z === 0 || x === w.w - 1 || z === w.d - 1 || y === 0;
          if (wall && y < 10) w.set(x, y, z, Mat.ROCK);
        }
    // 16 columns x 8 cells = 128 water, mean interior height 2.
    for (let x = 3; x <= 6; x++)
      for (let z = 3; z <= 6; z++)
        for (let y = 1; y <= 8; y++) w.set(x, y, z, Mat.WATER);
    const before = countNonAir(w);
    run(w, 500);
    expect(countNonAir(w)).toBe(before);
    let lo = Infinity;
    let hi = -Infinity;
    for (let x = 1; x <= 8; x++)
      for (let z = 1; z <= 8; z++) {
        const hgt = columnHeight(w, x, z);
        lo = Math.min(lo, hgt);
        hi = Math.max(hi, hgt);
      }
    expect(hi - lo).toBeLessThanOrEqual(1);
  });

  function flatPool(): World {
    const w = new World(10, 8, 10, 4);
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++)
        for (let y = 0; y < w.h; y++) {
          const wall = x === 0 || z === 0 || x === w.w - 1 || z === w.d - 1 || y === 0;
          if (wall && y < 6) w.set(x, y, z, Mat.ROCK);
        }
    for (let x = 1; x <= 8; x++)
      for (let z = 1; z <= 8; z++) for (let y = 1; y <= 3; y++) w.set(x, y, z, Mat.WATER);
    return w;
  }

  it('still water is still', () => {
    const w = flatPool();
    const start = Uint8Array.from(w.cells);
    run(w, 100);
    expect(w.cells).toEqual(start);
  });

  it('a 1-cell bump on a flat pool does not wander', () => {
    // Position (x,z) of the water cell sitting above the pool surface (y=4).
    const bumpAt = (w: World): string => {
      for (let x = 0; x < w.w; x++)
        for (let z = 0; z < w.d; z++) if (w.get(x, 4, z) === Mat.WATER) return `${x},${z}`;
      return 'none';
    };
    const w = flatPool();
    w.set(4, 4, 4, Mat.WATER);
    run(w, 5);
    const at = bumpAt(w);
    expect(at).not.toBe('none');
    run(w, 100);
    expect(bumpAt(w)).toBe(at);
  });

  // 1-wide rock channel (x 1..12, z 1) holding a slope-1 staircase of `mat`, heights 6..1.
  function staircase(mat: number): World {
    const w = new World(14, 10, 3, 5);
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++)
        for (let y = 0; y < 8; y++) {
          const wall = y === 0 || z !== 1 || x === 0 || x === w.w - 1;
          if (wall) w.set(x, y, z, Mat.ROCK);
        }
    for (let i = 0; i < 12; i++) for (let y = 1; y <= Math.max(1, 6 - i); y++) w.set(i + 1, y, 1, mat);
    return w;
  }

  function channelRange(w: World): number {
    let lo = Infinity;
    let hi = -Infinity;
    for (let x = 1; x <= 12; x++) {
      const hgt = columnHeight(w, x, 1);
      lo = Math.min(lo, hgt);
      hi = Math.max(hi, hgt);
    }
    return hi - lo;
  }

  it('a staircase of water levels out', () => {
    const w = staircase(Mat.WATER);
    const before = countMat(w, Mat.WATER);
    run(w, 600);
    expect(countMat(w, Mat.WATER)).toBe(before);
    expect(channelRange(w)).toBeLessThanOrEqual(1);
  });

  it('crusted lava is stiff: the same staircase keeps its slope', () => {
    const w = staircase(Mat.LAVA);
    for (let i = 0; i < w.cells.length; i++) if (w.cells[i] === Mat.LAVA) w.meta[i] = LAVA_CRUST;
    run(w, 600);
    expect(channelRange(w)).toBe(5);
  });

  it('hot lava runs like a slow liquid: the staircase levels out', () => {
    const w = staircase(Mat.LAVA);
    const before = countMat(w, Mat.LAVA);
    run(w, 4 * LAVA_CRUST - 20); // before the first surface cell crusts (and may then set)
    expect(countMat(w, Mat.LAVA)).toBe(before);
    expect(channelRange(w)).toBeLessThanOrEqual(1);
  });

  it('sand sinks through water', () => {
    const w = withFloor(new World(5, 10, 5, 5));
    for (let x = 1; x <= 3; x++)
      for (let z = 1; z <= 3; z++)
        for (let y = 1; y <= 3; y++) w.set(x, y, z, Mat.WATER);
    w.set(2, 8, 2, Mat.SAND);
    run(w, 100);
    // Sand sinks to the floor layer (it may slide sideways on the way down).
    let sandOnFloor = 0;
    for (let x = 0; x < w.w; x++) for (let z = 0; z < w.d; z++) if (w.get(x, 1, z) === Mat.SAND) sandOnFloor++;
    expect(sandOnFloor).toBe(1);
    expect(countMat(w, Mat.SAND)).toBe(1);
  });

  it('oil ends above water', () => {
    const w = withFloor(new World(5, 10, 5, 9));
    for (let x = 1; x <= 3; x++)
      for (let z = 1; z <= 3; z++) {
        for (let y = 1; y <= 3; y++) w.set(x, y, z, Mat.WATER);
        for (let y = 5; y <= 6; y++) w.set(x, y, z, Mat.OIL);
      }
    run(w, 200);
    let waterSum = 0;
    let waterN = 0;
    let oilSum = 0;
    let oilN = 0;
    for (let y = 0; y < w.h; y++)
      for (let x = 0; x < w.w; x++)
        for (let z = 0; z < w.d; z++) {
          const m = w.get(x, y, z);
          if (m === Mat.WATER) {
            waterSum += y;
            waterN++;
          }
          if (m === Mat.OIL) {
            oilSum += y;
            oilN++;
          }
        }
    expect(waterN).toBe(27);
    expect(oilN).toBe(18);
    expect(oilSum / oilN).toBeGreaterThan(waterSum / waterN);
  });

  it('steam rises to the ceiling', () => {
    const w = new World(6, 8, 6, 11);
    w.set(3, 1, 3, Mat.STEAM);
    // 20 ticks, not 200: steam condenses at 1/400 per tick, so a 200-tick run kept its steam only by rng luck.
    run(w, 20);
    let steamCells = 0;
    for (let y = 0; y < w.h; y++)
      for (let x = 0; x < w.w; x++)
        for (let z = 0; z < w.d; z++)
          if (w.get(x, y, z) === Mat.STEAM) {
            steamCells++;
            expect(y).toBe(w.h - 1);
          }
    expect(steamCells).toBe(1);
  });

  it('lava spreads slower than water', () => {
    const extent = (mat: number): number => {
      const w = withFloor(new World(16, 6, 16, 42));
      w.set(8, 1, 8, mat);
      let maxDist = 0;
      for (let t = 0; t < 30; t++) {
        step(w);
        for (let x = 0; x < w.w; x++)
          for (let z = 0; z < w.d; z++)
            if (w.get(x, 1, z) === mat)
              maxDist = Math.max(maxDist, Math.abs(x - 8), Math.abs(z - 8));
      }
      return maxDist;
    };
    expect(extent(Mat.WATER)).toBeGreaterThan(extent(Mat.LAVA));
  });

  it('movement conserves total non-air cell count in a closed world', () => {
    const w = new World(12, 12, 12, 21);
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++) w.set(x, 0, z, Mat.ROCK);
    // Inert mix only: lava/steam/fire react (burn-out and quenching change counts by design). Sand and ash are left
    // out: a liquid film on sand soaks away (reactions.ts soak) and water beside ash turns to mud, both by design.
    const movable = [Mat.WATER, Mat.OIL, Mat.GAS, Mat.GRAVEL];
    for (let x = 0; x < w.w; x++)
      for (let y = 1; y < w.h; y++)
        for (let z = 0; z < w.d; z++)
          if (w.rng.float() < 0.3) w.set(x, y, z, movable[w.rng.int(movable.length)]);
    const before = countNonAir(w);
    run(w, 200);
    expect(countNonAir(w)).toBe(before);
  });
});
