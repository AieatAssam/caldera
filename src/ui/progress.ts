// Profile storage and the end-of-run settlement: what a finished game earns and where the player goes next.
import { scoreOf } from '../game/economy';
import type { Game } from '../game/game';
import { LEVELS, LEVEL_COUNT, validatedLevel } from '../game/levels';
import { award, awardDaily, freshProfile, levelKey, load, save, type Profile } from '../game/meta';
import type { Level } from '../game/level';
import type { GameRoute } from './route';

// The browser's localStorage, or null where the browser refuses access (disabled storage, some private modes).
export function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Holds the profile and writes every change through. A failed write keeps the new profile in memory and sets saveFailed.
export class ProfileStore {
  private profile: Profile;
  private readonly storage: Storage | null;
  saveFailed = false;

  constructor(storage: Storage | null) {
    this.storage = storage;
    this.profile = storage ? load(storage) : freshProfile();
    this.saveFailed = storage === null;
  }

  get current(): Profile {
    return this.profile;
  }

  commit(next: Profile): void {
    this.profile = next;
    this.saveFailed = this.storage === null || !save(this.storage, next);
  }
}

// Biome defaults to jungle for levels that do not name one. The award and the campaign list both use this key.
export function levelKeyOf(level: Level): string {
  return levelKey(level.biome ?? 'jungle', level.seed);
}

export interface Settlement {
  mode: 'campaign' | 'daily' | 'practice' | 'tutorial';
  earned: number; // only the improvement over the previous best (plus the daily bonus) is banked
  bank: number;
  spent: number;
  par: number | null; // the level's par cost, when the village was saved
  nextIndex: number | null; // the next campaign level, when it is unlocked
  saveFailed: boolean;
}

// Awards a finished run once and saves at once. Campaign pays by level key, daily by date, practice pays nothing.
export function settle(route: GameRoute, game: Game, level: Level, store: ProfileStore): Settlement {
  // The tutorial banks nothing and has no next level.
  if (route.kind === 'tutorial')
    return {
      mode: 'tutorial',
      earned: 0,
      bank: store.current.bank,
      spent: game.spent,
      par: null,
      nextIndex: null,
      saveFailed: store.saveFailed,
    };
  const score = scoreOf(game).total;
  const p = store.current;
  let earned = 0;
  if (route.kind === 'campaign') {
    const r = award(p, levelKeyOf(level), score);
    earned = r.earned;
    store.commit(r.profile);
  } else if (route.kind === 'daily') {
    const r = awardDaily(p, route.date, score);
    earned = r.earned;
    store.commit(r.profile);
  }
  const index = route.kind === 'practice' ? null : route.index;
  const unlockedNext =
    route.kind === 'campaign' && route.index + 1 < LEVEL_COUNT && (store.current.best[levelKeyOf(level)] ?? 0) > 0;
  return {
    mode: route.kind,
    earned,
    bank: store.current.bank,
    spent: game.spent,
    par: index !== null && game.saved ? LEVELS[index].par : null,
    nextIndex: unlockedNext ? route.index + 1 : null,
    saveFailed: store.saveFailed,
  };
}

// The campaign key of every listed level, from the same level the run would play.
export function campaignKeys(): string[] {
  return LEVELS.map((_, index) => levelKeyOf(validatedLevel(index)));
}
