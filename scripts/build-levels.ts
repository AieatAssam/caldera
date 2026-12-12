// Builds the 65-level campaign into src/game/levels.json. Run with `npm run levels`.
// Each slot has a requested option set (SLOT table below) and its own seed window (slot i scans seeds
// 100*i+1 .. 100*i+24), so slots are independent and run in parallel child processes (`--slot i` prints one slot).
// When no seed in the window validates for the requested options, slots 20-59 try the next simpler set (drop a
// modifier, then the extra hazard, then the biome hazard); the fallback is visible in the table and in the entry's
// options. Slots 0-19 never fall back: each introduces one thing, and a slot that cannot is a build error.
// DIVERSION_SLOTS ask for a diversion level instead of a wall level.
// Validation (src/game/validate.ts) rejects a level with featured hazards unless the plain lava par plan loses it and
// the solver's plan carries a counter; the counter names the plan family in the distribution printed at the end.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Biome, Hazard, Modifier } from '../src/game/level.ts';
import type { LevelEntry } from '../src/game/levels.ts';
import { generateLevel, SPILL_EVERY } from '../src/game/procgen.ts';
import { DIVERSION } from '../src/game/solver.ts';
import { validateLevel, wallWithin } from '../src/game/validate.ts';

declare const process: {
  argv: string[];
  execPath: string;
  stdout: { write(s: string): void };
  exitCode?: number;
};

interface Options {
  biome: Biome;
  hazards: Hazard[];
  modifiers: Modifier[];
}

interface SlotResult {
  slot: number;
  requested: Options;
  used: Options;
  scanned: number;
  entry: LevelEntry;
  plain: string; // the plain lava par plan the level defeats ('' without featured hazards)
  reasons: string[]; // per seed tried: 'ok' or why it was rejected
}

// Pyroclastic slots: built as slots 60-64 (their own seed windows) and played at PYRO_AT onward, one new thing each:
// the pyroclastic flow first, then the lateral blast, each then on another biome. They never fall back.
const PYRO: Options[] = [
  { biome: 'jungle', hazards: ['lava', 'pdc'], modifiers: [] },
  { biome: 'desert', hazards: ['lava', 'pdc'], modifiers: [] },
  { biome: 'jungle', hazards: ['lava', 'blast'], modifiers: [] },
  { biome: 'farmland', hazards: ['lava', 'pdc'], modifiers: [] },
  { biome: 'desert', hazards: ['lava', 'blast'], modifiers: [] },
];
const PYRO_FIRST = 60;
const PYRO_AT = 21;
const COUNT = PYRO_FIRST + PYRO.length;
const WINDOW = 100; // seeds per slot
const TRIES = 24; // seeds tried for the requested option set before falling back
const FALLBACK_TRIES = 12; // ... and for each simpler set
const WORKERS = 8;
const OUT = new URL('../src/game/levels.json', import.meta.url);
// Diversion slots (lava only, at most night or rain): only seeds with a spillway (multiples of SPILL_EVERY) are tried,
// and only a level whose par plan is a diversion is kept. No other slot keeps a diversion level. The diversion
// positions are filled in order of par (the assembly below), so the cheapest cut is level 4 and the cut plus plug,
// the costliest, is level 19. The seeds come from their own slots; only the positions move.
const DIVERSION_SLOTS = [4, 6, 8, 10, 11, 19];

const DEFAULT: Options = { biome: 'jungle', hazards: ['lava'], modifiers: [] };
// Slots 10-19: one new thing each (the last one is the desert biome).
const ONE_NEW: Options[] = [
  { ...DEFAULT, modifiers: ['night'] },
  { ...DEFAULT, modifiers: ['rain'] },
  { ...DEFAULT, hazards: ['lava', 'ashfall'] },
  { ...DEFAULT, hazards: ['lava', 'wildfire'] },
  { ...DEFAULT, hazards: ['lava', 'gas'] },
  { ...DEFAULT, modifiers: ['secondVent'] },
  { ...DEFAULT, modifiers: ['quake'] },
  { ...DEFAULT, hazards: ['lava', 'flood'] },
  { ...DEFAULT, hazards: ['lava', 'lahar'] },
  { biome: 'desert', hazards: ['lava'], modifiers: [] },
];
// Slots 20-59: biomes cycle; tiers of 10 slots add a modifier (30-39), a second hazard (40-49) and a second
// modifier (50-59).
const BIOMES: Biome[] = ['glacier', 'desert', 'farmland', 'jungle'];
const BIOME_HAZARD: Record<Biome, Hazard> = { glacier: 'lahar', desert: 'wildfire', farmland: 'flood', jungle: 'wildfire' };
const EXTRA_HAZARD: Hazard[] = ['gas', 'ashfall'];
const POOL: Modifier[] = ['rain', 'night', 'quake', 'secondVent'];
// Modifier and extra-hazard picks rotate against the biome cycle, so each modifier meets several biomes.
const mod = (k: number, n: number): Modifier => POOL[(k + (k >> 2) + n) % 4];

