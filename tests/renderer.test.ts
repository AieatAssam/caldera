import { describe, it, expect } from 'vitest';
import { LossState } from '../src/render/loss';
import { clampScale } from '../src/render/context';

describe('LossState', () => {
  it('reports a loss once, with its reason, and clears on recovery', () => {
    const s = new LossState();
    const seen: string[] = [];
    s.onLost((r) => seen.push(r));
    expect(s.lost).toBe(false);
    expect(s.lostReason).toBeNull();
    s.markLost('device lost');
    s.markLost('second report while lost');
    expect(s.lost).toBe(true);
    expect(s.lostReason).toBe('device lost');
    expect(seen).toEqual(['device lost']);
    s.recovered();
    expect(s.lost).toBe(false);
    s.markLost('lost again');
    expect(seen).toEqual(['device lost', 'lost again']);
  });
});

describe('clampScale', () => {
  it('keeps 0.5..1 as given and maps anything else to full size', () => {
    expect(clampScale(0.5)).toBe(0.5);
    expect(clampScale(0.75)).toBe(0.75);
    expect(clampScale(1)).toBe(1);
    expect(clampScale(undefined)).toBe(1);
    expect(clampScale(0)).toBe(1);
    expect(clampScale(-1)).toBe(1);
    expect(clampScale(2)).toBe(1);
  });
});
