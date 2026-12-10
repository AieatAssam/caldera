import { describe, it, expect } from 'vitest';
import { validatedLevel } from '../src/game/levels';
import { Game } from '../src/game/game';
import { currentStep, tutorialSteps } from '../src/game/tutorial';
import { solve } from '../src/game/solver';

describe('tutorial steps', () => {
  it('has six steps with text, taught tools and a predicate', () => {
    expect(tutorialSteps).toHaveLength(6);
    // The berm advice matches the lava counter: height 2, about 3 columns out, on the volcano side.
    expect(tutorialSteps[2].text).toContain('HEIGHT to 2');
    expect(tutorialSteps[2].text).toContain('facing the volcano');
    for (const s of tutorialSteps) {
      expect(s.text.length).toBeGreaterThan(20);
      expect(typeof s.done).toBe('function');
      expect(s.tools).toContain('pan');
    }
  });

  it('drives a validated level from survey to a saved village, each predicate flipping in order', () => {
    const level = validatedLevel(0);
    const solution = solve(level);
    if (!solution) throw new Error('level 0 has no saving plan');
    const g = new Game(level);
    const flippedAt: number[] = [];
    const signals = { looked: false };
    let step = currentStep(g, signals);
    const observe = (): void => {
      const next = currentStep(g, signals, step);
      for (let i = step; i < next; i++) flippedAt.push(i);
      step = next;
    };

    // Survey: nothing is done until the player looks around, then until preparation starts.
    expect(step).toBe(0);
    signals.looked = true;
    observe();
    expect(flippedAt).toEqual([0]);
    g.startPrepare();
    observe();
    expect(flippedAt).toEqual([0, 1]);

    // The wall, placed through the public order API exactly as the solver's plan places it.
    for (const a of solution.plan.actions) if (a.spec.kind === 'berm') g.orders.add(a.spec);
    observe();
    expect(flippedAt).toEqual([0, 1, 2]);

    let evacuated = false;
    for (let guard = 0; guard < 6000 && g.phase !== 'over'; guard++) {
      g.step();
      observe();
      // Step 5 is done once the eruption runs; the solver's plan evacuates at the start of it.
      if (g.phase === 'eruption' && !evacuated) {
        g.orders.add({ kind: 'evacuate' });
        evacuated = true;
      }
    }
    observe();
    expect(flippedAt).toEqual([0, 1, 2, 3, 4, 5]);
    expect(step).toBe(tutorialSteps.length);
    expect(g.saved).toBe(true);
  }, 120_000);

  it('a camera move finishes the first step; preparing skips it even without one', () => {
    const g = new Game(validatedLevel(0));
    expect(currentStep(g, { looked: false })).toBe(0);
    expect(currentStep(g, { looked: true })).toBe(1);
    g.startPrepare();
    expect(currentStep(g, { looked: false })).toBe(2);
  });

  it('each step shows at least the tools of the step before it', () => {
    for (let i = 1; i < tutorialSteps.length; i++)
      for (const t of tutorialSteps[i - 1].tools) expect(tutorialSteps[i].tools).toContain(t);
  });
});