function requested(slot: number): Options {
  if (slot >= PYRO_FIRST) return PYRO[slot - PYRO_FIRST];
  if (slot < 10) return DEFAULT;
  if (slot < 20) return ONE_NEW[slot - 10];
  const k = slot - 20;
  const biome = BIOMES[k % 4];
  const tier = Math.floor(k / 10);
  const hazards: Hazard[] = ['lava', BIOME_HAZARD[biome]];
  if (tier >= 2) hazards.push(EXTRA_HAZARD[(k >> 1) % 2]);
  const modifiers: Modifier[] = [];
  if (tier >= 1) modifiers.push(mod(k, 0));
  if (tier >= 3) modifiers.push(mod(k, 1));
  return { biome, hazards, modifiers };
}

// The next simpler option set, or null when nothing is left to drop.
function simpler(o: Options): Options | null {
  if (o.modifiers.length > 0) return { ...o, modifiers: o.modifiers.slice(0, -1) };
  if (o.hazards.length > 1) return { ...o, hazards: o.hazards.slice(0, -1) };
  return null;
}

function buildSlot(slot: number): SlotResult {
  const want = requested(slot);
  const reasons: string[] = [];
  let scanned = 0;
  const diversion = DIVERSION_SLOTS.includes(slot);
  for (let cur: Options | null = want; cur; cur = slot < 20 || slot >= PYRO_FIRST ? null : simpler(cur)) {
    for (let j = 1; j <= (cur === want ? TRIES : FALLBACK_TRIES); j++) {
      const seed = diversion ? (Math.floor((WINDOW * slot) / SPILL_EVERY) + j) * SPILL_EVERY : WINDOW * slot + j;
      scanned++;
      let level;
      try {
        level = generateLevel(seed, cur);
      } catch {
        continue; // this seed has no valid island for these options
      }
      const v = validateLevel(level);
      const wrong = v.ok && (v.counter === DIVERSION) !== diversion;
      const why = diversion ? 'not a diversion level' : 'a diversion level outside the diversion slots';
      reasons.push(`${seed}: ${wrong ? why : v.ok ? 'ok' : v.reason}`);
      if (wrong) continue;
      if (
        !v.ok ||
        v.cost === undefined ||
        v.budget === undefined ||
        v.par === undefined ||
        v.summary === undefined ||
        v.counter === undefined
      )
        continue;
      const entry: LevelEntry = {
        seed,
        biome: cur.biome,
        hazards: cur.hazards,
        modifiers: cur.modifiers,
        budget: v.budget,
        par: v.par,
        cost: v.cost,
        baselineTicksToLoss: v.baseline.lossTick,
        planSummary: v.summary,
        counter: v.counter,
        ...(diversion ? { wall: wallWithin(level, v.budget) } : {}),
        scanned,
      };
      return { slot, requested: want, used: cur, scanned, entry, plain: v.plainSummary ?? '', reasons };
    }
  }
  throw new Error(`slot ${slot}: nothing validates for ${fmt(want)}${slot < 20 ? '' : ' or anything simpler'}:\n${reasons.join('\n')}`);
}

function runChild(slot: number): Promise<SlotResult> {
  const register = new URL('../scripts/register.mjs', import.meta.url).href;
  const script = fileURLToPath(import.meta.url);
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['--import', register, script, '--slot', String(slot)],
      { maxBuffer: 1 << 22 },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(JSON.parse(stdout) as SlotResult);
      },
    );
  });
}

