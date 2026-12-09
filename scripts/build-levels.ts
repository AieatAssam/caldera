// Scans seeds 1, 2, ... and writes the first COUNT valid ones to src/game/levels.json.
// Run with `npm run levels` (plain Node with type stripping; scripts/register.mjs resolves extensionless imports).
import { writeFileSync } from 'node:fs';
import { generateLevel } from '../src/game/procgen.ts';
import { validateLevel } from '../src/game/validate.ts';
import type { LevelEntry } from '../src/game/levels.ts';

const COUNT = 60;
const OUT = new URL('../src/game/levels.json', import.meta.url);

const entries: LevelEntry[] = [];
let scanned = 0;
const t0 = performance.now();
for (let seed = 1; entries.length < COUNT; seed++) {
  const v = validateLevel(generateLevel(seed));
  scanned++;
  if (v.ok && v.cost !== undefined && v.budget !== undefined && v.par !== undefined && v.summary !== undefined)
    entries.push({
      seed,
      budget: v.budget,
      par: v.par,
      cost: v.cost,
      baselineTicksToLoss: v.baseline.lossTick,
      planSummary: v.summary,
    });
  process.stdout.write(`seed ${seed}: ${v.ok ? `ok cost ${v.cost} (${v.summary})` : v.reason}\n`);
}
writeFileSync(OUT, JSON.stringify(entries, null, 2) + '\n');
const sec = (performance.now() - t0) / 1000;
process.stdout.write(
  `${entries.length} valid of ${scanned} scanned (${((100 * entries.length) / scanned).toFixed(0)} %), ${sec.toFixed(0)} s, ${(sec / scanned).toFixed(1)} s/seed\n`,
);
