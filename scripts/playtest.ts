// Human-like playtest of the campaign (src/game/bot.ts). Run with `npm run playtest [-- options]`:
//   --levels 0-24   campaign indices (a range or a comma list)
//   --bots 4        bots per profile
//   --attempts 5    attempts per level (a bot moves on after its first win)
//   --profiles novice,casual,careful,expert
// Each bot plays the levels in order and keeps its memory across them. Work is split into child processes (one per
// bot, `--job` prints its rows as JSON). Writes PLAYTEST.md and playtest.json at the repo root.
// A run stops when the village is lost (the loss is final), so casualties on a lost run are counted at that moment.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { newMemory, playLevel, PROFILES, type AttemptContext } from '../src/game/bot.ts';
import { LEVELS, validatedLevel } from '../src/game/levels.ts';

declare const process: { argv: string[]; execPath: string; stdout: { write(s: string): void } };

type ProfileName = keyof typeof PROFILES;

interface Job {
  profile: ProfileName;
  bots: number[];
  levels: number[];
  attempts: number;
}

// One attempt, as written to playtest.json.
interface Row {
  profile: ProfileName;
  bot: number;
  level: number;
  attempt: number; // 1-based
  saved: boolean;
  medal: number;
  dead: number;
  villagers: number;
  spent: number;
  budget: number;
  arm: string;
  extras: string[];
  kinds: Record<string, number>;
  refused: number;
  cancelled: number;
  deaths: Record<string, number>;
  losses: Record<string, number>;
  seen: string[];
  readyTick: number;
  rushed: boolean;
  evacTick: number;
  lossTick: number;
}

const WORKERS = availableParallelism();
// Order kinds of the starting loadout (the tools on the rail without a Workshop unlock).
const STARTER = ['trench', 'berm', 'dam', 'road', 'clear', 'charge', 'shelter', 'evacuate'];
// The order kind or plan feature that shows a level's counter (levels.json `counter` tags) was found.
const COUNTER_SIGN: Record<string, (r: Row) => boolean> = {
  firebreak: (r) => (r.kinds.clear ?? 0) > 0,
  shelter: (r) => (r.kinds.shelter ?? 0) > 0,
  'early evacuation': (r) => r.extras.includes('earlyEvac') || r.arm === 'evacuate',
  'flank wall': (r) => r.extras.includes('flank'),
  'double wall': (r) => r.extras.includes('double'),
  diversion: (r) => r.arm === 'divert',
};

function runJob(job: Job): Row[] {
  const rows: Row[] = [];
  const mems = job.bots.map(() => newMemory());
  const pIndex = Object.keys(PROFILES).indexOf(job.profile);
  for (const level of job.levels) {
    const entry = LEVELS[level];
    const lv = validatedLevel(level);
    let forecast: Uint16Array | undefined;
    job.bots.forEach((bot, k) => {
      const ctx: AttemptContext = { level: lv, key: String(entry.seed), profile: PROFILES[job.profile], par: entry.par, counter: entry.counter, forecast };
      const seed = (pIndex + 1) * 1000003 + bot * 7919 + level * 104729;
      playLevel(ctx, mems[k], seed, job.attempts).forEach((r, a) =>
        rows.push({
          profile: job.profile, bot, level, attempt: a + 1, saved: r.saved, medal: r.medal, dead: r.dead,
          villagers: r.villagers, spent: r.spent, budget: r.budget, arm: r.plan.arm, extras: r.plan.extras, kinds: r.kinds,
          refused: r.refused, cancelled: r.cancelled, deaths: r.deaths, losses: r.losses, seen: r.seen,
          readyTick: r.readyTick, rushed: r.rushed, evacTick: r.evacTick, lossTick: r.lossTick,
        }),
      );
      forecast = ctx.forecast; // the overlay is the same for every bot on this level
    });
  }
  return rows;
}

function runChild(job: Job): Promise<Row[]> {
  const register = new URL('./register.mjs', import.meta.url).href;
  const script = fileURLToPath(import.meta.url);
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['--import', register, script, '--job', JSON.stringify(job)], { maxBuffer: 1 << 28 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(JSON.parse(stdout) as Row[]);
    });
  });
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function parseLevels(s: string): number[] {
  return s.split(',').flatMap((part) => {
    const [a, b] = part.split('-').map(Number);
    if (b === undefined) return [a];
    return Array.from({ length: b - a + 1 }, (_, k) => a + k);
  });
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const fix = (x: number, d = 1): string => (Number.isNaN(x) ? '-' : x.toFixed(d));

function tally(rows: Row[], pick: (r: Row) => Record<string, number>): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) for (const [k, n] of Object.entries(pick(r))) m.set(k, (m.get(k) ?? 0) + n);
  return [...m].sort((a, b) => b[1] - a[1]);
}

