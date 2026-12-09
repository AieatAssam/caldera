import { Mat } from '../sim/materials';
import { explode } from '../sim/structural';
import type { Game } from './game';

// Hazard and modifier runtime, called from Game.step before the sim tick. Every draw uses world.rng.
export const ASHFALL_RATE = 3; // ASH cells per tick
export const ASH_RADIUS = 36; // around the main vent (was 22)
export const BOMB_INTERVAL = 40; // eruption ticks between lava bombs
export const BOMB_MIN = 12; // bomb columns 12-32 from the vent (was 8-20)
export const BOMB_MAX = 32;
export const FUMES_INTERVAL = 3; // eruption ticks between FUMES cells per vent
export const QUAKE_POINTS = 6; // explosions on the steepest rock slopes
export const QUAKE_RADIUS = 2;
export const QUAKE_STUMBLE = 30; // villager cooldown added by a quake
export const RAIN_RATE = 2; // WATER cells per tick
const QUAKE_SAMPLES = 240; // (was 120: the island has four times the columns)
const FUMES_REACH = 10;

// Runs the hazards and modifiers active for the current phase. Rain works in prepare and eruption; everything else
// only in eruption.
export function runHazards(g: Game): void {
  const hazards = g.level.hazards ?? ['lava'];
  const modifiers = g.level.modifiers ?? [];
  if (modifiers.includes('rain') && (g.phase === 'prepare' || g.phase === 'eruption')) rain(g);
  if (g.phase !== 'eruption') return;
  if (hazards.includes('ashfall')) ashfall(g);
  if (hazards.includes('wildfire') && g.phaseTick % BOMB_INTERVAL === 0) bomb(g);
  if (hazards.includes('gas') && g.phaseTick % FUMES_INTERVAL === 0) fumes(g);
  if (hazards.includes('flood')) flood(g);
  if (modifiers.includes('quake') && g.level.quakeTick === g.phaseTick) quake(g);
}

function rain(g: Game): void {
  const w = g.world;
  for (let k = 0; k < RAIN_RATE; k++) {
    const x = g.world.rng.int(w.w);
    const z = g.world.rng.int(w.d);
    if (g.terrain.topMat[x + z * w.w] === Mat.WATER) continue; // sea columns take no rain
    w.set(x, w.h - 1, z, Mat.WATER);
  }
}

function ashfall(g: Game): void {
  const w = g.world;
  const v = g.level.vents[0];
  for (let k = 0; k < ASHFALL_RATE; k++) {
    const dx = w.rng.int(2 * ASH_RADIUS + 1) - ASH_RADIUS;
    const dz = w.rng.int(2 * ASH_RADIUS + 1) - ASH_RADIUS;
    if (dx * dx + dz * dz > ASH_RADIUS * ASH_RADIUS) continue;
    w.set(v.x + dx, w.h - 1, v.z + dz, Mat.ASH);
  }
}

// One lava bomb, 2 above the terrain, on a column BOMB_MIN-BOMB_MAX from the vent. Rejection sampling, so a bomb can be skipped.
function bomb(g: Game): void {
  const w = g.world;
  const v = g.level.vents[0];
  for (let t = 0; t < 20; t++) {
    const dx = w.rng.int(2 * BOMB_MAX + 1) - BOMB_MAX;
    const dz = w.rng.int(2 * BOMB_MAX + 1) - BOMB_MAX;
    const d2 = dx * dx + dz * dz;
    if (d2 < BOMB_MIN * BOMB_MIN || d2 > BOMB_MAX * BOMB_MAX) continue;
    const x = v.x + dx;
    const z = v.z + dz;
    if (x < 0 || z < 0 || x >= w.w || z >= w.d) continue;
    const y = g.terrain.top[x + z * w.w] + 2;
    if (y >= w.h) continue;
    w.set(x, y, z, Mat.LAVA);
    return;
  }
}

// FUMES on the first air cell beside the vent that sits on solid ground, walking from the vent toward the village
// (the notch of the crater). FUMES sinks, so it rolls down the gully and pools in hollows.
function fumes(g: Game): void {
  const w = g.world;
  const c = villageCentre(g);
  for (const v of g.level.vents) {
    const len = Math.hypot(c.x - v.x, c.z - v.z) || 1;
    const ux = (c.x - v.x) / len;
    const uz = (c.z - v.z) / len;
    for (let k = 1; k <= FUMES_REACH; k++) {
      const x = Math.round(v.x + ux * k);
      const z = Math.round(v.z + uz * k);
      if (!w.inBounds(x, v.y, z)) break;
      if (w.get(x, v.y, z) === Mat.AIR && w.get(x, v.y - 1, z) !== Mat.AIR) {
        w.set(x, v.y, z, Mat.FUMES);
        break;
      }
    }
  }
}

function villageCentre(g: Game): { x: number; z: number } {
  let x = 0;
  let z = 0;
  for (const b of g.level.buildings) {
    x += b.x + b.w / 2;
    z += b.z + b.d / 2;
  }
  return { x: x / g.level.buildings.length, z: z / g.level.buildings.length };
}

// The reservoir dam goes at its burst tick; the lake then drains down the valley.
function flood(g: Game): void {
  const r = g.level.reservoir;
  if (!r || r.burstTick < 0 || g.phaseTick !== r.burstTick) return;
  for (const c of r.dam) explode(g.world, c.x, c.y, c.z, QUAKE_RADIUS);
}

// Quake: explosions on the steepest rock slopes (sampled at seeded columns), one on the highest finished berm or
// dam, and every villager stumbles.
function quake(g: Game): void {
  const w = g.world;
  const t = g.terrain;
  const steep: { col: number; slope: number }[] = [];
  for (let k = 0; k < QUAKE_SAMPLES; k++) {
    const x = w.rng.int(w.w);
    const z = w.rng.int(w.d);
    const col = x + z * w.w;
    if (t.topMat[col] !== Mat.ROCK || t.top[col] === 0) continue;
    let slope = 0;
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= w.w || nz >= w.d) continue;
      slope = Math.max(slope, Math.abs(t.top[col] - t.top[nx + nz * w.w]));
    }
    steep.push({ col, slope });
  }
  steep.sort((a, b) => b.slope - a.slope || a.col - b.col);
  for (const s of steep.slice(0, QUAKE_POINTS)) blast(g, s.col);

  let berm = -1;
  for (const o of g.orders.orders)
    if (o.status === 'done' && (o.kind === 'berm' || o.kind === 'dam'))
      for (const tk of o.tasks) if (berm < 0 || t.top[tk.col] > t.top[berm]) berm = tk.col;
  if (berm >= 0) blast(g, berm);

  for (const v of g.villagers) if (v.alive && !v.evacuated) v.cooldown += QUAKE_STUMBLE;
}

function blast(g: Game, col: number): void {
  const w = g.world;
  const x = col % w.w;
  const z = (col - x) / w.w;
  explode(w, x, g.terrain.top[col] - 1, z, QUAKE_RADIUS);
}
