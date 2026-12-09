// Meta-progression: score earned on levels banks into a profile that buys unlocks.
// Pure and DOM-free. Callers pass the ISO date and a Storage-like object; nothing here reads the clock or Math.random.
import { LEVELS } from './levels';
import {
  emptyLevelRecord,
  isIsoDate,
  isSafeSeed,
  newAchievements,
  recordRun,
  type Achievement,
  type DailyRecord,
  type LevelRecord,
  type Medal,
  type RunResult,
  type RunSummary,
} from './records';
import { BIOMES } from './level';
import { ACHIEVEMENTS } from './records';

type UnlockKind = 'machine' | 'crew' | 'overlay' | 'explosive';

export interface Unlock {
  id: string;
  name: string;
  kind: UnlockKind;
  cost: number;
  requires?: string;
  blurb: string;
}

export const UNLOCKS: readonly Unlock[] = [
  { id: 'excavator', name: 'Excavator', kind: 'machine', cost: 400, blurb: 'A digging machine that clears earth faster than villagers can.' },
  { id: 'bulldozer', name: 'Bulldozer', kind: 'machine', cost: 300, blurb: 'A machine that pushes earth back in to build berms and dams.' },
  { id: 'pump', name: 'Pump', kind: 'machine', cost: 350, blurb: 'Moves liquid along a laid pipe away from the danger.' },
  { id: 'drill', name: 'Drill', kind: 'machine', cost: 600, blurb: 'Lets you bury explosive charges below the surface.' },
  { id: 'crew-pace', name: 'Quick Feet', kind: 'crew', cost: 300, blurb: 'Villagers walk 25 % faster.' },
  { id: 'crew-muscle', name: 'Strong Backs', kind: 'crew', cost: 400, blurb: 'Villagers dig 25 % faster.' },
  { id: 'crew-grit', name: 'Hard Lives', kind: 'crew', cost: 300, blurb: 'Villagers survive 50 % more hazard exposure.' },
  { id: 'crew-muscle-2', name: 'Iron Backs', kind: 'crew', cost: 700, requires: 'crew-muscle', blurb: 'Villagers dig 50 % faster in total.' },
  { id: 'forecast', name: 'Lava Forecast', kind: 'overlay', cost: 500, blurb: 'Shows a simulated lava flow forecast during Survey.' },
  { id: 'charge-2', name: 'Wide Charges', kind: 'explosive', cost: 250, blurb: 'Surface charges reach radius 2.' },
  { id: 'deep-charge', name: 'Deep Charges', kind: 'explosive', cost: 450, requires: 'drill', blurb: 'Drilled charges reach radius 5.' },
];

// The biome unlocks that version 1 saves could buy. They had no effect, so parse refunds them at this price.
const LEGACY_BIOME_COST: Readonly<Record<string, number>> = { farmland: 400, desert: 800, glacier: 1200 };
export const DAILY_BONUS = 150;
const DAILY_BIOME_FREE = 'jungle';

// version 2 adds the per-level and per-day records, the achievements and the best rescue chain. best and daily are
// kept (the menus read them): best is the best saved score per level key, daily the best saved score per date.
export interface Profile {
  version: 2;
  bank: number;
  lifetime: number;
  unlocked: string[];
  best: Record<string, number>;
  daily: Record<string, number>;
  levels: Record<string, LevelRecord>;
  dailies: Record<string, DailyRecord>;
  achievements: string[];
  seriesBest: number;
}

export function freshProfile(): Profile {
  return { version: 2, bank: 0, lifetime: 0, unlocked: [], best: {}, daily: {}, levels: {}, dailies: {}, achievements: [], seriesBest: 0 };
}

export function levelKey(biome: string, seed: number): string {
  return `${biome}:${seed}`;
}

// A level key is biome:seed with a known biome and a safe-integer seed.
export function isLevelKey(k: string): boolean {
  const i = k.lastIndexOf(':');
  if (i < 0) return false;
  const seed = k.slice(i + 1);
  return (BIOMES as readonly string[]).includes(k.slice(0, i)) && /^\d+$/.test(seed) && isSafeSeed(Number(seed)) && String(Number(seed)) === seed;
}

