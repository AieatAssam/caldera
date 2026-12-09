import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { hash, step } from '../src/sim/sim';
import { explode } from '../src/sim/structural';
import { FLAME_TICKS } from '../src/sim/reactions';
import { erupt, makeTestbed } from './fixtures/testbed';

// Written straight to stdout: vitest's agent reporter hides console.log of passing tests. (No @types/node here.)
declare const process: { stdout: { write(s: string): void } };

function fill(w: World, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: number): void {
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) w.set(x, y, z, mat, mat === Mat.FIRE ? FLAME_TICKS : 0);
}

// Runs a scenario with sleeping on and off and checks the state hash agrees at every checkpoint. Returns the sleeping
// world at the end; `observe` sees it at every checkpoint.
function sameWithAndWithoutSleep(
  build: () => World,
  ticks: number,
  every: number,
  events: (w: World) => void = () => {},
  observe: (w: World) => void = () => {},
): World {
  const on = build();
  const off = build();
  off.sleep = false;
  let slept = false;
  for (let t = 1; t <= ticks; t++) {
    for (const w of [on, off]) {
      events(w);
      step(w);
    }
    if (on.awakeCount < on.awake.length) slept = true;
    if (t % every === 0) {
      expect(hash(on), `tick ${t}`).toBe(hash(off));
      observe(on);
    }
  }
  expect(slept, 'sleeping actually skipped some blocks').toBe(true);
  return on;
}

function count(w: World, mat: number): number {
  let n = 0;
  for (const c of w.cells) if (c === mat) n++;
  return n;
}

// Counts `mat` cells inside the box [x0,x1] x [y0,y1] x [z0,z1].
function countIn(w: World, mat: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): number {
  let n = 0;
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) if (w.get(x, y, z) === mat) n++;
  return n;
}

function damBurst(): World {
  const w = new World(40, 14, 24, 17);
  fill(w, 0, 39, 0, 0, 0, 23, Mat.ROCK);
  fill(w, 0, 0, 1, 10, 0, 23, Mat.ROCK); // back wall
  fill(w, 0, 11, 1, 10, 0, 0, Mat.ROCK); // side walls
  fill(w, 0, 11, 1, 10, 23, 23, Mat.ROCK);
  fill(w, 11, 11, 1, 10, 0, 23, Mat.ROCK); // dam
  fill(w, 1, 10, 1, 8, 1, 22, Mat.WATER);
  fill(w, 1, 10, 9, 9, 4, 8, Mat.OIL);
  fill(w, 10, 14, 11, 11, 10, 14, Mat.ROCK); // a slab over the dam that loses its support
  fill(w, 20, 24, 1, 3, 4, 8, Mat.SAND);
  fill(w, 26, 30, 1, 2, 14, 18, Mat.SOIL);
  fill(w, 26, 30, 3, 5, 14, 18, Mat.WOOD);
  fill(w, 30, 36, 1, 1, 2, 6, Mat.GRAVEL);
  return w;
}

function demolition(): World {
  const w = new World(32, 20, 32, 42);
  fill(w, 0, 31, 0, 0, 0, 31, Mat.ROCK);
  fill(w, 5, 5, 1, 9, 5, 5, Mat.ROCK); // pillar and beam
  fill(w, 6, 14, 9, 9, 5, 5, Mat.ROCK);
  fill(w, 14, 18, 1, 2, 14, 18, Mat.SAND); // rock resting on sand
  fill(w, 14, 18, 3, 4, 14, 18, Mat.ROCK);
  fill(w, 20, 26, 1, 6, 20, 26, Mat.SOIL); // a soil mound with a wooden hut
  fill(w, 21, 25, 7, 9, 21, 25, Mat.WOOD);
  fill(w, 2, 8, 1, 3, 20, 28, Mat.WATER);
  fill(w, 9, 13, 1, 14, 21, 25, Mat.ROCK); // a rock block with a sealed cavity
  fill(w, 10, 12, 12, 13, 22, 24, Mat.GAS);
  return w;
}

function demolitionEvents(w: World): void {
  if (w.tick === 10) explode(w, 5, 2, 5, 2);
  if (w.tick === 40) explode(w, 16, 1, 16, 2.5);
  if (w.tick === 90) explode(w, 23, 5, 23, 3);
  if (w.tick === 120) w.set(11, 12, 23, Mat.FIRE, FLAME_TICKS);
  if (w.tick === 150) fill(w, 2, 8, 15, 16, 2, 8, Mat.ROCK); // a floating block placed by game code
}

function wildfire(): World {
  const w = new World(40, 16, 40, 5);
  fill(w, 0, 39, 0, 1, 0, 39, Mat.ROCK);
  fill(w, 0, 39, 2, 2, 0, 39, Mat.SOIL);
  for (let tx = 3; tx < 37; tx += 4)
    for (let tz = 3; tz < 37; tz += 4) {
      fill(w, tx, tx, 3, 6, tz, tz, Mat.WOOD);
      fill(w, tx - 1, tx + 1, 6, 7, tz - 1, tz + 1, Mat.WOOD);
    }
  fill(w, 18, 22, 3, 3, 18, 22, Mat.OIL);
  fill(w, 30, 34, 3, 4, 2, 6, Mat.WATER);
  fill(w, 2, 8, 10, 11, 30, 36, Mat.GAS);
  fill(w, 0, 1, 3, 4, 0, 1, Mat.LAVA);
  fill(w, 1, 1, 3, 3, 3, 3, Mat.FIRE);
  return w;
}

