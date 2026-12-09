// Flow forecast: when lava, mud or flood water would first reach each column if the eruption ran from the world as it
// stands now (the player's earthworks included). Runs on a headless copy, so the live game is never touched.
import { Mat } from '../sim/materials';
import { World, type Chunk } from '../sim/world';
import { Game } from './game';
import type { Level } from './level';
import { cloneLevel } from './solver';

const NEVER = 0;
const TICK_CAP = 0xffff;
const PROGRESS_EVERY = 30;

// Everything the forecast reads, as plain data that survives postMessage (the worker rebuilds the level from it).
export interface ForecastSnapshot {
  level: Omit<Level, 'world'>;
  world: { w: number; h: number; d: number; cells: Uint8Array; meta: Uint8Array; tick: number; rngState: number; chunks: Chunk[] };
}

// Copies the live world's state. Structured cloning copies the arrays when the snapshot is posted, so later sim
// steps do not reach the forecast.
export function snapshotOf(level: Level): ForecastSnapshot {
  const { world, ...rest } = level;
  return {
    level: rest,
    world: { w: world.w, h: world.h, d: world.d, cells: world.cells, meta: world.meta, tick: world.tick, rngState: world.rng.state, chunks: world.chunks },
  };
}

export function restoreLevel(s: ForecastSnapshot): Level {
  const world = new World(s.world.w, s.world.h, s.world.d, 0);
  world.cells.set(s.world.cells);
  world.meta.set(s.world.meta);
  world.tick = s.world.tick;
  world.rng.state = s.world.rngState;
  world.chunks = s.world.chunks;
  world.wakeAll();
  return { ...s.level, world };
}

// Per column (x + z * w): the first eruption tick (1-based, capped at 65535) at which lava or mud stands above the
// column's pre-eruption top, or flood water does on a column that was land, 0 when it never does. Sea columns take no
// water: their surface settles in the first ticks of any run, which is not a flood. Deterministic: the clone carries
// the world's rng state. progress, when given, is called every few dozen ticks with the tick reached.
export function forecast(game: Game, progress?: (tick: number) => void): Uint16Array {
  return forecastOf(game.level, progress);
}

export function forecastOf(level: Level, progress?: (tick: number) => void): Uint16Array {
  const sim = new Game(cloneLevel(level));
  sim.villagers = [];
  sim.brain = null;
  sim.startPrepare();
  sim.startEruption();
  const top0 = Int16Array.from(sim.terrain.top);
  const dry = Uint8Array.from(sim.terrain.topMat, (m) => (m === Mat.WATER ? 0 : 1));
  const out = new Uint16Array(top0.length).fill(NEVER);
  for (let tick = 1; tick <= level.eruptionTicks && sim.phase === 'eruption'; tick++) {
    sim.step();
    if (progress && tick % PROGRESS_EVERY === 0) progress(tick);
    const { top, topMat } = sim.terrain;
    for (let c = 0; c < top.length; c++) {
      if (out[c] !== NEVER || top[c] <= top0[c] || !isFlow(topMat[c], dry[c] === 1)) continue;
      out[c] = Math.min(tick, TICK_CAP);
    }
  }
  return out;
}

function isFlow(m: number, land: boolean): boolean {
  return m === Mat.LAVA || m === Mat.MUD || (m === Mat.WATER && land);
}
