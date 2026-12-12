// Profile storage and the end-of-run settlement: what a finished game earns and where the player goes next.
import { scoreOf } from '../game/economy';
import type { GameEvent } from '../game/events';
import type { Game } from '../game/game';
import { LEVELS, LEVEL_COUNT } from '../game/levels';
import {
  awardDailyRun,
  awardRun,
  dailyIndex,
  freshProfile,
  levelKey,
  load,
  recordSeries,
  save,
  serialize,
  unlockAchievements,
  type Profile,
} from '../game/meta';
import type { Level } from '../game/level';
import {
  OBJECTIVE_BONUS,
  advance,
  describeObjective,
  objectiveFor,
  objectiveMet,
  dailyStreak,
  lavaOnly,
  medalFor,
  nextTarget,
  runSummary,
  seriesDone,
  type Achievement,
  type Career,
  type LevelRecord,
  type Medal,
  type RunResult,
  type RunSummary,
  type SeriesRun,
} from '../game/records';
import type { RunConfig } from './route';

const LOCK_NAME = 'caldera.profile';

// The browser's localStorage, or null where the browser refuses access (disabled storage, some private modes).
export function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Three-way merge for a write made from a profile that may be stale. `base` is what storage held when this tab last
// read or wrote it, `mine` is this tab's profile, `stored` is what storage holds now. Banked money and purchases are
// the deltas this tab made since base; records keep the better value; unlocks and achievements are unions.
export function mergeProfiles(stored: Profile, base: Profile, mine: Profile): Profile {
  const keepMax = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
    return out;
  };
  const levels = { ...stored.levels };
  for (const [k, mineRec] of Object.entries(mine.levels)) {
    const s = levels[k];
    if (!s) {
      levels[k] = mineRec;
      continue;
    }
    const spends = [s.bestSpend, mineRec.bestSpend].filter((v): v is number => v !== null);
    levels[k] = {
      cleared: s.cleared || mineRec.cleared,
      bestScore: Math.max(s.bestScore, mineRec.bestScore),
      bestMedal: Math.max(s.bestMedal, mineRec.bestMedal) as LevelRecord['bestMedal'],
      bestSpend: spends.length === 0 ? null : Math.min(...spends),
      attempts: Math.max(s.attempts, mineRec.attempts),
    };
  }
  const dailies = { ...stored.dailies };
  for (const [k, mineRec] of Object.entries(mine.dailies)) {
    const s = dailies[k];
    dailies[k] = s
      ? { ...s, bestScore: Math.max(s.bestScore, mineRec.bestScore), attempts: Math.max(s.attempts, mineRec.attempts) }
      : mineRec;
  }
  // Fields this merge does not know about keep the stored value: the other tab's newer records are never dropped.
  return {
    ...stored,
    bank: Math.max(0, stored.bank + (mine.bank - base.bank)),
    lifetime: Math.max(0, stored.lifetime + (mine.lifetime - base.lifetime)),
    unlocked: [...new Set([...stored.unlocked, ...mine.unlocked])].sort(),
    best: keepMax(stored.best, mine.best),
    daily: keepMax(stored.daily, mine.daily),
    levels,
    dailies,
    achievements: [...new Set([...stored.achievements, ...mine.achievements])],
    seriesBest: Math.max(stored.seriesBest, mine.seriesBest),
  };
}

// Holds the profile and writes every change through. Changes apply to memory at once; the write re-reads storage and
// merges, under navigator.locks when the browser has it. A failed write keeps the progress in memory and sets saveFailed.
export class ProfileStore {
  private profile: Profile;
  private base: Profile;
  private dirty = false;
  private readonly storage: Storage | null;
  private readonly locks: LockManager | null;
  private readonly listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  saveFailed = false;

  // locks: the page's lock manager, or null to write at once (no cross-tab lock).
  constructor(storage: Storage | null, locks: LockManager | null) {
    this.storage = storage;
    this.locks = locks;
    this.profile = storage ? load(storage) : freshProfile();
    this.base = this.profile;
    this.saveFailed = storage === null;
  }

  get current(): Profile {
    return this.profile;
  }

  // Called after every change, save and refresh, so open menus can redraw.
  subscribe(listener: () => void): void {
    this.listeners.add(listener);
  }

  update(change: (p: Profile) => Profile): void {
    this.profile = change(this.profile);
    this.dirty = true;
    this.schedule(false);
  }

  // Erases everything (the Workshop reset). Not merged: the stored profile is replaced outright.
  replace(next: Profile): void {
    this.profile = next;
    this.dirty = true;
    this.schedule(true);
  }

  // Storage changed in another tab: take its profile, keeping any change this tab has not written yet.
  refresh(): void {
    if (!this.storage) return;
    const stored = load(this.storage);
    this.profile = this.dirty ? mergeProfiles(stored, this.base, this.profile) : stored;
    this.base = stored;
    this.emit();
  }

  // Writes again after a failed save (the "Retry save" action).
  retry(): void {
    this.schedule(false);
  }

  // The profile as text, for the "Copy save" action.
  copyText(): string {
    return serialize(this.profile);
  }

  private schedule(replace: boolean): void {
    const locks = this.locks;
    if (!locks) {
      this.persist(replace);
      return;
    }
    this.queue = this.queue.then(() => locks.request(LOCK_NAME, () => this.persist(replace)));
  }

