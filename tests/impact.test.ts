import { describe, expect, it } from 'vitest';
import { Mat } from '../src/sim/materials';
import { hash, step } from '../src/sim/sim';
import { settleStructures } from '../src/sim/structural';
import { World } from '../src/sim/world';

describe('falling debris', () => {
  it('accelerates in air and hits a one-cell floor even between speed increments', () => {
    const w = new World(1, 24, 1, 1);
    w.set(0, 0, 0, Mat.ROCK);
    w.set(0, 20, 0, Mat.ROCK);
    step(w);
    const chunk = w.chunks[0];
    for (let t = 0; t < 4; t++) step(w);
    expect(chunk.cells[0]).toBe(16);
    step(w);
    expect(chunk.cells[0]).toBe(14);
    for (let t = 0; t < 3; t++) step(w);
    expect(chunk.cells[0]).toBe(8);
    step(w);
    expect(chunk.cells[0]).toBe(5);
    step(w);
    expect(chunk.cells[0]).toBe(2);
    step(w);
    expect(w.chunks).toHaveLength(0);
    expect(w.get(0, 1, 0)).toBe(Mat.GRAVEL);
    expect(w.get(0, 0, 0)).toBe(Mat.ROCK);
  });

  it('brakes on immersion and lifts the displaced water above a thick slab', () => {
    const w = new World(1, 20, 1, 2);
    w.set(0, 0, 0, Mat.ROCK);
    for (let y = 1; y <= 4; y++) w.set(0, y, 0, Mat.WATER);
    for (let y = 16; y <= 17; y++) w.set(0, y, 0, Mat.ROCK);
    for (let t = 0; t < 9; t++) step(w);
    expect(w.chunks[0].cells[0]).toBe(4);
    step(w);
    expect(w.chunks[0].cells[0]).toBe(3);
    for (let t = 0; t < 3; t++) step(w);
    expect(w.chunks).toHaveLength(0);
    expect(Array.from(w.cells.slice(1, 7))).toEqual([Mat.GRAVEL, Mat.GRAVEL, ...Array(4).fill(Mat.WATER)]);
  });

  it('routes burning oil around a solid cap without losing its burn timer', () => {
    const w = new World(3, 3, 1, 2);
    w.tick = 1;
    w.set(1, 0, 0, Mat.ROCK);
    w.set(1, 1, 0, Mat.OIL, 23);
    w.set(1, 2, 0, Mat.ROCK);
    w.set(0, 1, 0, Mat.ROCK);
    w.chunks.push({ splash: true, cells: Int32Array.of(4), mats: Uint8Array.of(Mat.ROCK) });
    settleStructures(w);
    expect(w.get(2, 1, 0)).toBe(Mat.OIL);
    expect(w.meta[5]).toBe(23);
    expect(w.get(1, 1, 0)).toBe(Mat.GRAVEL);
    expect(w.get(1, 2, 0)).toBe(Mat.ROCK);
  });

  it('includes speed in replay state and respects a wall built during descent', () => {
    const w = new World(1, 4, 1, 3);
    w.set(0, 0, 0, Mat.ROCK);
    w.set(0, 2, 0, Mat.ROCK);
    step(w);
    step(w);
    const before = hash(w);
    w.chunks[0].fallTicks = 8;
    expect(hash(w)).not.toBe(before);
    w.set(0, 1, 0, Mat.OBSIDIAN);
    step(w);
    expect(w.get(0, 1, 0)).toBe(Mat.OBSIDIAN);
  });
});
