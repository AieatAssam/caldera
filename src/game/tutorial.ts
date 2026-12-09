// The tutorial: an ordered list of steps, each finished by a predicate over the game state. Pure and DOM-free; the coach
// panel shows the step and tests drive the game through it.
import type { Game } from './game';
import type { Order } from './orders';

export interface TutorialStep {
  readonly text: string;
  readonly done: (game: Game) => boolean;
}

function bermOrders(game: Game): Order[] {
  return game.orders.orders.filter((o) => o.kind === 'berm' && o.status !== 'cancelled');
}

export const tutorialSteps: readonly TutorialStep[] = [
  {
    text: 'Look over the island: the crater is the vent, the houses are the village. Begin preparation when ready.',
    done: (g) => g.phase !== 'survey',
  },
  {
    text: 'Order a berm: pick Berm (key 3), raise HEIGHT to 2 with +, and drag a wall about 3 columns out from the houses, on the side facing the volcano.',
    done: (g) => bermOrders(g).length > 0,
  },
  {
    text: 'Villagers are building the berm. Wait until its order completes.',
    done: (g) => bermOrders(g).some((o) => o.status === 'done'),
  },
  {
    text: 'Start the eruption, or press Evacuate to walk everyone to the safe point.',
    done: (g) => g.phase === 'eruption' || g.phase === 'over',
  },
  {
    text: 'Keep the village standing until the eruption ends.',
    done: (g) => g.phase === 'over' && g.saved,
  },
];

// The step the player is on. Steps already done stay done, so the index never moves back: `from` is the step the coach
// showed last. Returns tutorialSteps.length once every step is done.
export function currentStep(game: Game, from = 0): number {
  let i = from;
  while (i < tutorialSteps.length && tutorialSteps[i].done(game)) i++;
  return i;
}
