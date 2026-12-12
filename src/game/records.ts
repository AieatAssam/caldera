// Records, medals, streaks, achievements, rescue series and bonus objectives. Pure: no clock, no storage, no DOM.
// Callers pass the ISO date. Medals and objectives are judged on a finished run's outcome and events.
import { BIOMES, type Hazard, type Level } from './level';
import type { GameEvent } from './events';
import type { Game, RunOutcome } from './game';

// 0 = none, 1 = bronze (saved), 2 = silver, 3 = gold.
export type Medal = 0 | 1 | 2 | 3;
export const MEDAL_NAMES = ['none', 'bronze', 'silver', 'gold'] as const;

export const SILVER_ALIVE_SHARE = 0.9;
export const SILVER_VALUE_SHARE = 0.8;
// On a lava-only level (see lavaOnly) silver asks for this much building value, and gold for every house standing.
export const SILVER_VALUE_SHARE_LAVA = 0.9;

export type MedalInput = Pick<RunOutcome, 'saved' | 'villagers' | 'alive' | 'buildingValueStanding' | 'buildingValueTotal' | 'spent'>;

// Lava is the level's only hazard. Villagers walk away from lava (Game.flee), so on these levels nearly everyone lives
// whenever the village is saved: the medals and the bonus objective turn on the houses and the money instead (deaths
// still cost silver, as everywhere).
export function lavaOnly(level: { hazards?: readonly Hazard[] }): boolean {
  return (level.hazards ?? ['lava']).every((h) => h === 'lava');
}

function silverShortfall(o: MedalInput, lava: boolean): { villagers: number; value: number } {
  const share = lava ? SILVER_VALUE_SHARE_LAVA : SILVER_VALUE_SHARE;
  return {
    villagers: Math.max(0, Math.ceil(SILVER_ALIVE_SHARE * o.villagers) - o.alive),
    value: Math.max(0, Math.ceil(share * o.buildingValueTotal) - o.buildingValueStanding),
  };
}

// Bronze is a saved village; silver adds >= 90 % of villagers alive and >= 80 % of building value standing (90 % on a
// lava-only level); gold adds spend at or under par (and, lava-only, every house standing). par null (no validated
// par) cannot reach gold.
export function medalFor(o: MedalInput, par: number | null, lava = false): Medal {
  if (!o.saved) return 0;
  const short = silverShortfall(o, lava);
  if (short.villagers > 0 || short.value > 0) return 1;
  if (lava && o.buildingValueStanding < o.buildingValueTotal) return 2;
  return par !== null && o.spent <= par ? 3 : 2;
}

// The single criterion the run failed, for the next medal up, in words.
export function nextTarget(o: MedalInput, par: number | null, lava = false): string {
  if (!o.saved) return 'Bronze: save the village';
  const short = silverShortfall(o, lava);
  if (short.villagers > 0) return `Silver: keep ${short.villagers} more ${short.villagers === 1 ? 'villager' : 'villagers'} alive`;
  if (short.value > 0) return `Silver: save ${short.value} more building value`;
  if (par === null) return 'Gold: no par for this level';
  if (lava && o.buildingValueStanding < o.buildingValueTotal) return 'Gold: keep every house standing';
  if (o.spent > par) return `Gold: spend ${o.spent - par} less`;
  return 'Gold reached';
}

// What a finished run is worth to a level's record (see meta.awardRun).
export interface RunResult {
  saved: boolean;
  score: number;
  medal: Medal;
  spent: number;
}

export interface LevelRecord {
  cleared: boolean;
  bestScore: number;
  bestMedal: Medal;
  bestSpend: number | null; // the lowest spend of a silver-or-better run
  attempts: number;
}

export function emptyLevelRecord(): LevelRecord {
  return { cleared: false, bestScore: 0, bestMedal: 0, bestSpend: null, attempts: 0 };
}