async function runAll(): Promise<SlotResult[]> {
  const results: SlotResult[] = new Array(COUNT);
  let next = 0;
  const worker = async (): Promise<void> => {
    // Highest slots first: they have the most hazards and the longest scans, so they start before the quick ones.
    while (next < COUNT) {
      const slot = COUNT - 1 - next++;
      results[slot] = await runChild(slot);
      process.stdout.write(`slot ${slot} done\n`);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  return results;
}

const fmt = (o: Options): string => `${o.biome} [${o.hazards.join(',')}] {${o.modifiers.join(',')}}`;
const sameOptions = (a: Options, b: Options): boolean => fmt(a) === fmt(b);

const slotArg = process.argv.indexOf('--slot');
if (slotArg >= 0) {
  process.stdout.write(JSON.stringify(buildSlot(Number(process.argv[slotArg + 1]))));
} else {
  const t0 = performance.now();
  const results = await runAll();
  // Gentle start: the default wall levels are played cheapest par first, around the diversion positions. The diversion
  // levels rise the same way: cheapest par at the first diversion position, so a cheap cut is taught before the plug.
  const isDiversion = (k: number): boolean => DIVERSION_SLOTS.includes(k);
  const walls = results
    .slice(0, 10)
    .filter((r) => !isDiversion(r.slot))
    .sort((a, b) => a.entry.cost - b.entry.cost || a.entry.seed - b.entry.seed);
  const diversions = results
    .filter((r) => isDiversion(r.slot))
    .sort((a, b) => a.entry.par - b.entry.par || a.entry.seed - b.entry.seed);
  const main = results.slice(0, PYRO_FIRST).map((r, k) => {
    if (isDiversion(k)) return diversions[DIVERSION_SLOTS.indexOf(k)];
    return k < 10 ? (walls.shift() ?? r) : r;
  });
  const campaign = [...main.slice(0, PYRO_AT), ...results.slice(PYRO_FIRST), ...main.slice(PYRO_AT)];
  const entries = campaign.map((r) => r.entry);
  writeFileSync(OUT, JSON.stringify(entries, null, 2) + '\n');

  process.stdout.write('\nslot  options                                    fallback from                              seed  cost  tried  counter                      plan\n');
  campaign.forEach((r, k) => {
    const fb = sameOptions(r.requested, r.used) ? '' : fmt(r.requested);
    process.stdout.write(
      `${String(k).padStart(4)}  ${fmt(r.used).padEnd(42)} ${fb.padEnd(42)} ${String(r.entry.seed).padStart(5)} ${String(r.entry.cost).padStart(5)} ${String(r.scanned).padStart(6)}  ${(r.entry.counter || '-').padEnd(28)} ${r.entry.planSummary}${r.plain ? ` (plain plan ${r.plain} loses)` : ''}\n`,
    );
  });
  const families = new Map<string, number>();
  for (const e of entries) families.set(e.counter || 'lava wall', (families.get(e.counter || 'lava wall') ?? 0) + 1);
  process.stdout.write(
    `\nplan families (counter): ${[...families].sort((a, b) => b[1] - a[1]).map(([f, n]) => `${f} x${n}`).join('; ')}\n`,
  );
  const spread = (xs: number[], f: (x: number) => string): string => {
    const o = [...xs].sort((a, b) => a - b);
    return `min ${f(o[0])} median ${f(o[o.length >> 1])} max ${f(o[o.length - 1])}`;
  };
  process.stdout.write(
    `par ${spread(entries.map((e) => e.par), String)}; par / budget ${spread(entries.map((e) => e.par / e.budget), (x) => x.toFixed(2))}\n`,
  );
  const rejects = new Map<string, number>();
  for (const r of results)
    for (const line of r.reasons) {
      const why = line.replace(/^\d+: /, '').replace(/\(.*\)/, '(...)');
      if (why !== 'ok') rejects.set(why, (rejects.get(why) ?? 0) + 1);
    }
  process.stdout.write(`rejected seeds: ${[...rejects].map(([w, n]) => `${w} x${n}`).join('; ')}\n`);
  const sec = (performance.now() - t0) / 1000;
  process.stdout.write(`${entries.length} levels written, ${sec.toFixed(0)} s wall\n`);
}
