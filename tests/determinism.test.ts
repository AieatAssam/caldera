import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { hash, step } from '../src/sim/sim';

const MOVABLE = [
  Mat.SAND,
  Mat.WATER,
  Mat.LAVA,
  Mat.STEAM,
  Mat.OIL,
  Mat.GAS,
  Mat.FIRE,
  Mat.ASH,
  Mat.GRAVEL,
];

function build(seed: number): World {
  const w = new World(32, 24, 32, seed);
  for (let x = 0; x < w.w; x++)
    for (let z = 0; z < w.d; z++) {
      w.set(x, 0, z, Mat.ROCK);
      for (let y = 1; y < w.h; y++)
        if (w.rng.float() < 0.25) w.set(x, y, z, MOVABLE[w.rng.int(MOVABLE.length)]);
    }
  return w;
}

describe('determinism', () => {
  it('same seed gives identical hash after 300 steps', () => {
    const a = build(1234);
    const b = build(1234);
    for (let i = 0; i < 300; i++) step(a);
    for (let i = 0; i < 300; i++) step(b);
    expect(hash(a)).toBe(hash(b));
  });

  it('different seed gives a different hash', () => {
    const a = build(1234);
    const b = build(4321);
    for (let i = 0; i < 300; i++) step(a);
    for (let i = 0; i < 300; i++) step(b);
    expect(hash(a)).not.toBe(hash(b));
  });
});