// A lost run counts as an attempt and changes nothing else; a saved run also raises the best score, medal and spend.
export function recordRun(rec: LevelRecord, run: RunResult): LevelRecord {
  const attempts = rec.attempts + 1;
  if (!run.saved) return { ...rec, attempts };
  const silver = run.medal >= 2;
  return {
    cleared: true,
    bestScore: Math.max(rec.bestScore, run.score),
    bestMedal: Math.max(rec.bestMedal, run.medal) as Medal,
    bestSpend: silver ? (rec.bestSpend === null ? run.spent : Math.min(rec.bestSpend, run.spent)) : rec.bestSpend,
    attempts,
  };
}

export interface DailyRecord {
  date: string;
  challengeId: number; // the validated level index the date drew
  bestScore: number;
  attempts: number;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Whether s is a real calendar date in YYYY-MM-DD form (2026-02-30 is not).
export function isIsoDate(s: string): boolean {
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

// Seeds are non-negative safe integers: anything the generator can take without losing precision.
export function isSafeSeed(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

export function addDays(iso: string, n: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

// Consecutive days with a Daily record, ending today or yesterday (today need not be played yet). One missed day in
// the run is a grace day that does not break it; the grace day itself does not count.
export function dailyStreak(records: Readonly<Record<string, DailyRecord>>, today: string): number {
  const played = (d: string): boolean => records[d] !== undefined;
  let cursor = played(today) ? today : addDays(today, -1);
  let graceLeft = 1;
  let count = 0;
  for (;;) {
    if (played(cursor)) {
      count++;
      cursor = addDays(cursor, -1);
    } else if (graceLeft > 0 && played(addDays(cursor, -1))) {
      graceLeft--;
      cursor = addDays(cursor, -1);
    } else return count;
  }
}

// What the achievements read: the outcome, the events of the run, and what the player has done overall.
export interface Career {
  goldLevels: number;
  streak: number;
  biomesCleared: number;
  tutorialDone: boolean;
}

export interface RunSummary {
  saved: boolean;
  villagers: number;
  dead: number;
  evacuated: number;
  spent: number;
  par: number | null;
  gasDeaths: number;
  earlyEvacuation: boolean; // an evacuation was ordered during preparation
  diverted: boolean; // lava reached a completed trench column
  firebreakStopped: boolean; // a fire caught, a firebreak was finished, and no house burned
  digs: number;
  machineDigs: number;
  machinesHired: number;
  quakeSurvived: boolean; // a quake happened and the village was saved
  doubleWall: boolean; // two berms or dams were finished
  career: Career;
}

// Builds the summary from the events drained over a run, the outcome, and the level it was played on. Pass par for the
// under-par achievement and the career counts for the profile-wide ones.
export function runSummary(
  events: readonly GameEvent[],
  outcome: RunOutcome,
  level: Pick<Level, 'hazards' | 'modifiers'>,
  extra: { par?: number | null; career?: Career } = {},
): RunSummary {
  const count = (kind: GameEvent['kind'], pred: (e: GameEvent) => boolean = () => true): number =>
    events.filter((e) => e.kind === kind && pred(e)).length;
  const digs = count('dig');
  const machineDigs = count('dig', (e) => e.cause === 'machine');
  const walls = count('order-done', (e) => e.cause === 'berm' || e.cause === 'dam');
  const burned = count('building-lost', (e) => e.cause === 'fire' || e.cause === 'lava' || e.cause === 'blast');
  const firebreak = count('order-done', (e) => e.cause === 'clear') > 0;
  const quake = (level.modifiers ?? []).includes('quake') && count('quake') > 0;
  return {
    saved: outcome.saved,
    villagers: outcome.villagers,
    dead: outcome.dead,
    evacuated: outcome.evacuated,
    spent: outcome.spent,
    par: extra.par ?? null,
    gasDeaths: count('villager-dead', (e) => e.cause === 'fumes'),
    earlyEvacuation: count('evacuate', (e) => e.cause === 'prepare') > 0,
    diverted: outcome.trenchLava && outcome.saved,
    firebreakStopped: firebreak && count('ignite') > 0 && burned === 0 && outcome.saved,
    digs,
    machineDigs,
    machinesHired: count('machine-hire'),
    quakeSurvived: quake && outcome.saved,
    doubleWall: walls >= 2,
    career: extra.career ?? { goldLevels: 0, streak: 0, biomesCleared: 0, tutorialDone: false },
  };
}

export interface Achievement {
  id: string;
  title: string;
  hint: string;
  test: (run: RunSummary) => boolean;
}

// Twelve achievements, each one a way of playing the game that the tutorial does not cover.
export const ACHIEVEMENTS: readonly Achievement[] = [
  {
    id: 'clean-save',
    title: 'Not a soul lost',
    hint: 'Save the village with no one dead.',
    test: (r) => r.saved && r.dead === 0,
  },
  {
    id: 'stood-ground',
    title: 'Stood your ground',
    hint: 'Save the village without evacuating anyone, and with no one dead.',
    test: (r) => r.saved && r.evacuated === 0 && r.dead === 0,
  },
  {
    id: 'diverted',
    title: 'Lava diverted',
    hint: 'Let lava run into a trench you cut, and save the village anyway.',
    test: (r) => r.diverted,
  },
  {
    id: 'firebreak',
    title: 'Firebreak held',
    hint: 'Cut a firebreak that stops a fire from reaching the houses.',
    test: (r) => r.firebreakStopped,
  },
  {
    id: 'gold-five',
    title: 'Five golds',
    hint: 'Earn gold medals on five levels.',
    test: (r) => r.career.goldLevels >= 5,
  },
  {
    id: 'under-par',
    title: 'Under par',
    hint: 'Save the village for at most three quarters of par.',
    test: (r) => r.saved && r.par !== null && r.spent <= 0.75 * r.par,
  },
  {
    id: 'machine-crew',
    title: 'Machine crew',
    hint: 'Let machines do more than half of the digging in a saved village.',
    test: (r) => r.saved && r.digs > 0 && r.machineDigs / r.digs > 0.5,
  },
  {
    id: 'early-exit',
    title: 'Early exit',
    hint: 'Start evacuating during preparation and lose no one to the fumes.',
    test: (r) => r.saved && r.earlyEvacuation && r.gasDeaths === 0,
  },
  {
    id: 'quake-proof',
    title: 'Quake-proof',
    hint: 'Survive a quake behind a double wall.',
    test: (r) => r.saved && r.quakeSurvived && r.doubleWall,
  },
  {
    id: 'streak-3',
    title: 'Three in a row',
    hint: 'Play the Daily challenge three days running.',
    test: (r) => r.career.streak >= 3,
  },
  {
    id: 'every-biome',
    title: 'Every biome',
    hint: 'Clear a level in each biome.',
    test: (r) => r.career.biomesCleared >= BIOMES.length,
  },
  {
    id: 'tutorial',
    title: 'Ready for the island',
    hint: 'Finish the tutorial.',
    test: (r) => r.career.tutorialDone,
  },
];

// The achievements this run earns that the player does not have yet, in list order.
export function newAchievements(earned: readonly string[], run: RunSummary): Achievement[] {
  return ACHIEVEMENTS.filter((a) => !earned.includes(a.id) && a.test(run));
}

// A rescue series: three islands in a row, drawn from the validated list. The chain ends at the first island not saved.
export interface SeriesRun {
  challengeIds: number[];
  index: number;
  savedCount: number;
}

export const SERIES_LENGTH = 3;

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Three consecutive level indices from a deterministic start (distinct, since levelCount >= 3).
export function newSeries(dateOrSeed: string | number, levelCount: number): SeriesRun {
  if (!Number.isInteger(levelCount) || levelCount < SERIES_LENGTH)
    throw new RangeError(`levelCount must be an integer of at least ${SERIES_LENGTH}, got ${levelCount}`);
  const start = fnv1a(`series:${String(dateOrSeed)}`) % levelCount;
  const ids = Array.from({ length: SERIES_LENGTH }, (_, k) => (start + k) % levelCount);
  return { challengeIds: ids, index: 0, savedCount: 0 };
}

export function seriesDone(s: SeriesRun): boolean {
  return s.index >= s.challengeIds.length;
}

// The island just played is saved (the chain goes on) or not (the chain ends there).
export function advance(s: SeriesRun, saved: boolean): SeriesRun {
  if (seriesDone(s)) return s;
  if (!saved) return { ...s, index: s.challengeIds.length };
  return { ...s, index: s.index + 1, savedCount: s.savedCount + 1 };
}

// Bonus objectives: one per level, a risk the player may take for +20 % score.
export const OBJECTIVE_BONUS = 0.2;
export type BonusObjective =
  | { kind: 'save-building'; building: number }
  | { kind: 'no-machines' }
  | { kind: 'no-deaths' }
  | { kind: 'under-budget'; fraction: number };

// The objective's kind, from the index, seed and hazards. A lava-only level never asks for no deaths (nearly every
// saved run has none there, see lavaOnly): it asks for the budget instead.
function objectiveKind(levelIndex: number, seed: number, hazards: readonly Hazard[] | undefined): BonusObjective['kind'] {
  const k = (['save-building', 'no-machines', 'no-deaths', 'under-budget'] as const)[fnv1a(`objective:${levelIndex}:${seed}`) % 4];
  return k === 'no-deaths' && lavaOnly({ hazards }) ? 'under-budget' : k;
}

// The objective's kind in words, without building the level: the campaign list shows it before a level is built. It
// names the same kind objectiveFor picks (only the house number needs the building count).
export function objectiveLabel(levelIndex: number, seed: number, hazards?: readonly Hazard[]): string {
  switch (objectiveKind(levelIndex, seed, hazards)) {
    case 'save-building':
      return 'keep a house standing';
    case 'no-machines':
      return 'hire no machines';
    case 'no-deaths':
      return 'no one dead';
    case 'under-budget':
      return 'spend ≤ 75 % of budget';
  }
}

// The objective a level asks for, chosen from its index, seed and hazards (the same for every player).
export function objectiveFor(levelIndex: number, level: Pick<Level, 'seed' | 'buildings' | 'hazards'>): BonusObjective {
  switch (objectiveKind(levelIndex, level.seed, level.hazards)) {
    case 'save-building':
      return { kind: 'save-building', building: (fnv1a(`objective:${levelIndex}:${level.seed}`) >>> 2) % level.buildings.length };
    case 'no-machines':
      return { kind: 'no-machines' };
    case 'no-deaths':
      return { kind: 'no-deaths' };
    case 'under-budget':
      return { kind: 'under-budget', fraction: 0.75 };
  }
}

// The objective in words, for the briefing, the HUD and the debrief.
export function describeObjective(obj: BonusObjective): string {
  switch (obj.kind) {
    case 'save-building':
      return `keep house ${obj.building + 1} standing`;
    case 'no-machines':
      return 'hire no machines';
    case 'no-deaths':
      return 'no one dead';
    case 'under-budget':
      return `spend ≤ ${Math.round(obj.fraction * 100)} % of budget`;
  }
}

// Whether a saved run met the objective. Unsaved runs never do.
export function objectiveMet(
  obj: BonusObjective,
  summary: Pick<RunSummary, 'dead' | 'spent' | 'machinesHired'>,
  outcome: Pick<RunOutcome, 'saved' | 'budget'>,
  game: Pick<Game, 'buildings'>,
): boolean {
  if (!outcome.saved) return false;
  switch (obj.kind) {
    case 'save-building': {
      const b = game.buildings[obj.building];
      return b !== undefined && !b.destroyed;
    }
    case 'no-machines':
      return summary.machinesHired === 0;
    case 'no-deaths':
      return summary.dead === 0;
    case 'under-budget':
      return outcome.budget > 0 && summary.spent <= obj.fraction * outcome.budget;
  }
}
