// URL routing. No parameters is the title menu; the game screens are chosen by URL so each one starts from a clean page.
import { LEVEL_COUNT } from '../game/levels';

export type GameRoute =
  | { kind: 'campaign'; index: number; autoplan: boolean }
  | { kind: 'daily'; date: string; index: number }
  | { kind: 'practice'; seed: number };

export type Route = { kind: 'menu' } | GameRoute;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ?daily= picks today's level (dailyIndex), ?level= a campaign level, ?seed= a raw generated level for dev and tests.
// ?autoplan=1 only means something with ?level=; it is a test and demo hook that plays the solver's plan.
export function parseRoute(search: string, dailyIndexOf: (date: string) => number): Route {
  const params = new URLSearchParams(search);
  const daily = params.get('daily');
  if (daily !== null && ISO_DATE.test(daily)) return { kind: 'daily', date: daily, index: dailyIndexOf(daily) };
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