// The campaign's keys in list order, from the validated list (the same keys the game derives from each level).
export function campaignKeys(): string[] {
  return LEVELS.map((e) => levelKey(e.biome, e.seed));
}

function creditable(score: number): boolean {
  return Number.isFinite(score) && score > 0;
}

// Pays only the improvement over the best score on this key.
function awardKey(
  table: Record<string, number>,
  key: string,
  score: number,
): { table: Record<string, number>; earned: number } {
  const prev = table[key] ?? 0;
  if (!creditable(score) || score <= prev) return { table, earned: 0 };
  return { table: { ...table, [key]: score }, earned: score - prev };
}

// The old payout, kept for the menus until they switch to awardRun. It pays a lost run too (REVIEW 1.2).
export function award(p: Profile, key: string, score: number): { profile: Profile; earned: number } {
  const r = awardKey(p.best, key, score);
  const earned = r.earned;
  return {
    profile: { ...p, bank: p.bank + earned, lifetime: p.lifetime + earned, best: r.table },
    earned,
  };
}

// The old daily payout (see award). Pays a lost run too.
export function awardDaily(p: Profile, isoDate: string, score: number): { profile: Profile; earned: number } {
  const firstCompletion = p.daily[isoDate] === undefined && creditable(score);
  const r = awardKey(p.daily, isoDate, score);
  const earned = r.earned + (firstCompletion ? DAILY_BONUS : 0);
  return {
    profile: { ...p, bank: p.bank + earned, lifetime: p.lifetime + earned, daily: r.table },
    earned,
  };
}

// Pays for a finished campaign run. Only a saved village banks anything: the score's improvement over the level's best,
// and the level is cleared. A lost run is an attempt and nothing else. The profile keeps the record either way.
export function awardRun(p: Profile, key: string, run: RunResult): { profile: Profile; earned: number } {
  const prev = p.levels[key] ?? emptyLevelRecord();
  const levels = { ...p.levels, [key]: recordRun(prev, run) };
  if (!run.saved) return { profile: { ...p, levels }, earned: 0 };
  const r = awardKey(p.best, key, run.score);
  const earned = r.earned;
  return { profile: { ...p, bank: p.bank + earned, lifetime: p.lifetime + earned, best: r.table, levels }, earned };
}

// Pays for a finished Daily run: the score's improvement, plus the bonus on the first saved completion of the date.
export function awardDailyRun(
  p: Profile,
  isoDate: string,
  challengeId: number,
  run: RunResult,
): { profile: Profile; earned: number } {
  const prev = p.dailies[isoDate];
  const attempts = (prev?.attempts ?? 0) + 1;
  const best = prev?.bestScore ?? 0;
  const dailies = {
    ...p.dailies,
    [isoDate]: { date: isoDate, challengeId, bestScore: run.saved ? Math.max(best, run.score) : best, attempts },
  };
  if (!run.saved) return { profile: { ...p, dailies }, earned: 0 };
  const firstCompletion = p.daily[isoDate] === undefined;
  const r = awardKey(p.daily, isoDate, run.score);
  const earned = r.earned + (firstCompletion ? DAILY_BONUS : 0);
  return {
    profile: { ...p, bank: p.bank + earned, lifetime: p.lifetime + earned, daily: r.table, dailies },
    earned,
  };
}

// Records the achievements a run earned. Returns the ones that are new.
export function unlockAchievements(p: Profile, run: RunSummary): { profile: Profile; earned: Achievement[] } {
  const earned = newAchievements(p.achievements, run);
  if (earned.length === 0) return { profile: p, earned };
  return { profile: { ...p, achievements: [...p.achievements, ...earned.map((a) => a.id)] }, earned };
}

// Keeps the longest rescue chain.
export function recordSeries(p: Profile, savedCount: number): Profile {
  return savedCount > p.seriesBest ? { ...p, seriesBest: savedCount } : p;
}

