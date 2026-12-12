import entries from './levels.json' with { type: 'json' };
import { BIOMES, HAZARDS, MODIFIERS, type Biome, type Hazard, type Level, type Modifier } from './level';
import { generateLevel } from './procgen';

// One validated seed (written by `npm run levels`, see scripts/build-levels.ts). The biome, hazards and modifiers are
// the options the level is generated with.
export interface LevelEntry {
  seed: number;
  biome: Biome;
  hazards: Hazard[];
  modifiers: Modifier[];
  budget: number; // budgetFor(cost)
  par: number; // the solver's cost
  cost: number;
  baselineTicksToLoss: number; // eruption tick at which doing nothing loses the village
  planSummary: string;
  // The measures the par plan needs beyond a lava wall ('' for a plain lava level), e.g. 'firebreak' or
  // 'firebreak + double wall'. Hazard levels only validate when the plain lava par plan loses them (see validate.ts).
  counter: string;
  // A diversion level only: the solver's plain lava wall that also saves it within the budget (finished or as far as
  // the money goes), '' when none does. The end screen and the briefing say so (see solver.wallWithin).
  wall?: string;
  scanned: number; // seeds the build tried for this slot (over every option set it fell back through)
}

function oneOf<T extends string>(all: readonly T[], v: unknown, what: string): T {
  const found = all.find((a) => a === v);
  if (found === undefined) throw new Error(`levels.json: unknown ${what} ${String(v)}`);
  return found;
}

function num(o: Record<string, unknown>, k: string): number {
  const v = o[k];
  if (typeof v !== 'number') throw new Error(`levels.json: ${k} is not a number`);
  return v;
}

function str(o: Record<string, unknown>, k: string): string {
  const v = o[k];
  if (typeof v !== 'string') throw new Error(`levels.json: ${k} is not a string`);
  return v;
}

function list(o: Record<string, unknown>, k: string): unknown[] {
  const v = o[k];
  if (!Array.isArray(v)) throw new Error(`levels.json: ${k} is not a list`);
  return v;
}

// Checked parse of one levels.json entry (the JSON import types names as plain strings).
export function parseEntry(raw: unknown): LevelEntry {
  if (typeof raw !== 'object' || raw === null) throw new Error('levels.json: entry is not an object');
  const o = raw as Record<string, unknown>;
  return {
    seed: num(o, 'seed'),
    biome: oneOf(BIOMES, o.biome, 'biome'),
    hazards: list(o, 'hazards').map((h) => oneOf(HAZARDS, h, 'hazard')),
    modifiers: list(o, 'modifiers').map((m) => oneOf(MODIFIERS, m, 'modifier')),
    budget: num(o, 'budget'),
    par: num(o, 'par'),
    cost: num(o, 'cost'),
    baselineTicksToLoss: num(o, 'baselineTicksToLoss'),
    planSummary: str(o, 'planSummary'),
    counter: str(o, 'counter'),
    ...(o.wall === undefined ? {} : { wall: str(o, 'wall') }),
    scanned: num(o, 'scanned'),
  };
}

export const LEVELS: readonly LevelEntry[] = entries.map(parseEntry);
export const LEVEL_COUNT = LEVELS.length;

// The options a campaign entry is generated with.
export function entryOptions(entry: LevelEntry): { biome: Biome; hazards: Hazard[]; modifiers: Modifier[] } {
  return { biome: entry.biome, hazards: entry.hazards, modifiers: entry.modifiers };
}

// The index-th validated level, with the player's budget set.
export function validatedLevel(index: number): Level {
  const entry = LEVELS[index];
  if (!entry) throw new Error(`no validated level ${index} (have ${LEVEL_COUNT})`);
  const level = generateLevel(entry.seed, entryOptions(entry));
  level.budget = entry.budget;
  return level;
}
