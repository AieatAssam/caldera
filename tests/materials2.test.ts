import { describe, it, expect } from 'vitest';
import { Mat, PROPS } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { hash, step } from '../src/sim/sim';
import { react, LEAF_BURN_TICKS, OIL_BURN_TICKS } from '../src/sim/reactions';

function fillBox(w: World, mat: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) w.set(x, y, z, mat);
}

// Every cell rock: carve what the test needs out of it.
function rockWorld(w: number, h: number, d: number, seed: number): World {
  const world = new World(w, h, d, seed);
  fillBox(world, Mat.ROCK, 0, 0, 0, w - 1, h - 1, d - 1);
  return world;
}

// Rock floor at y=0, air above.
function floorWorld(w: number, h: number, d: number, seed: number, floor: number = Mat.ROCK): World {
  const world = new World(w, h, d, seed);
  fillBox(world, floor, 0, 0, 0, w - 1, 0, d - 1);
  return world;
}

function countMat(w: World, mat: number): number {
  let n = 0;
  for (const c of w.cells) if (c === mat) n++;
  return n;
}

function run(w: World, n: number): void {
  for (let i = 0; i < n; i++) step(w);
}

describe('leaf', () => {
  it('ignites next to lava about a quarter of the time per tick', () => {
    const N = 400;
    let lit = 0;
    for (let t = 0; t < N; t++) {
      const w = rockWorld(5, 4, 5, 100 + t);
      w.set(3, 1, 2, Mat.LAVA);
      w.set(2, 1, 2, Mat.LEAF);
      react(w);
      if (w.get(2, 1, 2) === Mat.LEAF && w.meta[w.idx(2, 1, 2)] > 0) lit++;
    }
    expect(lit / N).toBeGreaterThan(0.19);
    expect(lit / N).toBeLessThan(0.31);
  });

  it('does not ignite without heat', () => {
    const w = rockWorld(5, 4, 5, 9);
    w.set(2, 1, 2, Mat.LEAF);
    for (let t = 0; t < 200; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.LEAF);
    expect(w.meta[w.idx(2, 1, 2)]).toBe(0);
  });

  it('a burning leaf burns for LEAF_BURN_TICKS, then is air or ash', () => {
    const w = rockWorld(5, 4, 5, 7);
    w.set(2, 2, 2, Mat.LEAF, LEAF_BURN_TICKS);
    for (let t = 0; t < LEAF_BURN_TICKS - 1; t++) react(w);
    expect(w.get(2, 2, 2)).toBe(Mat.LEAF);
    expect(w.meta[w.idx(2, 2, 2)]).toBe(1);
    react(w);
    expect([Mat.AIR, Mat.ASH]).toContain(w.get(2, 2, 2));
  });

  it('burn-out leaves ash about one time in six', () => {
    const N = 600;
    let ash = 0;
    for (let t = 0; t < N; t++) {
      const w = rockWorld(5, 4, 5, 1000 + t);
      w.set(2, 2, 2, Mat.LEAF, LEAF_BURN_TICKS);
      for (let k = 0; k < LEAF_BURN_TICKS; k++) react(w);
      const m = w.get(2, 2, 2);
      expect([Mat.AIR, Mat.ASH]).toContain(m);
      if (m === Mat.ASH) ash++;
    }
    expect(ash / N).toBeGreaterThan(0.1);
    expect(ash / N).toBeLessThan(0.24);
  });

  // A 3x3 canopy at y=5 over a trunk of WOOD at x=5, z=5 rising from the floor.
  function tree(): World {
    const w = floorWorld(12, 10, 12, 3);
    fillBox(w, Mat.WOOD, 5, 1, 5, 5, 4, 5);
    fillBox(w, Mat.LEAF, 4, 5, 4, 6, 5, 6);
    return w;
  }

  it('a canopy attached to a wood trunk stays up', () => {
    const w = tree();
    run(w, 100);
    expect(countMat(w, Mat.LEAF)).toBe(9);
    expect(countMat(w, Mat.WOOD)).toBe(4);
  });

  it('a canopy whose trunk is cut away falls and leaves no leaf behind', () => {
    const w = tree();
    run(w, 20);
    expect(countMat(w, Mat.LEAF)).toBe(9);
    fillBox(w, Mat.AIR, 5, 1, 5, 5, 4, 5);
    run(w, 200);
    expect(countMat(w, Mat.LEAF)).toBe(0);
    expect(w.chunks.length).toBe(0);
  });
});