export function canBuy(p: Profile, id: string): { ok: boolean; reason?: 'unknown' | 'owned' | 'requires' | 'funds' } {
  const u = UNLOCKS.find((x) => x.id === id);
  if (!u) return { ok: false, reason: 'unknown' };
  if (p.unlocked.includes(id)) return { ok: false, reason: 'owned' };
  if (u.requires !== undefined && !p.unlocked.includes(u.requires)) return { ok: false, reason: 'requires' };
  if (p.bank < u.cost) return { ok: false, reason: 'funds' };
  return { ok: true };
}

export function buy(p: Profile, id: string): Profile | null {
  if (!canBuy(p, id).ok) return null;
  const u = UNLOCKS.find((x) => x.id === id);
  if (!u) return null;
  return { ...p, bank: p.bank - u.cost, unlocked: [...p.unlocked, id].sort() };
}

interface Loadout {
  machines: ('excavator' | 'bulldozer' | 'drill' | 'pump')[];
  walkMul: number;
  digMul: number;
  exposureMul: number;
  forecast: boolean;
  surfaceChargeRadius: 1 | 2;
  drilledCharges: boolean;
  biomes: string[];
}

export function loadoutOf(p: Profile): Loadout {
  const has = (id: string): boolean => p.unlocked.includes(id);
  const digMul = has('crew-muscle-2') ? 0.5 : has('crew-muscle') ? 0.75 : 1;
  return {
    machines: (['excavator', 'bulldozer', 'drill', 'pump'] as const).filter(has),
    walkMul: has('crew-pace') ? 0.75 : 1,
    digMul,
    exposureMul: has('crew-grit') ? 1.5 : 1,
    forecast: has('forecast'),
    surfaceChargeRadius: has('charge-2') ? 2 : 1,
    drilledCharges: has('deep-charge'),
    biomes: [DAILY_BIOME_FREE, ...BIOMES.filter((b) => b !== DAILY_BIOME_FREE && has(b))],
  };
}

