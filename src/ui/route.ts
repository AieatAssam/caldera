// URL routing. The URL is parsed once at load into a RunConfig; in-app navigation then starts runs without a reload and
// keeps the URL in step with history.replaceState (see routeSearch). No route parameters is the title menu.
import { LEVEL_COUNT } from '../game/levels';
import type { Biome, Hazard, LevelOptions, Modifier } from '../game/level';
import type { OrderSpec } from '../game/orders';
import { newSeries, type SeriesRun } from '../game/records';

export interface RunConfig {
  kind: 'campaign' | 'daily' | 'practice' | 'tutorial' | 'series';
  level?: number; // campaign: index into LEVELS
  date?: string; // daily: local ISO date
  seriesKey?: string; // series: the key the chain is drawn from (a date or a seed); the same key gives the same islands
  series?: SeriesRun; // series: the chain as far as it has been played
  seriesTotal?: number; // series: the score of the islands already saved in this chain
  seed?: number; // practice: generated level seed
  options?: LevelOptions; // practice: biome, hazards and modifiers
  autoplan?: boolean; // campaign and tutorial: play the solver's plan (test and demo hook)
  blueprint?: OrderSpec[]; // orders restored as queued Survey orders at the start ("retry with plan")
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BIOMES: readonly Biome[] = ['jungle', 'glacier', 'desert', 'farmland'];
const HAZARDS: readonly Hazard[] = ['lava', 'lahar', 'flood', 'ashfall', 'wildfire', 'gas', 'pdc', 'blast'];
const MODIFIERS: readonly Modifier[] = ['secondVent', 'quake', 'rain', 'night'];
const MAX_SEED = 0x7fffffff;
// Keys that name a run; every other query parameter is a dev or display hook and survives navigation.
const ROUTE_KEYS = ['level', 'daily', 'series', 'tutorial', 'seed', 'autoplan', 'biome', 'hazards', 'modifiers', 'phase'] as const;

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

// A real calendar date in YYYY-MM-DD form (02-30 is refused).
export function isCalendarDate(text: string): boolean {
  if (!ISO_DATE.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

// ?daily= plays that date's level, ?level= a campaign level, ?tutorial=1 the tutorial, ?seed= a raw generated level.
// ?autoplan=1 only means something with ?level= or ?tutorial=1.
export function parseRoute(search: string): RunConfig | null {
  const params = new URLSearchParams(search);
  const autoplan = params.get('autoplan') === '1';
  const daily = params.get('daily');
  if (daily !== null && isCalendarDate(daily)) return { kind: 'daily', date: daily };
  const series = params.get('series');
  if (series !== null && (ISO_DATE.test(series) || /^\d{1,10}$/.test(series)))
    return { kind: 'series', seriesKey: series, series: newSeries(series, LEVEL_COUNT), autoplan };
  if (params.get('tutorial') === '1') return { kind: 'tutorial', autoplan };
  const level = params.get('level');
  if (level !== null && /^\d+$/.test(level) && Number(level) < LEVEL_COUNT)
    return { kind: 'campaign', level: Number(level), autoplan };
  const seed = params.get('seed');
  if (seed !== null) {
    const n = /^\d{1,10}$/.test(seed) ? Number(seed) : NaN;
    const valid = Number.isSafeInteger(n) && n <= MAX_SEED;
    return { kind: 'practice', seed: valid ? n : 1, options: levelOptionsOf(search) };
  }
  return null;
}

// The query string that names a run, keeping the dev and display parameters already in the URL.
export function routeSearch(current: string, config: RunConfig | null): string {
  const params = new URLSearchParams(current);
  for (const key of ROUTE_KEYS) params.delete(key);
  if (config?.kind === 'campaign') {
    params.set('level', String(config.level ?? 0));
    if (config.autoplan) params.set('autoplan', '1');
  } else if (config?.kind === 'daily') params.set('daily', config.date ?? '');
  else if (config?.kind === 'series') {
    params.set('series', config.seriesKey ?? '');
    if (config.autoplan) params.set('autoplan', '1');
  }
  else if (config?.kind === 'tutorial') {
    params.set('tutorial', '1');
    if (config.autoplan) params.set('autoplan', '1');
  } else if (config?.kind === 'practice') {
    params.set('seed', String(config.seed ?? 1));
    const o = config.options ?? {};
    if (o.biome) params.set('biome', o.biome);
    if (o.hazards) params.set('hazards', o.hazards.join(','));
    if (o.modifiers) params.set('modifiers', o.modifiers.join(','));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

// The local calendar date as YYYY-MM-DD. The daily challenge uses this, never the UTC date.
export function localIsoDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