describe('ice', () => {
  it('melts next to lava about one time in eight per tick', () => {
    const N = 400;
    let melted = 0;
    for (let t = 0; t < N; t++) {
      const w = rockWorld(5, 4, 5, 2000 + t);
      w.set(3, 1, 2, Mat.LAVA);
      w.set(2, 1, 2, Mat.ICE);
      react(w);
      if (w.get(2, 1, 2) === Mat.WATER) melted++;
    }
    expect(melted / N).toBeGreaterThan(0.07);
    expect(melted / N).toBeLessThan(0.19);
  });

  it('melts slowly next to water (about 1 in 4000 per tick per cell)', () => {
    // A row of ice (even x) with water between each pair (odd x): every ice cell touches water. react only, so
    // the water does not move. Expect about 101 * (1 - e^-1) = 64 melts in 4000 ticks.
    const w = rockWorld(201, 3, 3, 11);
    for (let x = 0; x < w.w; x++) w.set(x, 1, 1, x % 2 === 0 ? Mat.ICE : Mat.WATER);
    for (let t = 0; t < 4000; t++) react(w);
    const iceLeft = countMat(w, Mat.ICE);
    const melted = 101 - iceLeft;
    expect(melted).toBeGreaterThan(40);
    expect(melted).toBeLessThan(90);
  });

  it('does not melt in air', () => {
    const w = floorWorld(5, 4, 5, 12);
    w.set(2, 1, 2, Mat.ICE);
    for (let t = 0; t < 2000; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.ICE);
  });

  it('lava next to ice stays lava until meltwater touches it', () => {
    const w = rockWorld(5, 4, 5, 13);
    w.set(2, 1, 2, Mat.LAVA);
    w.set(3, 1, 2, Mat.ICE);
    let ticks = 0;
    while (w.get(3, 1, 2) === Mat.ICE && ticks < 2000) {
      react(w);
      expect(w.get(2, 1, 2)).toBe(Mat.LAVA);
      ticks++;
    }
    expect(w.get(3, 1, 2)).toBe(Mat.WATER);
    for (let t = 0; t < 20 && w.get(2, 1, 2) === Mat.LAVA; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.OBSIDIAN);
  });
});

