// Profile storage and the end-of-run settlement: what a finished game earns and where the player goes next.
import { scoreOf } from '../game/economy';
import type { Game } from '../game/game';
import { LEVELS, LEVEL_COUNT } from '../game/levels';
import { award, awardDaily, freshProfile, levelKey, load, save, serialize, type Profile } from '../game/meta';
import type { Level } from '../game/level';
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
// the deltas this tab made since base; bests and daily scores keep the higher value; unlocks are a union.
export function mergeProfiles(stored: Profile, base: Profile, mine: Profile): Profile {
  const keepMax = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
    return out;
  };
  // Fields this merge does not know about keep the stored value: the other tab's newer records are never dropped.
  return {
    ...stored,
    bank: Math.max(0, stored.bank + (mine.bank - base.bank)),
    lifetime: Math.max(0, stored.lifetime + (mine.lifetime - base.lifetime)),
    unlocked: [...new Set([...stored.unlocked, ...mine.unlocked])].sort(),
    best: keepMax(stored.best, mine.best),
    daily: keepMax(stored.daily, mine.daily),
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

export interface Settlement {
  mode: 'campaign' | 'daily' | 'practice' | 'tutorial';
  earned: number; // only the improvement over the previous best (plus the daily bonus) is banked
  bank: number;
  spent: number;
  par: number | null; // the level's par cost, when the village was saved
  nextLevel: number | null; // the next campaign level, when it is unlocked
  saveFailed: boolean;
}

// Awards a finished run once and saves at once. Campaign pays by level key, daily by date, practice pays nothing.
export function settle(config: RunConfig, game: Game, level: Level, store: ProfileStore): Settlement {
  // The tutorial banks nothing and has no next level.
  if (config.kind === 'tutorial')
    return { mode: 'tutorial', earned: 0, bank: store.current.bank, spent: game.spent, par: null, nextLevel: null, saveFailed: store.saveFailed };
  const score = scoreOf(game).total;
  let earned = 0;
  if (config.kind === 'campaign') {
    const key = levelKeyOf(level);
    store.update((p) => {
      const r = award(p, key, score);
      earned = r.earned;
      return r.profile;
    });
  } else if (config.kind === 'daily') {
    const date = config.date ?? '';
    store.update((p) => {
      const r = awardDaily(p, date, score);
      earned = r.earned;
      return r.profile;
    });
  }
  const index = config.kind === 'campaign' ? (config.level ?? 0) : null;
  const unlockedNext = index !== null && index + 1 < LEVEL_COUNT && (store.current.best[levelKeyOf(level)] ?? 0) > 0;
  return {
    mode: config.kind,
    earned,
    bank: store.current.bank,
    spent: game.spent,
    par: index !== null && game.saved ? LEVELS[index].par : null,
    nextLevel: unlockedNext && index !== null ? index + 1 : null,
    saveFailed: store.saveFailed,
  };
}
