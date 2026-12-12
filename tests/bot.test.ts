import { describe, expect, it } from 'vitest';
import { newMemory, playAttempt, playLevel, PROFILES, type AttemptContext, type Profile } from '../src/game/bot';
import { LEVELS, validatedLevel } from '../src/game/levels';
import { Rng } from '../src/sim/rng';

// Written straight to stdout so the numbers show for a passing test. (No @types/node here.)
declare const process: { stdout: { write(s: string): void } };

const LEVEL = 0; // the first campaign level: a plain lava wall saves it
const level = validatedLevel(LEVEL);
const entry = LEVELS[LEVEL];
const ctx = (profile: Profile): AttemptContext => ({ level, key: String(entry.seed), profile, par: entry.par, counter: entry.counter });

describe('human-like bot', () => {
  it('plays the same orders to the same result for the same seed and profile', () => {
    const a = playLevel(ctx(PROFILES.casual), newMemory(), 11, 2, true);
    const b = playLevel(ctx(PROFILES.casual), newMemory(), 11, 2, true);
    expect(a.length).toBe(2);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  }, 60_000);

  it('survives refused orders and never spends past the budget', () => {
    // Aim so wild that drags land off the island: the game refuses them and the bot carries on.
    const [r] = playLevel(ctx({ ...PROFILES.novice, jitter: 80 }), newMemory(), 5, 1);
    expect(r.refused).toBeGreaterThan(0);
    expect(r.specs.length).toBeGreaterThan(r.refused);
    expect(r.budget).toBe(entry.budget);
    expect(r.spent).toBeGreaterThanOrEqual(0);
    expect(r.spent).toBeLessThanOrEqual(r.budget);
    for (const q of playLevel(ctx(PROFILES.novice), newMemory(), 6, 3, true)) expect(q.spent).toBeLessThanOrEqual(q.budget);
  }, 60_000);

  it('aims a novice differently from an expert on the same level and seed', () => {
    const novice = playAttempt(ctx(PROFILES.novice), newMemory(), new Rng(3));
    const expert = playAttempt(ctx(PROFILES.expert), newMemory(), new Rng(3));
    const ends = (r: typeof novice): string => JSON.stringify(r.specs.filter((s) => s.kind !== 'evacuate'));
    expect(ends(novice)).not.toBe(ends(expert));
  }, 60_000);

  it('keeps a memory that survives a JSON round trip and plays on the same', () => {
    const mem = newMemory();
    playLevel(ctx(PROFILES.careful), mem, 21, 2, true);
    const copy = JSON.parse(JSON.stringify(mem)) as typeof mem;
    expect(copy).toEqual(mem);
    const next = playAttempt(ctx(PROFILES.careful), mem, new Rng(99));
    const again = playAttempt(ctx(PROFILES.careful), copy, new Rng(99));
    expect(JSON.stringify(again)).toBe(JSON.stringify(next));
  }, 60_000);

  it('learns: casual bots win more on attempt 5 than on attempt 1', () => {
    const seeds = 12;
    const wins = [0, 0, 0, 0, 0];
    for (let s = 0; s < seeds; s++)
      playLevel(ctx(PROFILES.casual), newMemory(), 1000 + s, 5, true).forEach((r, a) => {
        if (r.saved) wins[a]++;
      });
    process.stdout.write(`casual bots on level ${LEVEL}, ${seeds} seeds: wins per attempt ${wins.join(' ')}\n`);
    // Measured 5 -> 11 of 12.
    expect(wins[4] - wins[0]).toBeGreaterThanOrEqual(4);
  }, 300_000);
});

describe('a diversion level briefing', () => {
  const DIV = LEVELS.findIndex((e) => e.counter === 'diversion');
  const divLevel = validatedLevel(DIV);
  const divCtx = (profile: Profile): AttemptContext => ({
    level: divLevel, key: String(LEVELS[DIV].seed), profile, par: LEVELS[DIV].par, counter: LEVELS[DIV].counter,
  });

  it('a casual bot that reads the hint cuts the levee, though cutting is not in its repertoire', () => {
    expect(PROFILES.casual.repertoire).not.toContain('divert');
    const r = playAttempt(divCtx({ ...PROFILES.casual, readsHints: 1, waste: 0 }), newMemory(), new Rng(4));
    expect(r.plan.arm).toBe('divert');
    expect(r.kinds.trench).toBe(1);
    const deaf = playAttempt(divCtx({ ...PROFILES.casual, readsHints: 0, waste: 0 }), newMemory(), new Rng(4));
    expect(deaf.plan.arm).not.toBe('divert');
    // A cut-plus-plug level: the bot cannot place the plug, so the hint does not send it to cut.
    const plugged = playAttempt({ ...divCtx({ ...PROFILES.casual, readsHints: 1, waste: 0 }), plug: true }, newMemory(), new Rng(4));
    expect(plugged.plan.arm).not.toBe('divert');
  }, 60_000);
});
