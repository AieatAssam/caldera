import { describe, it, expect } from 'vitest';
import { validatedLevel } from '../src/game/levels';
import { Game } from '../src/game/game';
import { currentStep, tutorialSteps } from '../src/game/tutorial';
import { solve } from '../src/game/solver';

describe('tutorial steps', () => {
  it('has five steps with text and a predicate', () => {
    expect(tutorialSteps).toHaveLength(5);
    // The berm advice matches the lava counter: height 2, about 3 columns out, on the volcano side.
    expect(tutorialSteps[1].text).toContain('HEIGHT to 2');
    expect(tutorialSteps[1].text).toContain('facing the volcano');
    for (const s of tutorialSteps) {
      expect(s.text.length).toBeGreaterThan(20);
      expect(typeof s.done).toBe('function');
    }
  });

  it('drives a validated level from survey to a saved village, each predicate flipping in order', () => {
    const level = validatedLevel(0);
    const solution = solve(level);
    if (!solution) throw new Error('level 0 has no saving plan');
    const g = new Game(level);
    const flippedAt: number[] = [];
    let step = currentStep(g);
    const observe = (): void => {
      const next = currentStep(g, step);
      for (let i = step; i < next; i++) flippedAt.push(i);
      step = next;
    };

    // Survey: nothing is done until preparation starts.
    expect(step).toBe(0);
    g.startPrepare();
    observe();
    expect(flippedAt).toEqual([0]);

    // The wall, placed through the public order API exactly as the solver's plan places it.
    for (const a of solution.plan.actions) if (a.spec.kind === 'berm') g.orders.add(a.spec);
    observe();
    expect(flippedAt).toEqual([0, 1]);

    let evacuated = false;
    for (let guard = 0; guard < 6000 && g.phase !== 'over'; guard++) {
      g.step();
      observe();
      // Step 3 is done once the eruption runs; the solver's plan evacuates at the start of it.
      if (g.phase === 'eruption' && !evacuated) {
        g.orders.add({ kind: 'evacuate' });
        evacuated = true;
      }
    }
    observe();
    expect(flippedAt).toEqual([0, 1, 2, 3, 4]);
    expect(step).toBe(tutorialSteps.length);
    expect(g.saved).toBe(true);
  }, 120_000);
});