// FNV-1a 32-bit over the UTF-16 code units of the date string.
export function dailySeed(isoDate: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < isoDate.length; i++) {
    h ^= isoDate.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function dailyIndex(isoDate: string, levelCount: number): number {
  if (!Number.isInteger(levelCount) || levelCount <= 0) throw new RangeError(`levelCount must be a positive integer, got ${levelCount}`);
  return dailySeed(isoDate) % levelCount;
}

// The daily biome is the same for everyone, so ownership is deliberately ignored.
export function dailyBiome(isoDate: string, _owned: readonly string[]): string {
  return BIOMES[dailySeed(isoDate) % BIOMES.length];
}

export const STORAGE_KEY = 'caldera.profile.v1';

export function serialize(p: Profile): string {
  return JSON.stringify(p);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteNonNegative(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

function nonNegativeInt(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
}

function medalOf(v: unknown): Medal {
  return v === 1 || v === 2 || v === 3 ? v : 0;
}

function scoreTable(v: unknown, validKey: (k: string) => boolean): Record<string, number> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(
    Object.entries(v).filter(([k, s]) => validKey(k) && typeof s === 'number' && Number.isFinite(s) && s >= 0),
  ) as Record<string, number>;
}

function levelRecords(v: unknown): Record<string, LevelRecord> {
  if (!isRecord(v)) return {};
  const out: Record<string, LevelRecord> = {};
  for (const [k, r] of Object.entries(v)) {
    if (!isLevelKey(k) || !isRecord(r)) continue;
    out[k] = {
      cleared: r.cleared === true,
      bestScore: finiteNonNegative(r.bestScore),
      bestMedal: medalOf(r.bestMedal),
      bestSpend: typeof r.bestSpend === 'number' && Number.isFinite(r.bestSpend) && r.bestSpend >= 0 ? r.bestSpend : null,
      attempts: nonNegativeInt(r.attempts),
    };
  }
  return out;
}

function dailyRecords(v: unknown): Record<string, DailyRecord> {
  if (!isRecord(v)) return {};
  const out: Record<string, DailyRecord> = {};
  for (const [k, r] of Object.entries(v)) {
    if (!isIsoDate(k) || !isRecord(r)) continue;
    out[k] = { date: k, challengeId: nonNegativeInt(r.challengeId), bestScore: finiteNonNegative(r.bestScore), attempts: nonNegativeInt(r.attempts) };
  }
  return out;
}

// Owned unlocks that exist, with prerequisites met. Biome purchases from version 1 and any unlock whose prerequisite is
// missing are refunded at their price, so no paid-for item disappears without its cost coming back.
function settleUnlocks(ids: readonly string[], bank: number): { unlocked: string[]; bank: number } {
  const known = new Map(UNLOCKS.map((u) => [u.id, u] as const));
  const owned = new Set<string>();
  let refund = 0;
  for (const id of new Set(ids)) {
    const legacy = LEGACY_BIOME_COST[id];
    if (legacy !== undefined) refund += legacy;
    else if (known.has(id)) owned.add(id);
  }
  let dropped = true;
  while (dropped) {
    dropped = false;
    for (const id of [...owned]) {
      const u = known.get(id);
      if (u?.requires !== undefined && !owned.has(u.requires)) {
        owned.delete(id);
        refund += u.cost;
        dropped = true;
      }
    }
  }
  return { unlocked: [...owned].sort(), bank: bank + refund };
}

// Version 1 saves: their best scores were paid for lost runs too (REVIEW 1.2), so the cleared flags are reconstructed
// from the campaign order: a level is cleared when it sits below the highest campaign index that has a best. Bank,
// unlocks and campaign access carry over unchanged.
function migrateV1(data: Record<string, unknown>): Profile {
  const keys = campaignKeys();
  const best = scoreTable(data.best, isLevelKey);
  const top = keys.reduce((m, k, i) => ((best[k] ?? 0) > 0 ? i : m), -1);
  const levels: Record<string, LevelRecord> = {};
  for (const [k, score] of Object.entries(best)) {
    const i = keys.indexOf(k);
    levels[k] = { ...emptyLevelRecord(), cleared: i >= 0 && i < top, bestScore: score };
  }
  const daily = scoreTable(data.daily, (k) => isIsoDate(k));
  const dailies: Record<string, DailyRecord> = {};
  for (const k of Object.keys(daily)) dailies[k] = { date: k, challengeId: dailyIndex(k, LEVELS.length), bestScore: daily[k], attempts: 1 };
  const settled = settleUnlocks(
    Array.isArray(data.unlocked) ? data.unlocked.filter((id): id is string => typeof id === 'string') : [],
    finiteNonNegative(data.bank),
  );
  return {
    version: 2,
    bank: settled.bank,
    lifetime: finiteNonNegative(data.lifetime),
    unlocked: settled.unlocked,
    best,
    daily,
    levels,
    dailies,
    achievements: [],
    seriesBest: 0,
  };
}

// Reads a stored profile. Version 1 saves migrate; anything unreadable gives a fresh profile.
export function parse(text: string | null): Profile {
  if (text === null) return freshProfile();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return freshProfile();
  }
  if (!isRecord(data)) return freshProfile();
  if (data.version === 1) return migrateV1(data);
  if (data.version !== 2) return freshProfile();
  const settled = settleUnlocks(
    Array.isArray(data.unlocked) ? data.unlocked.filter((id): id is string => typeof id === 'string') : [],
    finiteNonNegative(data.bank),
  );
  const known = new Set(ACHIEVEMENTS.map((a) => a.id));
  return {
    version: 2,
    bank: settled.bank,
    lifetime: finiteNonNegative(data.lifetime),
    unlocked: settled.unlocked,
    best: scoreTable(data.best, isLevelKey),
    daily: scoreTable(data.daily, (k) => isIsoDate(k)),
    levels: levelRecords(data.levels),
    dailies: dailyRecords(data.dailies),
    achievements: Array.isArray(data.achievements)
      ? [...new Set(data.achievements.filter((id): id is string => typeof id === 'string' && known.has(id)))]
      : [],
    seriesBest: nonNegativeInt(data.seriesBest),
  };
}

export function load(storage: Pick<Storage, 'getItem'>): Profile {
  try {
    return parse(storage.getItem(STORAGE_KEY));
  } catch {
    return freshProfile();
  }
}

export function save(storage: Pick<Storage, 'setItem'>, p: Profile): boolean {
  try {
    storage.setItem(STORAGE_KEY, serialize(p));
    return true;
  } catch {
    return false;
  }
}
