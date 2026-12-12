import { Mat } from '../sim/materials';
import type { Game } from './game';
import type { Level } from './level';
import { BLAST, BLAST_TOP, solidTop, SURGE } from './pdc';

// Hazard and modifier runtime, called from Game.step before the sim tick. Every draw uses world.rng.
export const ASHFALL_RATE = 3; // ASH cells per tick
export const ASH_RADIUS = 36; // around the main vent (was 22)
export const BOMB_INTERVAL = 40; // eruption ticks between lava bombs
export const BOMB_MIN = 12; // bomb columns 12-32 from the vent (was 8-20)
export const BOMB_MAX = 32;
export const EMBER_KEEP = 4; // no bomb lands within this many columns of the village's building box
export const FUMES_INTERVAL = 3; // eruption ticks between FUMES cells per vent
export const SEEP_RATE = 2; // FUMES cells per tick from the fumarole
export const GAS_SEEP_LEAD = 400; // the fumarole opens this many ticks before the eruption (in prepare)
export const QUAKE_POINTS = 6; // explosions on the steepest rock slopes
export const QUAKE_RADIUS = 2;
export const QUAKE_CRACK = 6; // the earthwork crack runs this many columns either way from its centre
export const QUAKE_STUMBLE = 30; // villager cooldown added by a quake
export const FLOOD_RATE = 2; // water cells per tick from the reservoir's river once the dam has burst
const SPRING_OUT = 4; // ... welling up this many columns outside the houses (see springOf)
export const LAHAR_TICK = 30; // eruption tick at which the gully ice slumps into mud
export const LAHAR_WIDTH = 3; // ... every ICE cell this far either side of the vent-village line
export const RAIN_EVERY = 4; // ticks between rain drops
export const RAIN_RADIUS = 24; // around the village centre
const QUAKE_SAMPLES = 240; // (was 120: the island has four times the columns)
const FUMES_REACH = 10;
// Pyroclastic flow (hazard 'pdc'): a lava dome grows in the crater from PDC_TICK - PDC_LEAD of preparation (one cell
// every DOME_EVERY ticks: the visible warning, with the alarm) and collapses at PDC_TICK into PDC_PARCELS dense
// parcels toward the village plus SURGE_RAYS surge rays over +-SURGE_SPREAD. Preparation, not eruption: the crew is
// out on the earthworks, so the counter is a shelter they can reach in the lead time and leave afterwards, not an
// evacuation that ends the work (Unzen 1991, Merapi 2010: short warnings, surges overspill the valleys).
export const PDC_TICK = 1100;
export const PDC_LEAD = 300;
const DOME_EVERY = 30;
const DOME_CELLS = PDC_LEAD / DOME_EVERY; // the grown dome's height: the collapse's starting head
export const PDC_PARCELS = 40;
export const SURGE_RAYS = 41;
export const SURGE_SPREAD = 0.7; // radians either side of the vent-village line
export const SURGE_E0 = 8; // head (cells) the column-collapse surge starts with
// Lateral blast (hazard 'blast'): the flank toward the village bulges from BLAST_TICK - BLAST_LEAD (a soil layer on a
// BULGE_HALF patch BULGE_OUT columns out every DOME_EVERY ticks), then blows out at BLAST_TICK: BLAST_RAYS rays over a
// half circle centred on the village, and BALLISTICS blocks thrown into the same sector.
export const BLAST_TICK = 1100;
export const BLAST_LEAD = 300;
export const BLAST_RAYS = 121;
const BULGE_OUT = 8;
const BULGE_HALF = 2;
export const BALLISTICS = 16;
const BALLISTIC_MAX = 48;
// The alarm ends once nothing is in flight and at least ALL_CLEAR ticks have passed since the collapse or blast.
const ALL_CLEAR = 90;