describe('mud', () => {
  it('forms from water beside ash about one time in three, and uses up the water', () => {
    const N = 300;
    let mud = 0;
    for (let t = 0; t < N; t++) {
      const w = rockWorld(5, 4, 5, 3000 + t);
      w.set(2, 1, 2, Mat.ASH);
      w.set(3, 1, 2, Mat.WATER);
      react(w);
      if (w.get(2, 1, 2) === Mat.MUD) {
        mud++;
        expect(w.get(3, 1, 2)).toBe(Mat.AIR);
      } else {
        expect(w.get(2, 1, 2)).toBe(Mat.ASH);
        expect(w.get(3, 1, 2)).toBe(Mat.WATER);
      }
    }
    expect(mud / N).toBeGreaterThan(0.25);
    expect(mud / N).toBeLessThan(0.42);
  });

  it('one water turns at most one ash into mud per tick', () => {
    let mud = 0;
    for (let t = 0; t < 200; t++) {
      const w = rockWorld(5, 4, 5, 4000 + t);
      w.set(1, 1, 2, Mat.ASH);
      w.set(2, 1, 2, Mat.WATER);
      w.set(3, 1, 2, Mat.ASH);
      react(w);
      const m = countMat(w, Mat.MUD);
      expect(m).toBeLessThanOrEqual(1);
      mud += m;
    }
    expect(mud).toBeGreaterThan(0);
  });

  it('is denser than water: water ends above mud', () => {
    const w = rockWorld(5, 5, 5, 21);
    w.set(2, 1, 2, Mat.WATER);
    w.set(2, 2, 2, Mat.MUD);
    run(w, 10);
    expect(w.get(2, 1, 2)).toBe(Mat.MUD);
    expect(w.get(2, 2, 2)).toBe(Mat.WATER);
  });

  it('gravel sinks through mud', () => {
    const w = rockWorld(5, 6, 5, 22);
    w.set(2, 1, 2, Mat.MUD);
    w.set(2, 2, 2, Mat.AIR);
    w.set(2, 3, 2, Mat.GRAVEL);
    run(w, 10);
    expect(w.get(2, 1, 2)).toBe(Mat.GRAVEL);
    expect(w.get(2, 2, 2)).toBe(Mat.MUD);
  });

  it('a staircase of mud keeps its slope like lava', () => {
    // 1-wide rock channel (x 1..12, z 1) holding a staircase of mud: heights 6,5,4,3,2,1 then 1 x 6 (27 cells).
    const w = new World(14, 10, 3, 5);
    for (let x = 0; x < w.w; x++)
      for (let z = 0; z < w.d; z++)
        for (let y = 0; y < 8; y++) {
          const wall = y === 0 || z !== 1 || x === 0 || x === w.w - 1;
          if (wall) w.set(x, y, z, Mat.ROCK);
        }
    for (let i = 0; i < 12; i++) for (let y = 1; y <= Math.max(1, 6 - i); y++) w.set(i + 1, y, 1, Mat.MUD);
    run(w, 600);
    // Top cells may dry to soil on the way (a cell with no wet side); the slope is the same either way.
    let lo = Infinity;
    let hi = -Infinity;
    let cells = 0;
    for (let x = 0; x < w.w; x++)
      for (let y = 0; y < w.h; y++) {
        const m = w.get(x, y, 1);
        if (m !== Mat.MUD && m !== Mat.SOIL) continue;
        cells++;
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
    expect(cells).toBe(27);
    expect(hi - lo).toBe(5);
  });

  it('bakes to soil next to lava', () => {
    const w = rockWorld(5, 4, 5, 23);
    w.set(2, 1, 2, Mat.MUD);
    w.set(3, 1, 2, Mat.LAVA);
    let ticks = 0;
    while (w.get(2, 1, 2) === Mat.MUD && ticks < 400) {
      react(w);
      ticks++;
    }
    expect(w.get(2, 1, 2)).toBe(Mat.SOIL);
  });

  it('dries to soil when open to air with no wet neighbour', () => {
    const w = rockWorld(5, 4, 5, 24);
    w.set(2, 1, 2, Mat.MUD);
    w.set(2, 2, 2, Mat.AIR);
    let ticks = 0;
    while (w.get(2, 1, 2) === Mat.MUD && ticks < 20000) {
      react(w);
      ticks++;
    }
    expect(w.get(2, 1, 2)).toBe(Mat.SOIL);
  });

  it('a wet neighbour stops mud drying', () => {
    const w = rockWorld(5, 4, 5, 25);
    w.set(2, 1, 2, Mat.MUD);
    w.set(2, 2, 2, Mat.AIR);
    w.set(3, 1, 2, Mat.WATER);
    for (let t = 0; t < 3000; t++) react(w);
    expect(w.get(2, 1, 2)).toBe(Mat.MUD);
  });
});

describe('fumes', () => {
  it('sinks to the floor and does not rise', () => {
    const w = floorWorld(5, 8, 5, 31);
    w.set(2, 5, 2, Mat.FUMES);
    run(w, 50);
    expect(countMat(w, Mat.FUMES)).toBe(1);
    const plane = w.w * w.d;
    for (let i = 0; i < w.cells.length; i++)
      if (w.cells[i] === Mat.FUMES) expect(Math.floor(i / plane)).toBe(1);
  });

  it('pools in a pit and stays there', () => {
    // Rock walls around a one-cell pit at (3, 1..4, 2); three fumes drop into it from above.
    const w = floorWorld(7, 8, 5, 32);
    fillBox(w, Mat.ROCK, 2, 1, 0, 2, 4, 4);
    fillBox(w, Mat.ROCK, 4, 1, 0, 4, 4, 4);
    fillBox(w, Mat.ROCK, 3, 1, 1, 3, 4, 1);
    fillBox(w, Mat.ROCK, 3, 1, 3, 3, 4, 3);
    fillBox(w, Mat.FUMES, 3, 5, 2, 3, 7, 2);
    run(w, 60);
    const plane = w.w * w.d;
    let inPit = 0;
    for (let i = 0; i < w.cells.length; i++) {
      if (w.cells[i] !== Mat.FUMES) continue;
      const x = i % w.w;
      const z = Math.floor(i / w.w) % w.d;
      const y = Math.floor(i / plane);
      expect(x === 3 && z === 2 && y >= 1 && y <= 4).toBe(true);
      inPit++;
    }
    expect(inPit).toBeGreaterThan(0);
  });

  it('dissipates to air eventually', () => {
    const w = rockWorld(6, 6, 6, 33);
    fillBox(w, Mat.AIR, 1, 1, 1, 4, 4, 4);
    let placed = 0;
    for (let x = 1; x <= 4 && placed < 30; x++)
      for (let y = 1; y <= 4 && placed < 30; y++)
        for (let z = 1; z <= 4 && placed < 30; z++, placed++) w.set(x, y, z, Mat.FUMES);
    let steps = 0;
    while (countMat(w, Mat.FUMES) > 0 && steps < 10000) {
      step(w);
      steps++;
    }
    expect(countMat(w, Mat.FUMES)).toBe(0);
  });

  it('does not ignite next to fire', () => {
    const w = rockWorld(5, 4, 5, 34);
    w.set(2, 1, 2, Mat.FUMES);
    w.set(3, 1, 2, Mat.FIRE, 200);
    for (let t = 0; t < 150; t++) {
      react(w);
      expect([Mat.FUMES, Mat.AIR]).toContain(w.get(2, 1, 2));
    }
  });
});

describe('soak-in', () => {
  it('a single-cell film on soil soaks away', () => {
    const w = floorWorld(5, 4, 5, 41, Mat.SOIL);
    w.set(2, 1, 2, Mat.WATER);
    for (let t = 0; t < 400 && countMat(w, Mat.WATER) > 0; t++) react(w);
    expect(countMat(w, Mat.WATER)).toBe(0);
  });

  it('an oil film on sand soaks away too', () => {
    const w = floorWorld(5, 4, 5, 42, Mat.SAND);
    w.set(2, 1, 2, Mat.OIL);
    for (let t = 0; t < 400 && countMat(w, Mat.OIL) > 0; t++) react(w);
    expect(countMat(w, Mat.OIL)).toBe(0);
  });

  it('an oil film beside lava burns out instead of soaking', () => {
    const w = rockWorld(5, 4, 5, 46);
    w.set(2, 0, 2, Mat.SAND);
    w.set(2, 1, 2, Mat.OIL);
    w.set(2, 2, 2, Mat.AIR);
    w.set(3, 1, 2, Mat.LAVA);
    const i = w.idx(2, 1, 2);
    for (let t = 0; t < 2000 && w.meta[i] === 0; t++) react(w);
    expect(w.cells[i]).toBe(Mat.OIL);
    expect(w.meta[i]).toBe(OIL_BURN_TICKS);
    for (let t = 0; t < OIL_BURN_TICKS - 1; t++) react(w);
    expect(w.cells[i]).toBe(Mat.OIL);
    react(w);
    expect(w.cells[i]).toBe(Mat.AIR);
  });

  it('a single-cell film on rock persists', () => {
    const w = floorWorld(5, 4, 5, 43);
    w.set(2, 1, 2, Mat.WATER);
    run(w, 400);
    expect(countMat(w, Mat.WATER)).toBe(1);
  });

  it('a two-cell puddle on soil does not soak', () => {
    const w = floorWorld(5, 4, 5, 44, Mat.SOIL);
    w.set(2, 1, 2, Mat.WATER);
    w.set(3, 1, 2, Mat.WATER);
    for (let t = 0; t < 2000; t++) react(w);
    expect(countMat(w, Mat.WATER)).toBe(2);
  });

  it('a lake on soil keeps its volume (edge cells aside)', () => {
    const w = new World(12, 8, 12, 45);
    fillBox(w, Mat.SOIL, 0, 0, 0, 11, 0, 11);
    // Rock basin walls around the 8x8 lake (x 2..9, z 2..9): no air beside the lake.
    fillBox(w, Mat.ROCK, 1, 1, 1, 10, 5, 1);
    fillBox(w, Mat.ROCK, 1, 1, 10, 10, 5, 10);
    fillBox(w, Mat.ROCK, 1, 1, 1, 1, 5, 10);
    fillBox(w, Mat.ROCK, 10, 1, 1, 10, 5, 10);
    fillBox(w, Mat.WATER, 2, 1, 2, 9, 1, 9);
    const before = countMat(w, Mat.WATER);
    run(w, 600);
    expect(countMat(w, Mat.WATER)).toBeGreaterThanOrEqual(Math.floor(before * 0.95));
  });
});

describe('determinism with every material', () => {
  function mixed(seed: number): World {
    const w = new World(20, 12, 20, seed);
    for (let x = 0; x < w.w; x++) for (let z = 0; z < w.d; z++) w.set(x, 0, z, Mat.ROCK);
    for (let x = 0; x < w.w; x++)
      for (let y = 1; y < w.h; y++)
        for (let z = 0; z < w.d; z++) if (w.rng.float() < 0.3) w.set(x, y, z, w.rng.int(PROPS.length), 0);
    return w;
  }

  it('a mixed world with all materials gives the same hash on two runs', () => {
    const a = mixed(777);
    const b = mixed(777);
    const present = new Set(a.cells);
    for (let m = 0; m < PROPS.length; m++) expect(present.has(m), `material ${m} present`).toBe(true);
    for (let i = 0; i < 300; i++) step(a);
    for (let i = 0; i < 300; i++) step(b);
    expect(hash(a)).toBe(hash(b));
  });
});
