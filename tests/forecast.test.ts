import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { Game } from '../src/game/game';
import { validatedLevel } from '../src/game/levels';
import { forecast, forecastOf, restoreLevel, snapshotOf } from '../src/game/forecast';

const RING_MARGIN = 3;
const RING_HEIGHT = 5;
// Each forecast steps a whole eruption (900 ticks) on a fresh copy, so the tests need more than vitest's 5 s default.
const FORECAST_TIMEOUT_MS = 60_000;

// The village zone: the bounding box of the huts (the open ground between them included).
function villageBox(bs: readonly { x: number; z: number; w: number; d: number }[], margin: number) {
  return {
    x0: Math.min(...bs.map((b) => b.x)) - margin,
    x1: Math.max(...bs.map((b) => b.x + b.w - 1)) + margin,
    z0: Math.min(...bs.map((b) => b.z)) - margin,
    z1: Math.max(...bs.map((b) => b.z + b.d - 1)) + margin,
  };
}

function cells(box: { x0: number; x1: number; z0: number; z1: number }): [number, number][] {
  const out: [number, number][] = [];
  for (let z = box.z0; z <= box.z1; z++) for (let x = box.x0; x <= box.x1; x++) out.push([x, z]);
  return out;
}

describe('flow forecast', () => {
  it('marks the vent early and the village zone, and leaves a far corner of the sea clear', () => {
    const level = validatedLevel(0);
    const game = new Game(level);
    const W = game.world.w;
    const f = forecast(game);
    const vent = level.vents[0];
    const ventTick = f[vent.x + vent.z * W];
    expect(ventTick).toBeGreaterThan(0);
    expect(ventTick).toBeLessThanOrEqual(20);
    const village = cells(villageBox(level.buildings, 0));
    expect(village.some(([x, z]) => f[x + z * W] > 0)).toBe(true);
    expect(f[0]).toBe(0);
    expect(f[game.world.d * W - 1]).toBe(0);
  }, FORECAST_TIMEOUT_MS);

  it('is identical when called twice and never mutates the live game', () => {
    const game = new Game(validatedLevel(0));
    const before = game.hash();
    const a = forecast(game);
    const b = forecast(game);
    expect(game.hash()).toBe(before);
    expect(Array.from(b)).toEqual(Array.from(a));
  }, FORECAST_TIMEOUT_MS);

  it('reads 0 across the village once a closed rock wall stands around it', () => {
    const level = validatedLevel(0);
    const game = new Game(level);
    const W = game.world.w;
    const ring = villageBox(level.buildings, RING_MARGIN);
    for (const [x, z] of cells(ring)) {
      const onRing = x === ring.x0 || x === ring.x1 || z === ring.z0 || z === ring.z1;
      if (!onRing) continue;
      const top = game.terrain.top[x + z * W];
      for (let y = top; y < top + RING_HEIGHT; y++) game.world.set(x, y, z, Mat.ROCK);
    }
    const f = forecast(game);
    const inside = cells(villageBox(level.buildings, 0));
    expect(inside.every(([x, z]) => f[x + z * W] === 0)).toBe(true);
  }, FORECAST_TIMEOUT_MS);

  it('the worker path (a structured-cloned snapshot, rebuilt) forecasts exactly what the live game does', () => {
    const game = new Game(validatedLevel(0));
    // postMessage clones the snapshot, so the worker never shares the live arrays.
    const snapshot = structuredClone(snapshotOf(game.level));
    const ticks: number[] = [];
    const fromWorker = forecastOf(restoreLevel(snapshot), (t) => ticks.push(t));
    expect(Array.from(fromWorker)).toEqual(Array.from(forecast(game)));
    expect(ticks[0]).toBe(30);
  }, FORECAST_TIMEOUT_MS);
});
