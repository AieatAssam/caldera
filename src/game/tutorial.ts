// The tutorial: an ordered list of steps, each finished by a predicate over the game state and the player's own
// actions. Pure and DOM-free; the coach shows the step and tests drive the game through it.
import type { Game } from './game';
import type { Order } from './orders';

// What the player did that the game state cannot show: moved the camera (pan, pinch, wheel, rotate, focus button).
export interface TutorialSignals {
  looked: boolean;
}

export interface TutorialStep {
  readonly text: string;
  // Tools the step lets the player see: each step adds only what it teaches.
  readonly tools: readonly string[];
  readonly done: (game: Game, signals: TutorialSignals) => boolean;
}

function bermOrders(game: Game): Order[] {
  return game.orders.orders.filter((o) => o.kind === 'berm' && o.status !== 'cancelled');
}

const LOOK = ['pan'];
const BUILD = ['pan', 'berm'];
const ERUPT = ['pan', 'berm', 'evacuate'];

export const tutorialSteps: readonly TutorialStep[] = [
  {
    text: 'Drag to look around: the crater is the vent, the houses are the village.',
    tools: LOOK,
    done: (g, s) => s.looked || g.phase !== 'survey',
  },
  {
    text: 'Tap Begin preparation to put the villagers to work.',
    tools: LOOK,
    done: (g) => g.phase !== 'survey',
  },
  {
    text: 'Pick Berm, set HEIGHT to 2, and drag a wall 3 columns out from the houses, facing the volcano.',
    tools: BUILD,
    done: (g) => bermOrders(g).length > 0,
  },
  {
    text: 'The villagers are building your berm. Speed up time while they work.',
    tools: BUILD,
    // The clock can run out first: the eruption then starts with the berm unfinished, and the lesson moves on with it.
    done: (g) => bermOrders(g).some((o) => o.status === 'done') || g.phase === 'eruption' || g.phase === 'over',
  },
  {
    text: 'Tap Ready to start the eruption, or Evacuate to walk everyone to safety.',
    tools: ERUPT,
    done: (g) => g.phase === 'eruption' || g.phase === 'over',
  },
  {
    text: 'Hold the line: keep the village standing until the eruption ends.',
    tools: ERUPT,
    done: (g) => g.phase === 'over' && g.saved,
  },
];

// The step the player is on. Steps already done stay done, so the index never moves back: `from` is the step the coach
// showed last. Returns tutorialSteps.length once every step is done.
export function currentStep(game: Game, signals: TutorialSignals, from = 0): number {
  let i = from;
  while (i < tutorialSteps.length && tutorialSteps[i].done(game, signals)) i++;
  return i;
}
