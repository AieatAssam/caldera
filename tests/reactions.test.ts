import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { hash, step } from '../src/sim/sim';
import {
  react,
  LAVA_CRUST,
  FLAME_TICKS,
  GAS_FLASH_TICKS,
  OIL_BURN_TICKS,
  WOOD_BURN_TICKS,
} from '../src/sim/reactions';

function fillBox(w: World, mat: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) w.set(x, y, z, mat);
}

// A world that is all rock: carve air/cells out of it so nothing else touches the cells under test.
function rockWorld(w: number, h: number, d: number, seed: number): World {
  const world = new World(w, h, d, seed);
  fillBox(world, Mat.ROCK, 0, 0, 0, w - 1, h - 1, d - 1);
  return world;
}

function countMat(w: World, mat: number): number {
  let n = 0;
  for (const c of w.cells) if (c === mat) n++;
  return n;
}

describe('reactions', () => {
  it('lava next to water makes one steam and obsidian (one water per lava per tick)', () => {
    const w = new World(5, 4, 5, 1);
    w.set(2, 1, 2, Mat.LAVA);
    w.set(3, 1, 2, Mat.WATER);
    w.set(1, 1, 2, Mat.WATER);
    react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.OBSIDIAN);
    expect(countMat(w, Mat.STEAM)).toBe(1);
    expect(countMat(w, Mat.WATER)).toBe(1);
    expect(countMat(w, Mat.LAVA)).toBe(0);
  });

  it('lava with an air neighbour ages to a crust (meta), and only crust cools to rock', () => {
    const w = new World(5, 4, 5, 2);
    const i = w.idx(2, 1, 2);
    w.set(2, 1, 2, Mat.LAVA);
    let t = 0;
    for (; w.meta[i] < LAVA_CRUST; t++, w.tick++) {
      react(w);
      expect(w.cells[i]).toBe(Mat.LAVA);
    }
    // One age step every 4 ticks with an air face.
    expect(t).toBeGreaterThan(4 * (LAVA_CRUST - 1));
    expect(t).toBeLessThanOrEqual(4 * LAVA_CRUST);
    for (t = 0; t < 6000 && w.cells[i] === Mat.LAVA; t++, w.tick++) react(w);
    expect(w.cells[i]).toBe(Mat.ROCK);
  });

  it('buried lava keeps its heat', () => {
    const w = rockWorld(5, 5, 5, 3);
    w.set(2, 1, 2, Mat.LAVA);
    for (let t = 0; t < 1000; t++, w.tick++) react(w);
    expect(w.meta[w.idx(2, 1, 2)]).toBe(0);
  });

  it('lava with lava above, or with no air neighbour, does not cool', () => {
    const w = rockWorld(5, 5, 5, 3);
    w.set(3, 1, 2, Mat.AIR);
    w.set(2, 1, 2, Mat.LAVA);
    w.set(2, 2, 2, Mat.LAVA);
    for (let t = 0; t < 6000; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.LAVA);
    expect(w.get(2, 2, 2)).toBe(Mat.LAVA);
  });

  it('wood next to lava ignites, then burns down to ash after WOOD_BURN_TICKS', () => {
    const w = rockWorld(5, 4, 5, 4);
    const i = w.idx(2, 1, 2);
    w.set(3, 1, 2, Mat.LAVA);
    w.set(2, 1, 2, Mat.WOOD);
    for (let t = 0; t < 2000 && w.meta[i] === 0; t++) react(w);
    expect(w.cells[i]).toBe(Mat.WOOD);
    expect(w.meta[i]).toBe(WOOD_BURN_TICKS);
    for (let t = 0; t < WOOD_BURN_TICKS - 1; t++) react(w);
    expect(w.cells[i]).toBe(Mat.WOOD);
    react(w);
    expect(w.cells[i]).toBe(Mat.ASH);
  });

  it('oil next to lava ignites, then burns out to air after OIL_BURN_TICKS', () => {
    const w = rockWorld(5, 4, 5, 5);
    const i = w.idx(2, 1, 2);
    w.set(3, 1, 2, Mat.LAVA);
    w.set(2, 1, 2, Mat.OIL);
    for (let t = 0; t < 2000 && w.meta[i] === 0; t++) react(w);
    expect(w.cells[i]).toBe(Mat.OIL);
    expect(w.meta[i]).toBe(OIL_BURN_TICKS);
    for (let t = 0; t < OIL_BURN_TICKS - 1; t++) react(w);
    expect(w.cells[i]).toBe(Mat.OIL);
    react(w);
    expect(w.cells[i]).toBe(Mat.AIR);
  });

  it('burning wood sets the air above it on fire', () => {
    const w = rockWorld(5, 5, 5, 6);
    w.set(2, 1, 2, Mat.WOOD, WOOD_BURN_TICKS);
    w.set(2, 2, 2, Mat.AIR);
    for (let t = 0; t < 200 && w.get(2, 2, 2) !== Mat.FIRE; t++) react(w);
    expect(w.get(2, 2, 2)).toBe(Mat.FIRE);
    expect(w.meta[w.idx(2, 2, 2)]).toBe(FLAME_TICKS);
  });

  it('gas next to fire flashes over to fire with GAS_FLASH_TICKS', () => {
    const w = new World(5, 4, 5, 7);
    w.set(2, 1, 2, Mat.GAS);
    w.set(3, 1, 2, Mat.FIRE, FLAME_TICKS);
    react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.FIRE);
    expect(w.meta[w.idx(2, 1, 2)]).toBe(GAS_FLASH_TICKS);
  });

  it('fire next to water goes out', () => {
    const w = new World(5, 4, 5, 8);
    w.set(2, 1, 2, Mat.FIRE, FLAME_TICKS);
    w.set(3, 1, 2, Mat.WATER);
    react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.AIR);
  });

  it('fire burns out after FLAME_TICKS', () => {
    const w = new World(5, 4, 5, 9);
    w.set(2, 1, 2, Mat.FIRE, FLAME_TICKS);
    for (let t = 0; t < FLAME_TICKS - 1; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.FIRE);
    react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.AIR);
  });

  it('burning wood next to water stops burning but stays wood', () => {
    const w = new World(5, 4, 5, 10);
    w.set(2, 1, 2, Mat.WOOD, WOOD_BURN_TICKS);
    w.set(3, 1, 2, Mat.WATER);
    react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.WOOD);
    expect(w.meta[w.idx(2, 1, 2)]).toBe(0);
  });

  it('burning oil next to water keeps burning', () => {
    const w = new World(5, 4, 5, 11);
    w.set(2, 1, 2, Mat.OIL, OIL_BURN_TICKS);
    w.set(3, 1, 2, Mat.WATER);
    react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.OIL);
    expect(w.meta[w.idx(2, 1, 2)]).toBe(OIL_BURN_TICKS - 1);
  });

  it('steam condenses to water', () => {
    const w = new World(5, 4, 5, 12);
    w.set(2, 1, 2, Mat.STEAM);
    for (let t = 0; t < 4000 && w.get(2, 1, 2) === Mat.STEAM; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.WATER);
  });

  it('wildfire: a wood line lit by lava burns to ash', () => {
    const w = new World(12, 4, 3, 11);
    fillBox(w, Mat.ROCK, 0, 0, 0, 11, 0, 2);
    for (let x = 1; x <= 10; x++) w.set(x, 1, 1, Mat.WOOD);
    w.set(0, 1, 1, Mat.LAVA);
    w.set(0, 1, 0, Mat.ROCK);
    w.set(0, 1, 2, Mat.ROCK);
    w.set(0, 2, 1, Mat.ROCK);
    for (let t = 0; t < 1500; t++) react(w);
    expect(countMat(w, Mat.WOOD)).toBe(0);
    expect(countMat(w, Mat.ASH)).toBe(10);
  });

  it('gas flash: a sealed box of gas with one fire ends with no gas', () => {
    const w = rockWorld(7, 5, 7, 13);
    fillBox(w, Mat.GAS, 1, 1, 1, 5, 3, 5);
    w.set(3, 2, 3, Mat.FIRE, FLAME_TICKS);
    for (let t = 0; t < 20; t++) step(w);
    expect(countMat(w, Mat.GAS)).toBe(0);
  });

  it('lava poured into a water pool makes obsidian and steam and consumes lava', () => {
    const w = rockWorld(8, 10, 8, 9);
    fillBox(w, Mat.AIR, 1, 1, 1, 6, 9, 6);
    fillBox(w, Mat.WATER, 2, 1, 2, 5, 2, 5);
    fillBox(w, Mat.LAVA, 3, 6, 3, 4, 6, 4);
    const lavaStart = countMat(w, Mat.LAVA);
    let sawSteam = false;
    let sawObsidian = false;
    for (let t = 0; t < 60; t++) {
      step(w);
      if (countMat(w, Mat.STEAM) > 0) sawSteam = true;
      if (countMat(w, Mat.OBSIDIAN) > 0) sawObsidian = true;
    }
    expect(sawObsidian).toBe(true);
    expect(sawSteam).toBe(true);
    expect(countMat(w, Mat.LAVA)).toBeLessThan(lavaStart);
  });

  it('wood enclosed by water and rock never burns, with lava in the same pool two cells away, over 200 ticks', () => {
    const w = rockWorld(7, 4, 7, 14);
    fillBox(w, Mat.WATER, 1, 1, 1, 5, 2, 5);
    w.set(3, 1, 3, Mat.WOOD);
    w.set(1, 1, 1, Mat.LAVA);
    let sawFire = false;
    for (let t = 0; t < 200; t++) {
      step(w);
      if (countMat(w, Mat.FIRE) > 0) sawFire = true;
    }
    expect(w.get(3, 1, 3)).toBe(Mat.WOOD);
    expect(sawFire).toBe(false);
  });

  it('same seed and setup give identical hash after 300 steps', () => {
    const build = (seed: number): World => {
      const w = new World(16, 10, 16, seed);
      fillBox(w, Mat.ROCK, 0, 0, 0, 15, 0, 15);
      const kinds = [Mat.WOOD, Mat.OIL, Mat.GAS, Mat.LAVA, Mat.WATER, Mat.FIRE, Mat.AIR];
      for (let x = 0; x < w.w; x++)
        for (let y = 1; y < w.h; y++)
          for (let z = 0; z < w.d; z++)
            if (w.rng.float() < 0.3) {
              const m = kinds[w.rng.int(kinds.length)];
              w.set(x, y, z, m, m === Mat.FIRE ? FLAME_TICKS : 0);
            }
      return w;
    };
    const a = build(77);
    const b = build(77);
    for (let t = 0; t < 300; t++) step(a);
    for (let t = 0; t < 300; t++) step(b);
    expect(hash(a)).toBe(hash(b));
  });
});