  private persist(replace: boolean): void {
    if (!this.storage) {
      this.saveFailed = true;
      this.emit();
      return;
    }
    const stored = load(this.storage);
    const next = replace ? this.profile : mergeProfiles(stored, this.base, this.profile);
    const ok = save(this.storage, next);
    if (ok) {
      this.profile = next;
      this.base = next;
      this.dirty = false;
    }
    this.saveFailed = !ok;
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

// Biome defaults to jungle for levels that do not name one. The award and the campaign list both use this key.
export function levelKeyOf(level: Level): string {
  return levelKey(level.biome ?? 'jungle', level.seed);
}

// The campaign key of a listed level, read from its manifest entry: no level is generated to form it.
export function campaignKey(index: number): string {
  const entry = LEVELS[index];
  return levelKey(entry.biome, entry.seed);
}

// The campaign level a run is on: campaign and rescue runs name one; a Daily run draws its level from the date.
export function levelIndexOf(config: RunConfig): number | null {
  if (config.kind === 'campaign') return config.level ?? 0;
  if (config.kind === 'daily') return dailyIndex(config.date ?? '', LEVEL_COUNT);
  if (config.kind === 'series' && config.series) return config.series.challengeIds[config.series.index] ?? null;
  return null;
}

export interface Settlement {
  mode: RunConfig['kind'];
  earned: number; // only the improvement over the previous best (plus the daily bonus) is banked
  bank: number;
  spent: number;
  par: number | null; // the level's par cost, when the village was saved
  nextLevel: number | null; // the next campaign level, when this run saved it
  saveFailed: boolean;
  score: number; // the banked score, with the bonus objective's share when it was met
  medal: Medal;
  nextTarget: string; // the criterion the next medal up needs, in words
  previousBest: number; // the best score on this level or date before this run
  objective: { text: string; met: boolean } | null; // the bonus objective, for campaign, daily and rescue runs
  newAchievements: Achievement[];
  series: SeriesRun | null; // the rescue chain after this island (null outside a rescue run)
  summary: RunSummary;
}

// What the profile says about the player's career, for the achievements that read it.
function careerOf(p: Profile, today: string, tutorialDone: boolean): Career {
  const biomes = new Set(Object.entries(p.levels).filter(([, r]) => r.cleared).map(([k]) => k.slice(0, k.lastIndexOf(':'))));
  return {
    goldLevels: Object.values(p.levels).filter((r) => r.bestMedal === 3).length,
    streak: dailyStreak(p.dailies, today),
    biomesCleared: biomes.size,
    tutorialDone,
  };
}

// Awards a finished run once and saves at once: the record, the medal, the bonus objective and any achievements the
// run earned. Practice and tutorial runs bank nothing; the tutorial can still earn its achievement.
export function settle(
  config: RunConfig,
  game: Game,
  level: Level,
  store: ProfileStore,
  events: readonly GameEvent[],
  today: string,
): Settlement {
  const outcome = game.outcome;
  const index = levelIndexOf(config);
  const par = index !== null ? LEVELS[index].par : null;
  const medal = medalFor(outcome, par, lavaOnly(level));
  const objectiveDef = index !== null && config.kind !== 'tutorial' ? objectiveFor(index, level) : null;
  // The bonus objective adds its share to the score when the saved run met it.
  const objectiveHit = objectiveDef !== null && objectiveMet(objectiveDef, runSummary(events, outcome, level, { par }), outcome, game);
  const base = scoreOf(game).total;
  const score = objectiveHit ? Math.round(base * (1 + OBJECTIVE_BONUS)) : base;
  const run: RunResult = { saved: outcome.saved, score, medal, spent: game.spent };
  const key = config.kind === 'campaign' || config.kind === 'series' ? levelKeyOf(level) : null;
  const previousBest =
    config.kind === 'daily'
      ? (store.current.dailies[config.date ?? '']?.bestScore ?? 0)
      : key !== null
        ? (store.current.levels[key]?.bestScore ?? store.current.best[key] ?? 0)
        : 0;
  const series = config.kind === 'series' && config.series ? advance(config.series, outcome.saved) : null;

  let earned = 0;
  let newAchievements: Achievement[] = [];
  let summary: RunSummary = runSummary(events, outcome, level, { par, career: careerOf(store.current, today, false) });
  const tutorialDone = config.kind === 'tutorial' && outcome.saved;
  store.update((p) => {
    let next = p;
    if (config.kind === 'campaign' || config.kind === 'series') {
      const r = awardRun(next, levelKeyOf(level), run);
      earned = r.earned;
      next = r.profile;
    } else if (config.kind === 'daily') {
      const r = awardDailyRun(next, config.date ?? '', index ?? 0, run);
      earned = r.earned;
      next = r.profile;
    }
    if (series && seriesDone(series)) next = recordSeries(next, series.savedCount);
    summary = runSummary(events, outcome, level, { par, career: careerOf(next, today, tutorialDone || next.achievements.includes('tutorial')) });
    // Practice seeds bank nothing and earn no achievements.
    if (config.kind === 'practice') return next;
    const unlocked = unlockAchievements(next, summary);
    newAchievements = unlocked.earned;
    return unlocked.profile;
  });
  return {
    mode: config.kind,
    earned,
    bank: store.current.bank,
    spent: game.spent,
    par: outcome.saved ? par : null,
    nextLevel: outcome.saved && index !== null && config.kind === 'campaign' && index + 1 < LEVEL_COUNT ? index + 1 : null,
    saveFailed: store.saveFailed,
    score,
    medal,
    nextTarget: nextTarget(outcome, par, lavaOnly(level)),
    previousBest,
    objective: objectiveDef === null ? null : { text: describeObjective(objectiveDef), met: objectiveHit },
    newAchievements,
    series,
    summary,
  };
}