// Runs the hazards and modifiers active for the current phase. Rain works in prepare and eruption, the fumarole from
// GAS_SEEP_LEAD ticks before the eruption; everything else only in eruption.
export function runHazards(g: Game): void {
  const hazards = g.level.hazards ?? ['lava'];
  const modifiers = g.level.modifiers ?? [];
  if (modifiers.includes('rain') && (g.phase === 'prepare' || g.phase === 'eruption')) rain(g);
  // The fumarole in the village opens GAS_SEEP_LEAD ticks before the eruption.
  const f = g.level.fumarole;
  if (f && g.phase === 'prepare' && g.phaseTick === g.level.prepTicks - GAS_SEEP_LEAD) g.emit('gas-seep', f.x, f.z);
  if (f && (g.phase === 'eruption' || (g.phase === 'prepare' && g.phaseTick >= g.level.prepTicks - GAS_SEEP_LEAD)))
    seep(g, f.x, f.z);
  if (g.phase === 'prepare' || g.phase === 'eruption') {
    if (hazards.includes('pdc')) domeCollapse(g);
    if (hazards.includes('blast')) lateralBlast(g);
  }
  if (g.currents.active) g.currents.step(g);
  if (g.phase !== 'eruption') return;
  if (hazards.includes('gas') && g.phaseTick % FUMES_INTERVAL === 0) fumes(g);
  if (hazards.includes('ashfall')) ashfall(g);
  if (hazards.includes('wildfire') && g.phaseTick % BOMB_INTERVAL === 0) bomb(g);
  if (hazards.includes('flood')) flood(g);
  if (hazards.includes('lahar') && g.phaseTick === LAHAR_TICK) lahar(g);
  if (modifiers.includes('quake') && g.level.quakeTick === g.phaseTick) quake(g);
}

