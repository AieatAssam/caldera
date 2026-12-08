// Meta-progression: score earned on levels banks into a profile that buys unlocks.
// Pure and DOM-free. Callers pass the ISO date and a Storage-like object; nothing here reads the clock or Math.random.

export type UnlockKind = 'machine' | 'crew' | 'overlay' | 'explosive' | 'biome';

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
  { id: 'farmland', name: 'Farmland', kind: 'biome', cost: 400, blurb: 'Unlocks the farmland biome for levels.' },
  { id: 'desert', name: 'Desert', kind: 'biome', cost: 800, blurb: 'Unlocks the desert biome for levels.' },
  { id: 'glacier', name: 'Glacier', kind: 'biome', cost: 1200, blurb: 'Unlocks the glacier biome for levels.' },
];

const BIOMES = ['jungle', 'farmland', 'desert', 'glacier'] as const;
export const DAILY_BONUS = 150;
const DAILY_BIOME_FREE = 'jungle';

export interface Profile {
  version: 1;
  bank: number;
  lifetime: number;
  unlocked: string[];
  best: Record<string, number>;
  daily: Record<string, number>;
}

export function freshProfile(): Profile {
  return { version: 1, bank: 0, lifetime: 0, unlocked: [], best: {}, daily: {} };
}

export function levelKey(biome: string, seed: number): string {
  return `${biome}:${seed}`;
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

export function award(p: Profile, key: string, score: number): { profile: Profile; earned: number } {
  const r = awardKey(p.best, key, score);
  const earned = r.earned;
  return {
    profile: { ...p, bank: p.bank + earned, lifetime: p.lifetime + earned, best: r.table },
    earned,
  };
}

export function awardDaily(p: Profile, isoDate: string, score: number): { profile: Profile; earned: number } {
  const firstCompletion = p.daily[isoDate] === undefined && creditable(score);
  const r = awardKey(p.daily, isoDate, score);
  const earned = r.earned + (firstCompletion ? DAILY_BONUS : 0);
  return {
    profile: { ...p, bank: p.bank + earned, lifetime: p.lifetime + earned, daily: r.table },
    earned,
  };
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

export interface Loadout {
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

function scoreTable(v: unknown, validKey: (k: string) => boolean): Record<string, number> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(
    Object.entries(v).filter(([k, s]) => validKey(k) && typeof s === 'number' && Number.isFinite(s) && s >= 0),
  ) as Record<string, number>;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parse(text: string | null): Profile {
  if (text === null) return freshProfile();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return freshProfile();
  }
  if (!isRecord(data) || data.version !== 1) return freshProfile();
  const known = new Set(UNLOCKS.map((u) => u.id));
  const unlocked = Array.isArray(data.unlocked)
    ? [...new Set(data.unlocked.filter((id): id is string => typeof id === 'string' && known.has(id)))].sort()
    : [];
  return {
    version: 1,
    bank: finiteNonNegative(data.bank),
    lifetime: finiteNonNegative(data.lifetime),
    unlocked,
    best: scoreTable(data.best, () => true),
    daily: scoreTable(data.daily, (k) => ISO_DATE.test(k)),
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