interface Stat {
  bots: number;
  first: number; // win rate on the first attempt
  by3: number; // share of bots that had won by attempt 3
  by5: number; // ... by the last attempt
  toWin: number; // mean attempts to the first win, over bots that won
  medals: number[]; // first-win medals: bronze, silver, gold
  dead: number; // mean deaths per attempt
  budgetUsed: number; // mean spent / budget
}

function statOf(rows: Row[], attempts: number): Stat {
  const byBot = new Map<string, Row[]>();
  for (const r of rows) byBot.set(`${r.profile}/${r.bot}`, [...(byBot.get(`${r.profile}/${r.bot}`) ?? []), r]);
  const runs = [...byBot.values()];
  const winAt = runs.map((rs) => rs.find((r) => r.saved)?.attempt ?? Infinity);
  const medals = [0, 0, 0];
  for (const rs of runs) {
    const w = rs.find((r) => r.saved);
    if (w && w.medal > 0) medals[w.medal - 1]++;
  }
  return {
    bots: runs.length,
    first: winAt.filter((a) => a === 1).length / runs.length,
    by3: winAt.filter((a) => a <= 3).length / runs.length,
    by5: winAt.filter((a) => a <= attempts).length / runs.length,
    toWin: mean(winAt.filter((a) => a !== Infinity)),
    medals,
    dead: mean(rows.map((r) => r.dead)),
    budgetUsed: mean(rows.filter((r) => r.budget > 0).map((r) => r.spent / r.budget)),
  };
}