// A glacier on rock, lava heating its west face and a meltwater pool on its east face; ash lies around it, so
// meltwater turns some ash into mud.
function glacierOnAsh(): World {
  const w = new World(40, 16, 24, 51);
  fill(w, 0, 39, 0, 0, 0, 23, Mat.ROCK);
  fill(w, 4, 30, 1, 1, 4, 20, Mat.ASH);
  fill(w, 10, 14, 1, 3, 8, 12, Mat.ICE);
  fill(w, 9, 9, 1, 1, 10, 10, Mat.LAVA);
  fill(w, 15, 16, 1, 1, 8, 12, Mat.WATER);
  return w;
}

// Trees with leaf canopies on soil, a fire lit at one trunk, and fumes dropping into a one-hollow pit in the soil.
function leafFire(): World {
  const w = new World(40, 16, 40, 61);
  fill(w, 0, 39, 0, 1, 0, 39, Mat.ROCK);
  fill(w, 0, 39, 2, 2, 0, 39, Mat.SOIL);
  for (const [tx, tz] of [
    [5, 5],
    [10, 5],
    [5, 10],
    [10, 10],
    [30, 30],
    [30, 35],
  ]) {
    fill(w, tx, tx, 3, 6, tz, tz, Mat.WOOD);
    fill(w, tx - 2, tx + 2, 7, 8, tz - 2, tz + 2, Mat.LEAF);
  }
  fill(w, 22, 24, 2, 2, 24, 26, Mat.AIR); // the hollow
  fill(w, 23, 23, 3, 5, 25, 25, Mat.FUMES);
  fill(w, 6, 6, 3, 3, 5, 5, Mat.FIRE);
  return w;
}

describe('sleeping does not change results', () => {
  it('erupting testbed, 1500 ticks', () => {
    sameWithAndWithoutSleep(() => makeTestbed(1), 1500, 100, erupt);
  }, 120_000);

  it('dam burst', () => {
    sameWithAndWithoutSleep(damBurst, 600, 25, (w) => {
      if (w.tick === 20) explode(w, 11, 3, 12, 3);
    });
  }, 60_000);

  it('explosions with falling chunks and a gas flash', () => {
    let maxChunks = 0;
    const end = sameWithAndWithoutSleep(demolition, 400, 10, demolitionEvents, (w) => {
      maxChunks = Math.max(maxChunks, w.chunks.length);
    });
    expect(maxChunks, 'chunks were detached and falling at some checkpoint').toBeGreaterThan(0);
    expect(count(end, Mat.GAS), 'the gas flash consumed all gas').toBe(0);
  }, 60_000);

  it('wildfire', () => {
    const before = wildfire();
    const end = sameWithAndWithoutSleep(wildfire, 800, 50);
    expect(count(end, Mat.WOOD), 'wood burned').toBeLessThan(count(before, Mat.WOOD));
    expect(count(end, Mat.ASH), 'ash left behind').toBeGreaterThan(count(before, Mat.ASH));
  }, 60_000);

  it('glacier melting onto an ash field produces mud', () => {
    const end = sameWithAndWithoutSleep(glacierOnAsh, 800, 100);
    expect(count(end, Mat.MUD), 'meltwater turned ash into mud').toBeGreaterThan(0);
  }, 60_000);

  it('forest fire through leaf canopies, fumes pooling in a hollow', () => {
    const before = leafFire();
    let maxFumesInHollow = 0;
    const end = sameWithAndWithoutSleep(leafFire, 800, 100, () => {}, (w) => {
      maxFumesInHollow = Math.max(maxFumesInHollow, countIn(w, Mat.FUMES, 22, 24, 2, 2, 24, 26));
    });
    expect(count(end, Mat.LEAF), 'canopy leaves burned').toBeLessThan(count(before, Mat.LEAF));
    expect(maxFumesInHollow, 'fumes reached the hollow at some checkpoint').toBeGreaterThan(0);
  }, 60_000);
});

describe('performance', () => {
  it('testbed eruption: mean step time over 2000 steps', () => {
    const w = makeTestbed(1);
    const N = 2000;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      erupt(w);
      step(w);
    }
    const ms = (performance.now() - t0) / N;
    process.stdout.write(`sim perf: testbed eruption ${ms.toFixed(3)} ms/step over ${N} steps (${w.awakeCount} awake blocks)\n`);
    expect(ms).toBeLessThan(4);
  }, 120_000);

  it('a world at rest goes fully to sleep', () => {
    // The testbed without lava. Single-cell liquid films on flat ground random-walk forever by design, so the
    // ones that settling leaves behind (lake spill, sea water lifted by beach sand) are removed until none remain.
    const w = makeTestbed(1);
    for (let i = 0; i < w.cells.length; i++) if (w.cells[i] === Mat.LAVA) w.cells[i] = Mat.AIR;
    w.wakeAll();
    const plane = w.w * w.d;
    for (let round = 0; round < 10 && w.awakeCount > 0; round++) {
      for (let t = 0; t < 200; t++) step(w);
      for (let i = plane; i < w.cells.length; i++)
        if (
          w.cells[i] === Mat.WATER &&
          w.cells[i - plane] !== Mat.WATER &&
          (i + plane >= w.cells.length || w.cells[i + plane] !== Mat.WATER)
        ) {
          const x = i % w.w;
          const z = Math.floor(i / w.w) % w.d;
          w.set(x, Math.floor(i / plane), z, Mat.AIR);
        }
      for (let t = 0; t < 10; t++) step(w);
    }
    expect(w.awakeCount).toBe(0);
    const N = 500;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) step(w);
    const ms = (performance.now() - t0) / N;
    process.stdout.write(`sim perf: island at rest ${ms.toFixed(4)} ms/step\n`);
    expect(w.awakeCount).toBe(0);
    expect(ms).toBeLessThan(0.3);
  }, 60_000);
});