// Rain: one drop every RAIN_EVERY ticks on the ground within RAIN_RADIUS of the village centre (the same density per
// column as the old 2 drops per tick over the whole map). Rain over the whole island kept every sim block awake
// through prepare (a drop wakes its 3x3x3 blocks) and made rain levels ~15x dearer to simulate; a drop spawned at the
// sky also woke every block it fell through. Falling rain is the renderer's to draw.
function rain(g: Game): void {
  if (g.phaseTick % RAIN_EVERY !== 0) return;
  const w = g.world;
  const c = villageCentre(g);
  const dx = w.rng.int(2 * RAIN_RADIUS + 1) - RAIN_RADIUS;
  const dz = w.rng.int(2 * RAIN_RADIUS + 1) - RAIN_RADIUS;
  const x = Math.round(c.x) + dx;
  const z = Math.round(c.z) + dz;
  if (dx * dx + dz * dz > RAIN_RADIUS * RAIN_RADIUS || x < 0 || z < 0 || x >= w.w || z >= w.d) return;
  const col = x + z * w.w;
  const y = g.terrain.top[col];
  if (g.terrain.topMat[col] !== Mat.WATER && y < w.h && w.get(x, y, z) === Mat.AIR) w.set(x, y, z, Mat.WATER);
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

// One lava bomb, 2 above the terrain, on a LEAF-topped column (grass or a crown) BOMB_MIN-BOMB_MAX from the vent and
// outside the village (see nearVillage). Rejection sampling (20 tries), so a bomb can be skipped.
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
    if (x < 0 || z < 0 || x >= w.w || z >= w.d || nearVillage(g, x, z)) continue;
    if (g.terrain.topMat[x + z * w.w] !== Mat.LEAF) continue; // embers that land on bare ground do nothing
    const y = g.terrain.top[x + z * w.w] + 2;
    if (y >= w.h) continue;
    w.set(x, y, z, Mat.LAVA);
    g.emit('bomb', x, z, { y });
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

// Within EMBER_KEEP columns of the box around every building: embers never land in the village itself, so a firebreak
// around it is a complete defence.
function nearVillage(g: Game, x: number, z: number): boolean {
  const b = g.level.buildings;
  return (
    x >= Math.min(...b.map((q) => q.x)) - EMBER_KEEP &&
    x < Math.max(...b.map((q) => q.x + q.w)) + EMBER_KEEP &&
    z >= Math.min(...b.map((q) => q.z)) - EMBER_KEEP &&
    z < Math.max(...b.map((q) => q.z + q.d)) + EMBER_KEEP
  );
}

// SEEP_RATE FUMES cells per tick on the fumarole column. FUMES is heavy: it spreads over the flat village ground, so
// villagers still there when it opens breathe it until they are evacuated.
function seep(g: Game, x: number, z: number): void {
  const w = g.world;
  for (let k = 0; k < SEEP_RATE; k++)
    for (let y = g.terrain.top[x + z * w.w]; y < w.h; y++) {
      if (w.get(x, y, z) === Mat.FUMES) continue;
      if (w.get(x, y, z) === Mat.AIR) w.set(x, y, z, Mat.FUMES);
      break;
    }
}

// Lahar: the eruption's heat and shaking turn the ice along the gully (within LAHAR_WIDTH of the line from the main
// vent to the village) into mud in one go. Melting ice by lava contact alone made meltwater that quenched the lava
// instead of flooding anything.
function lahar(g: Game): void {
  const w = g.world;
  const v = g.level.vents[0];
  const c = villageCentre(g);
  const len = Math.hypot(c.x - v.x, c.z - v.z) || 1;
  const ux = (c.x - v.x) / len;
  const uz = (c.z - v.z) / len;
  g.emit('lahar', v.x, v.z, { y: v.y });
  for (let z = 0; z < w.d; z++)
    for (let x = 0; x < w.w; x++) {
      const along = (x - v.x) * ux + (z - v.z) * uz;
      if (along < 0 || along > len || Math.abs((x - v.x) * uz - (z - v.z) * ux) > LAHAR_WIDTH) continue;
      for (let y = 0; y < w.h; y++) if (w.get(x, y, z) === Mat.ICE) w.set(x, y, z, Mat.MUD);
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

// The reservoir dam goes at its burst tick and the lake drains down the channel toward the village; then the river
// that fed it breaks out of the channel bank right by the village: FLOOD_RATE water cells per tick well up SPRING_OUT
// columns outside the middle of the houses' side that faces the basin, for the rest of the eruption. (Welling up in
// the basin, the water spread thin over the plain and soaked away before any house had stood in it for
// INUNDATION_TICKS, so a lava wall alone always held.)
function flood(g: Game): void {
  const r = g.level.reservoir;
  if (!r || r.burstTick < 0 || g.phaseTick < r.burstTick) return;
  const w = g.world;
  if (g.phaseTick === r.burstTick) {
    g.emit('dam-burst', r.dam[0]?.x ?? 0, r.dam[0]?.z ?? 0, { y: r.dam[0]?.y, n: r.dam.length });
    for (const c of r.dam) g.explodeAt(c.x, c.y, c.z, QUAKE_RADIUS, 'dam');
  }
  const { x, z } = springOf(g.level);
  for (let k = 0; k < FLOOD_RATE; k++)
    for (let y = g.terrain.top[x + z * w.w]; y < w.h; y++) {
      if (w.get(x, y, z) === Mat.WATER) continue;
      if (w.get(x, y, z) === Mat.AIR) w.set(x, y, z, Mat.WATER);
      break;
    }
}

// Where the flood's spring wells up (see flood): SPRING_OUT columns outside the middle of the side of the houses' box
// that faces the reservoir basin.
function springOf(level: Level): { x: number; z: number } {
  const r = level.reservoir;
  if (!r) throw new Error('springOf: level has no reservoir');
  const b = level.buildings;
  const x0 = Math.min(...b.map((q) => q.x));
  const x1 = Math.max(...b.map((q) => q.x + q.w)) - 1;
  const z0 = Math.min(...b.map((q) => q.z));
  const z1 = Math.max(...b.map((q) => q.z + q.d)) - 1;
  const vx = (r.basin.x0 + r.basin.x1) / 2 - (x0 + x1) / 2;
  const vz = (r.basin.z0 + r.basin.z1) / 2 - (z0 + z1) / 2;
  const cx = Math.round((x0 + x1) / 2);
  const cz = Math.round((z0 + z1) / 2);
  if (Math.abs(vx) >= Math.abs(vz))
    return { x: Math.max(0, Math.min(level.world.w - 1, vx > 0 ? x1 + SPRING_OUT : x0 - SPRING_OUT)), z: cz };
  return { x: cx, z: Math.max(0, Math.min(level.world.d - 1, vz > 0 ? z1 + SPRING_OUT : z0 - SPRING_OUT)) };
}

// Quake: explosions on the steepest rock slopes (sampled at seeded columns), a crack through the finished berm or dam
// nearest the main vent, and every villager stumbles.
function quake(g: Game): void {
  const w = g.world;
  const t = g.terrain;
  g.emit('quake', g.level.vents[0].x, g.level.vents[0].z);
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

  // The quake cracks the earthwork where it faces the volcano: the finished berm or dam column nearest the main vent
  // (it used to be the highest column, which on a level wall was simply the first one built, often a far corner).
  const v = g.level.vents[0];
  const dist = (col: number): number => Math.hypot((col % w.w) - v.x, Math.floor(col / w.w) - v.z);
  let berm = -1;
  let order = -1;
  for (const o of g.orders.orders)
    if (o.status === 'done' && (o.kind === 'berm' || o.kind === 'dam'))
      for (const tk of o.tasks)
        if (berm < 0 || dist(tk.col) < dist(berm)) {
          berm = tk.col;
          order = o.id;
        }
  // The crack runs QUAKE_CRACK columns either way along that earthwork (that order's columns only, so a second line
  // behind it stands).
  if (berm >= 0)
    for (const tk of g.orders.orders[order].tasks) {
      const dx = (tk.col % w.w) - (berm % w.w);
      const dz = Math.floor(tk.col / w.w) - Math.floor(berm / w.w);
      if (Math.max(Math.abs(dx), Math.abs(dz)) <= QUAKE_CRACK) blast(g, tk.col);
    }

  for (const v of g.villagers) if (v.alive && !v.evacuated) v.cooldown += QUAKE_STUMBLE;
}

function blast(g: Game, col: number): void {
  const w = g.world;
  const x = col % w.w;
  const z = (col - x) / w.w;
  g.explodeAt(x, g.terrain.top[col] - 1, z, QUAKE_RADIUS, 'quake');
}

// Unit vector from the main vent to the village centre.
function towardVillage(g: Game): { ux: number; uz: number } {
  const v = g.level.vents[0];
  const c = villageCentre(g);
  const len = Math.hypot(c.x - v.x, c.z - v.z) || 1;
  return { ux: (c.x - v.x) / len, uz: (c.z - v.z) / len };
}

function endAlarm(g: Game, t: number, at: number): void {
  if (g.alarm && t >= at + ALL_CLEAR && !g.currents.active) g.alarm = false;
}

// The pyroclastic clock: preparation ticks, carried on through the eruption. Pressing Ready before a collapse or blast
// does not skip it: if the eruption starts before warnAt the clock jumps there, so the alarm rises at the eruption's
// first tick and the hazard strikes its full lead later, at full strength.
export function pyroClock(g: Game, warnAt: number): number {
  return g.phase === 'prepare' ? g.phaseTick : Math.max(g.prepUsed, warnAt) + g.phaseTick;
}

// See PDC_TICK. The dome is OBSIDIAN stacked on the vent; its height becomes the collapse's starting head.
// In the eruption the vent is full of lava (Game.emitVents turns any plug into lava), so a late dome is not drawn and
// collapses with the full DOME_CELLS head.
function domeCollapse(g: Game): void {
  const w = g.world;
  const v = g.level.vents[0];
  const t = pyroClock(g, PDC_TICK - PDC_LEAD);
  const late = g.phase === 'eruption';
  if (t === PDC_TICK - PDC_LEAD) {
    g.alarm = true;
    g.emit('pdc-warn', v.x, v.z, { y: v.y });
  }
  if (!late && t >= PDC_TICK - PDC_LEAD && t < PDC_TICK && (PDC_TICK - t) % DOME_EVERY === 0) {
    let y = v.y;
    while (y < w.h - 1 && w.get(v.x, y, v.z) === Mat.OBSIDIAN) y++;
    if (w.get(v.x, y, v.z) === Mat.AIR) w.set(v.x, y, v.z, Mat.OBSIDIAN);
  }
  if (t === PDC_TICK) {
    let y = v.y;
    if (late) y += DOME_CELLS;
    else while (y < w.h && w.get(v.x, y, v.z) === Mat.OBSIDIAN) w.set(v.x, y++, v.z, Mat.AIR);
    g.terrain.rescan(v.x, v.z);
    const { ux, uz } = towardVillage(g);
    const head = y - v.y; // the dome's height
    g.currents.collapse(v.x, v.z, ux, uz, PDC_PARCELS, head);
    g.currents.fan(g, SURGE, v.x, v.z, Math.atan2(uz, ux), SURGE_SPREAD, SURGE_RAYS, SURGE_E0, y);
    g.emit('pdc-start', v.x, v.z, { y: v.y, n: PDC_PARCELS });
    g.emit('surge', v.x, v.z, { y, n: SURGE_RAYS });
  }
  if (t > PDC_TICK) endAlarm(g, t, PDC_TICK);
}

// See BLAST_TICK. The blast starts BLAST_TOP above the highest ground near the vent (the summit it decapitates).
function lateralBlast(g: Game): void {
  const w = g.world;
  const v = g.level.vents[0];
  const t = pyroClock(g, BLAST_TICK - BLAST_LEAD);
  const { ux, uz } = towardVillage(g);
  const bx = Math.round(v.x + ux * BULGE_OUT);
  const bz = Math.round(v.z + uz * BULGE_OUT);
  if (t === BLAST_TICK - BLAST_LEAD) {
    g.alarm = true;
    g.emit('blast-warn', bx, bz);
  }
  if (t >= BLAST_TICK - BLAST_LEAD && t < BLAST_TICK && (BLAST_TICK - t) % DOME_EVERY === 0) {
    for (let z = bz - BULGE_HALF; z <= bz + BULGE_HALF; z++)
      for (let x = bx - BULGE_HALF; x <= bx + BULGE_HALF; x++) {
        if (x < 0 || z < 0 || x >= w.w || z >= w.d) continue;
        const y = g.terrain.top[x + z * w.w];
        if (y < w.h && w.get(x, y, z) === Mat.AIR) w.set(x, y, z, Mat.SOIL);
      }
    g.terrain.rescan(bx, bz, BULGE_HALF);
  }
  if (t === BLAST_TICK) {
    let src = 0;
    for (let dz = -6; dz <= 6; dz++)
      for (let dx = -6; dx <= 6; dx++)
        if (w.inBounds(v.x + dx, 0, v.z + dz)) src = Math.max(src, solidTop(g, v.x + dx, v.z + dz));
    g.explodeAt(bx, g.terrain.top[bx + bz * w.w] - 1, bz, 3, 'blast');
    const a = Math.atan2(uz, ux);
    g.currents.fan(g, BLAST, v.x, v.z, a, Math.PI / 2, BLAST_RAYS, src + BLAST_TOP);
    g.emit('lateral-blast', bx, bz, { n: BLAST_RAYS });
    for (let k = 0; k < BALLISTICS; k++) {
      const ang = a + ((w.rng.float() * 2 - 1) * Math.PI) / 3;
      const r = BOMB_MIN + w.rng.int(BALLISTIC_MAX - BOMB_MIN + 1);
      const x = Math.round(v.x + Math.cos(ang) * r);
      const z = Math.round(v.z + Math.sin(ang) * r);
      if (x < 0 || z < 0 || x >= w.w || z >= w.d) continue;
      const y = g.terrain.top[x + z * w.w];
      if (y < w.h && w.get(x, y, z) === Mat.AIR) w.set(x, y, z, Mat.GRAVEL);
      g.impact(x, z);
      g.emit('bomb', x, z, { y, cause: 'ballistic' });
    }
  }
  if (t > BLAST_TICK) endAlarm(g, t, BLAST_TICK);
}