function report(rows: Row[], levels: number[], profiles: ProfileName[], attempts: number, bots: number, seconds: number): string {
  const out: string[] = [];
  const w = (s = ''): number => out.push(s);
  w('# PLAYTEST');
  w();
  w(`Human-like bots (src/game/bot.ts) on campaign levels ${levels[0]}-${levels[levels.length - 1]}: ${bots} bots per profile (${profiles.join(', ')}), up to ${attempts} attempts per level, moving on after the first win. Each bot carries its memory from level to level. ${rows.length} attempts, ${seconds.toFixed(0)} s wall. Regenerate with \`npm run playtest\`; raw rows are in playtest.json.`);
  w();
  w('A run stops when the village is lost (that loss is final), so deaths on lost runs are counted at that moment. "by 3" and "by N" are the share of bots that had won by that attempt. Medals are those of each bot\'s first win (B/S/G). Budget is the mean share spent. Causes count villager deaths (dead:) and buildings lost (lost:).');
  w();
  const flags: string[] = [];
  let prevCasual: number | null = null;
  for (const level of levels) {
    const e = LEVELS[level];
    const lr = rows.filter((r) => r.level === level);
    const chips = [e.biome, ...e.hazards, ...e.modifiers].join(' ');
    w(`## Level ${level}: ${chips}`);
    w();
    w(`Budget ${e.budget}, par ${e.par}; what works: ${e.counter || 'a lava wall'} (${e.planSummary}).`);
    w();
    w(`| profile | first try | by 3 | by ${attempts} | attempts to win | medals B/S/G | deaths/attempt | budget used |`);
    w('|---|---|---|---|---|---|---|---|');
    const stats = new Map<ProfileName, Stat>();
    for (const p of profiles) {
      const s = statOf(lr.filter((r) => r.profile === p), attempts);
      stats.set(p, s);
      w(`| ${p} | ${pct(s.first)} | ${pct(s.by3)} | ${pct(s.by5)} | ${fix(s.toWin)} | ${s.medals.join('/')} | ${fix(s.dead)} | ${pct(s.budgetUsed)} |`);
    }
    w();
    const causes = [...tally(lr, (r) => Object.fromEntries(Object.entries(r.deaths).map(([k, n]) => [`dead:${k}`, n]))), ...tally(lr, (r) => Object.fromEntries(Object.entries(r.losses).map(([k, n]) => [`lost:${k}`, n])))].sort((a, b) => b[1] - a[1]);
    const kinds = tally(lr, (r) => r.kinds);
    const wins = lr.filter((r) => r.saved);
    const winKinds = new Set(tally(wins, (r) => r.kinds).map(([k]) => k));
    const arms = tally(lr, (r) => ({ [r.arm]: 1 }));
    w(`- Top causes: ${causes.slice(0, 5).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
    w(`- Orders placed: ${kinds.map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}; plans tried: ${arms.map(([k, n]) => `${k} ${n}`).join(', ')}`);
    w(`- Never placed: ${STARTER.filter((k) => !kinds.some(([q]) => q === k)).join(', ') || 'none'}; never in a win: ${STARTER.filter((k) => !winKinds.has(k)).join(', ')}`);
    const hazardEvents = tally(lr, (r) => Object.fromEntries(r.seen.map((s) => [s, 1])));
    if (hazardEvents.length) w(`- Hazard events seen (attempts): ${hazardEvents.map(([k, n]) => `${k} ${n}/${lr.length}`).join(', ')}`);
    w();
    const nov = stats.get('novice');
    if (nov && nov.first > 0.9) flags.push(`Level ${level} (${chips}): too easy, novices win first try ${pct(nov.first)}.`);
    const car = stats.get('careful');
    if (car && 1 - car.by5 > 0.7) flags.push(`Level ${level} (${chips}): too hard or unclear, ${pct(1 - car.by5)} of careful bots still lose after ${attempts} tries.`);
    const cas = stats.get('casual')?.first ?? null;
    if (cas !== null && prevCasual !== null && prevCasual - cas >= 0.4)
      flags.push(`Level ${level} (${chips}): difficulty spike, casual first-try wins ${pct(prevCasual)} on level ${level - 1} -> ${pct(cas)}.`);
    if (cas !== null) prevCasual = cas;
    for (const tag of e.counter ? e.counter.split(' + ') : []) {
      const sign = COUNTER_SIGN[tag];
      if (sign && !wins.some(sign)) flags.push(`Level ${level} (${chips}): no bot won with the counter "${tag}".`);
    }
    for (const [hazard, start] of [['pdc', 'pdc-start'], ['blast', 'lateral-blast']] as const) {
      if (!e.hazards.includes(hazard)) continue;
      const skipped = wins.filter((r) => !r.seen.includes(start)).length;
      if (skipped > 0)
        flags.push(`Level ${level} (${chips}): ${skipped} of ${wins.length} wins never saw the ${start} (the eruption was started before preparation tick 1100, so the ${hazard} never happened).`);
    }
  }
  w('## Flags');
  w();
  for (const f of flags) w(`- ${f}`);
  if (flags.length === 0) w('- none');
  w();
  w('## By profile, all levels');
  w();
  w(`| profile | first try | by ${attempts} | deaths/attempt | refused orders/attempt | rushed starts | plan mix |`);
  w('|---|---|---|---|---|---|---|');
  for (const p of profiles) {
    const pr = rows.filter((r) => r.profile === p);
    const per = levels.map((l) => statOf(pr.filter((r) => r.level === l), attempts));
    const arms = tally(pr, (r) => ({ [r.arm]: 1 }));
    w(`| ${p} | ${pct(mean(per.map((s) => s.first)))} | ${pct(mean(per.map((s) => s.by5)))} | ${fix(mean(pr.map((r) => r.dead)))} | ${fix(mean(pr.map((r) => r.refused)), 2)} | ${pct(pr.filter((r) => r.rushed).length / pr.length)} | ${arms.map(([k, n]) => `${k} ${n}`).join(', ')} |`);
  }
  w();
  return out.join('\n');
}

const jobArg = process.argv.indexOf('--job');
if (jobArg >= 0) {
  process.stdout.write(JSON.stringify(runJob(JSON.parse(process.argv[jobArg + 1]) as Job)));
} else {
  const t0 = performance.now();
  const levels = parseLevels(arg('levels', '0-24'));
  const bots = Number(arg('bots', '4'));
  const attempts = Number(arg('attempts', '5'));
  const profiles = arg('profiles', Object.keys(PROFILES).join(',')).split(',') as ProfileName[];
  for (const p of profiles) if (!(p in PROFILES)) throw new Error(`unknown profile ${p}`);
  // One job per bot keeps every core busy to the end. (A job with several bots shares one forecast per level.)
  const jobs: Job[] = profiles.flatMap((profile) => Array.from({ length: bots }, (_, b) => ({ profile, levels, attempts, bots: [b] })));
  const rows: Row[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const job = jobs[next++];
      rows.push(...(await runChild(job)));
      process.stdout.write(`${job.profile} bots ${job.bots.join(',')} done\n`);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  rows.sort((a, b) => a.level - b.level || a.profile.localeCompare(b.profile) || a.bot - b.bot || a.attempt - b.attempt);
  const seconds = (performance.now() - t0) / 1000;
  const root = new URL('../', import.meta.url);
  writeFileSync(new URL('playtest.json', root), JSON.stringify({ levels, bots, attempts, profiles, rows }) + '\n');
  writeFileSync(new URL('PLAYTEST.md', root), report(rows, levels, profiles, attempts, bots, seconds));
  process.stdout.write(`${rows.length} attempts, ${seconds.toFixed(0)} s wall; wrote PLAYTEST.md and playtest.json\n`);
}
