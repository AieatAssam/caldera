// Flow forecast: when lava, mud or flood water would first reach each column if the eruption ran from the world as it
// stands now (the player's earthworks included). Runs on a headless copy, so the live game is never touched.
import { Mat } from '../sim/materials';
import { Game } from './game';
import { cloneLevel } from './solver';

const NEVER = 0;
const TICK_CAP = 0xffff;

// Per column (x + z * w): the first eruption tick (1-based, capped at 65535) at which lava or mud stands above the
// column's pre-eruption top, or flood water does on a column that was land, 0 when it never does. Sea columns take no
// water: their surface settles in the first ticks of any run, which is not a flood. Deterministic: the clone carries
// the world's rng state.
export function forecast(game: Game): Uint16Array {
  const { level } = game;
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
