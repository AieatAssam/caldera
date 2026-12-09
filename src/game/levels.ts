import entries from './levels.json';
import type { Level } from './level';
import { generateLevel } from './procgen';

// One validated seed (written by `npm run levels`, see scripts/build-levels.ts).
export interface LevelEntry {
  seed: number;
  budget: number; // budgetFor(cost)
  par: number; // the solver's cost
  cost: number;
  baselineTicksToLoss: number; // eruption tick at which doing nothing loses the village
  planSummary: string;
}

export const LEVELS: readonly LevelEntry[] = entries;
export const LEVEL_COUNT = LEVELS.length;

// The index-th validated level, with the player's budget set.
export function validatedLevel(index: number): Level {
  const entry = LEVELS[index];
  if (!entry) throw new Error(`no validated level ${index} (have ${LEVEL_COUNT})`);
  const level = generateLevel(entry.seed);
  level.budget = entry.budget;
  return level;
}
