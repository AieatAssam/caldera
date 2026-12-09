// URL routing. No parameters is the title menu; the game screens are chosen by URL so each one starts from a clean page.
import { LEVEL_COUNT } from '../game/levels';
import type { Biome, Hazard, LevelOptions, Modifier } from '../game/level';

export type GameRoute =
  | { kind: 'campaign'; index: number; autoplan: boolean }
  | { kind: 'daily'; date: string; index: number }
  | { kind: 'tutorial'; autoplan: boolean }
  | { kind: 'practice'; seed: number };

export type Route = { kind: 'menu' } | GameRoute;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BIOMES: readonly Biome[] = ['jungle', 'glacier', 'desert', 'farmland'];
const HAZARDS: readonly Hazard[] = ['lava', 'lahar', 'flood', 'ashfall', 'wildfire', 'gas'];
const MODIFIERS: readonly Modifier[] = ['secondVent', 'quake', 'rain', 'night'];

function oneOf<T extends string>(value: string, allowed: readonly T[]): value is T {
  return (allowed as readonly string[]).includes(value);
}

// Dev and test variants for ?seed= levels: ?biome=, ?hazards=a,b and ?modifiers=a,b. Unknown names are dropped.
export function levelOptionsOf(search: string): LevelOptions {
  const params = new URLSearchParams(search);
  const out: LevelOptions = {};
  const biome = params.get('biome');
  if (biome !== null && oneOf(biome, BIOMES)) out.biome = biome;
  const names = (key: string): string[] => (params.get(key) ?? '').split(',').filter((n) => n !== '');
  const hazards = names('hazards').filter((n): n is Hazard => oneOf(n, HAZARDS));
  if (hazards.length > 0) out.hazards = hazards;
  const modifiers = names('modifiers').filter((n): n is Modifier => oneOf(n, MODIFIERS));
  if (modifiers.length > 0) out.modifiers = modifiers;
  return out;
}

// ?daily= picks today's level (dailyIndex), ?level= a campaign level, ?seed= a raw generated level for dev and tests.
// ?autoplan=1 only means something with ?level=; it is a test and demo hook that plays the solver's plan.
export function parseRoute(search: string, dailyIndexOf: (date: string) => number): Route {
  const params = new URLSearchParams(search);
  const daily = params.get('daily');
  if (daily !== null && ISO_DATE.test(daily)) return { kind: 'daily', date: daily, index: dailyIndexOf(daily) };
  if (params.get('tutorial') === '1') return { kind: 'tutorial', autoplan: params.get('autoplan') === '1' };
  const level = params.get('level');
  if (level !== null && /^\d+$/.test(level) && Number(level) < LEVEL_COUNT)
    return { kind: 'campaign', index: Number(level), autoplan: params.get('autoplan') === '1' };
  const seed = params.get('seed');
  if (seed !== null) {
    const n = Number(seed);
    return { kind: 'practice', seed: Number.isFinite(n) ? n : 1 };
  }
  return { kind: 'menu' };
}

// The local calendar date as YYYY-MM-DD. The daily challenge uses this, never the UTC date.
export function localIsoDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
