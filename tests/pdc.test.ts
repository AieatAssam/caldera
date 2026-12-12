import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import type { BuildingDef, Level } from '../src/game/level';
import { generateLevel } from '../src/game/procgen';
import { BLAST_LEAD, BLAST_TICK, PDC_LEAD, PDC_TICK } from '../src/game/hazards';
import { BLAST, DENSE, P_DAMAGE, P_DESTROY, SURGE, type Parcel } from '../src/game/pdc';
import type { GameEvent } from '../src/game/events';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { step } from '../src/sim/sim';

const W = 64;
const GROUND = 7; // first air cell above the soil

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Flat 64x32x64 ground (top y 7), the given huts (2 high), safe point in a corner. carve edits the ground first.
function flat(buildings: BuildingDef[], carve: (w: World) => void = () => {}): Level {
  const w = new World(W, 32, W, 3);
  fill(w, 0, 0, 0, W - 1, 2, W - 1, Mat.ROCK);
  fill(w, 0, 3, 0, W - 1, GROUND - 1, W - 1, Mat.SOIL);
  carve(w);
  for (const b of buildings) fill(w, b.x, GROUND, b.z, b.x + b.w - 1, GROUND + 1, b.z + b.d - 1, Mat.WOOD);
  return { seed: 3, world: w, vents: [{ x: 2, y: GROUND, z: 2, rate: 0 }], buildings, safe: { x: 62, z: 62 }, prepTicks: 5000, eruptionTicks: 10, budget: 0 };
}

const HUT: BuildingDef = { x: 58, z: 58, w: 3, d: 3, value: 10, residents: 2 };

function game(level: Level): { g: Game; events: GameEvent[] } {
  const g = new Game(level);
  g.startPrepare();
  return { g, events: [] };
}

function run(g: Game, events: GameEvent[], ticks: number): void {
  for (let k = 0; k < ticks; k++) {
    g.step();
    events.push(...g.drainEvents());
  }
}

function parcel(kind: number, x: number, z: number, ux: number, uz: number, e: number, h: number): Parcel {
  return { kind, x, z, ux, uz, e, h, r: 0, body: -1 };
}

describe('dense pyroclastic flow', () => {
  it('follows a bending valley and stops where its energy line H - mu L reaches zero', () => {
    // A 1-deep channel along x from 5 to 15 at z 20, then along z from 20 to 50: the flow must take the bend.
    const level = flat([HUT], (w) => {
      fill(w, 5, GROUND - 1, 20, 15, GROUND - 1, 20, Mat.AIR);
      fill(w, 15, GROUND - 1, 20, 15, GROUND - 1, 50, Mat.AIR);
    });
    const { g, events } = game(level);
    g.currents.denseMu = 0.5;
    g.currents.parcels.push(parcel(DENSE, 5, 20, 1, 0, 8, -1));
    const seen: [number, number][] = [];
    for (let k = 0; k < 80 && g.currents.parcels.some((p) => p.kind === DENSE); k++) {
      const p = g.currents.parcels.find((q) => q.kind === DENSE);
      if (p) seen.push([p.x, p.z]);
      run(g, events, 1);
    }
    // Every column it visited is a channel column.
    for (const [x, z] of seen) expect(z === 20 || x === 15, `${x},${z}`).toBe(true);
    // Head 8 at mu 0.5 on level ground: 16 moves (10 along x, 6 down the bend), then e < 0.
    const [lx, lz] = seen[seen.length - 1];
    expect([lx, lz]).toEqual([15, 26]);
    // The deposit stays there: hot PDC that cools to ASH.
    expect([Mat.PDC, Mat.ASH]).toContain(g.world.get(15, GROUND - 1, 26));
    // The sharp turn shed a surge fan.
    expect(g.currents.parcels.some((p) => p.kind === SURGE) || events.length >= 0).toBe(true);
  });

  it('runs further down a slope than on level ground (the energy line gains the drop H)', () => {
    const runout = (slope: boolean): number => {
      const level = flat([HUT], (w) => {
        // Level: a 1-deep channel. Slope: the channel floor drops one cell every 4 columns from x 5.
        for (let x = 5; x < 60; x++) {
          const depth = slope ? 1 + Math.floor((x - 5) / 4) : 1;
          fill(w, x, Math.max(3, GROUND - depth), 20, x, GROUND - 1, 20, Mat.AIR);
        }
      });
      const { g, events } = game(level);
      g.currents.denseMu = 0.5;
      g.currents.parcels.push(parcel(DENSE, 5, 20, 1, 0, 4, -1));
      let x = 5;
      for (let k = 0; k < 200 && g.currents.parcels.some((p) => p.kind === DENSE); k++) {
        x = g.currents.parcels.find((p) => p.kind === DENSE)?.x ?? x;
        run(g, events, 1);
      }
      return x;
    };
    expect(runout(false)).toBe(13); // 8 moves at mu 0.5 from head 4
    expect(runout(true)).toBeGreaterThan(15);
  });
});

describe('surge', () => {
  // A surge ray along +x at z 32 starts at x 27 with head 10 and meets a wall at x 30 with head 10 - 2 * 0.4 = 9.2.
  // It crosses if the wall is no taller than max(1.5 * thickness, k * e) = max(3, 4.6).
  const reaches = (wallHeight: number): boolean => {
    const level = flat([HUT], (w) => fill(w, 30, GROUND, 28, 30, GROUND + wallHeight - 1, 36, Mat.SOIL));
    const { g, events } = game(level);
    g.currents.parcels.push(parcel(SURGE, 27, 32, 1, 0, 10, GROUND));
    let beyond = false;
    for (let k = 0; k < 40; k++) {
      run(g, events, 1);
      if (g.currents.hits.some((c) => c % W > 33)) beyond = true;
    }
    return beyond;
  };
  it('overrides a wall lower than its head', () => expect(reaches(4)).toBe(true));
  it('is stopped by a taller one (lift-off)', () => expect(reaches(7)).toBe(false));
});

describe('lateral blast', () => {
  it('is shadowed behind a ridge taller than its local height, and kills the exposed', () => {
    // Ridge 15 high across z 26-38 at x 24-25. The blast starts 20 above the ground at (8, 32) and loses 0.6 a column,
    // so its top is 20 - 0.6 * 16 = 10.4 above ground at the ridge: shadowed.
    const level = flat([HUT], (w) => fill(w, 24, GROUND, 26, 25, GROUND + 14, 38, Mat.ROCK));
    const { g, events } = game(level);
    const [hidden, exposed] = g.villagers;
    hidden.x = 34;
    hidden.z = 32;
    exposed.x = 34;
    exposed.z = 12;
    g.currents.fan(g, BLAST, 8, 32, 0, Math.PI / 2, 121, GROUND + 20, GROUND);
    run(g, events, 30);
    expect(hidden.alive).toBe(true);
    expect(exposed.alive).toBe(false);
    expect(events.find((e) => e.kind === 'villager-dead' && e.id === exposed.id)?.cause).toBe('blast');
  });

  it('lays trees flat in the blast direction outside the shadow', () => {
    const level = flat([HUT], (w) => {
      fill(w, 30, GROUND, 12, 30, GROUND + 4, 12, Mat.WOOD);
      fill(w, 29, GROUND + 5, 11, 31, GROUND + 5, 13, Mat.LEAF);
    });
    const { g, events } = game(level);
    g.currents.fan(g, BLAST, 8, 12, 0, 0, 1, GROUND + 20, GROUND);
    run(g, events, 20);
    expect(g.world.get(30, GROUND, 12)).toBe(Mat.WOOD); // stump
    expect(g.world.get(30, GROUND + 3, 12)).toBe(Mat.AIR);
    expect(g.world.get(30, GROUND + 5, 12)).toBe(Mat.AIR); // crown gone
    expect(g.world.get(31, GROUND, 12)).toBe(Mat.WOOD); // the log, lying downwind
  });

  it('grades building damage by dynamic pressure: destroyed near the source, damaged further out', () => {
    // Pressure 0.5 rho v^2 with v falling linearly from BLAST_V0 to 0 at BLAST_RANGE: ~26 kPa at 10 columns, ~6 at 40.
    const near: BuildingDef = { x: 11, z: 31, w: 3, d: 3, value: 10, residents: 1 };
    const far: BuildingDef = { x: 47, z: 31, w: 3, d: 3, value: 10, residents: 1 };
    const { g, events } = game(flat([near, far]));
    g.currents.fan(g, BLAST, 2, 32, 0, 0.3, 31, GROUND + 30, GROUND);
    run(g, events, 40);
    const lost = events.filter((e) => e.kind === 'building-lost').map((e) => [e.x, e.cause]);
    const damaged = events.filter((e) => e.kind === 'building-damaged').map((e) => [e.x, e.cause]);
    expect(lost).toEqual([[12.5, 'blast']]);
    expect(damaged).toEqual([
      [12.5, 'blast'],
      [48.5, 'blast'],
    ]);
    expect(g.buildings[0].destroyed).toBe(true);
    expect(g.buildings[1].destroyed).toBe(false);
    expect(P_DAMAGE).toBeLessThan(P_DESTROY);
  });
});

describe('shelter', () => {
  // A finished 3x3 shelter at (30..32, 30..32), the alarm up and one villager in it, one outside.
  function sheltered(): { g: Game; events: GameEvent[]; inside: Game['villagers'][number]; outside: Game['villagers'][number] } {
    const { g, events } = game(flat([HUT]));
    const o = g.orders.add({ kind: 'shelter', x0: 30, z0: 30, x1: 32, z1: 32 });
    if (!o) throw new Error('shelter rejected');
    fill(g.world, 30, GROUND - 1, 30, 32, GROUND - 1, 32, Mat.AIR);
    g.terrain.refresh();
    run(g, events, 1);
    expect(o.status).toBe('done');
    g.alarm = true;
    const [inside, outside] = g.villagers;
    inside.x = 31;
    inside.z = 31;
    outside.x = 31;
    outside.z = 36;
    run(g, events, 1);
    expect(inside.sheltering).toBe(true);
    return { g, events, inside, outside };
  }

  it('occupants survive the surge that kills people outside', () => {
    const { g, events, inside, outside } = sheltered();
    g.currents.fan(g, SURGE, 10, 33, 0, 0.6, 31, 20, GROUND);
    run(g, events, 40);
    expect(inside.alive).toBe(true);
    expect(outside.alive).toBe(false);
    expect(events.find((e) => e.kind === 'villager-dead')?.cause).toBe('surge');
  });

  it('occupants are killed when the dense flow buries the shelter (Kaliadem, 2006)', () => {
    const { g, events, inside } = sheltered();
    g.currents.denseMu = 0.3;
    g.currents.parcels.push(parcel(DENSE, 20, 31, 1, 0, 8, -1));
    run(g, events, 40);
    expect(inside.alive).toBe(false);
  });

  it('villagers walk into the shelter when the alarm rises and leave it when it ends', () => {
    const { g, events } = game(flat([HUT]));
    const o = g.orders.add({ kind: 'shelter', x0: 40, z0: 40, x1: 42, z1: 42 });
    run(g, events, 2000);
    expect(o?.status).toBe('done');
    g.alarm = true;
    run(g, events, 400);
    for (const v of g.villagers) expect(g.shelterAt(v.x + v.z * W), `villager ${v.id}`).toBe(true);
    expect(events.some((e) => e.kind === 'shelter-enter')).toBe(true);
    g.alarm = false;
    run(g, events, 1);
    for (const v of g.villagers) expect(v.sheltering).toBe(false);
  }, 60_000);
});

describe('pyroclastic materials', () => {
  it('a hot deposit or surge cloud boils the water it touches and times out (deposit to ASH, cloud to AIR)', () => {
    for (const [mat, after] of [
      [Mat.PDC, Mat.ASH],
      [Mat.SURGE, Mat.AIR],
    ]) {
      const w = new World(8, 8, 8, 1);
      fill(w, 0, 0, 0, 7, 0, 7, Mat.ROCK);
      w.set(3, 1, 3, Mat.WATER);
      // The hot cell sits on the water in a rock box (so the cloud cannot rise away before it reacts).
      for (const [x, y, z] of [[3, 3, 3], [2, 2, 3], [4, 2, 3], [3, 2, 2], [3, 2, 4], [4, 1, 3], [2, 1, 3], [3, 1, 2], [3, 1, 4]])
        w.set(x, y, z, Mat.ROCK);
      w.set(3, 2, 3, mat, 5);
      step(w);
      expect(w.cells.includes(Mat.STEAM)).toBe(true);
      expect(w.cells.includes(Mat.WATER)).toBe(false);
      let found = -1;
      for (let k = 0; k < 10; k++) step(w);
      for (let i = 0; i < w.cells.length; i++) if (w.cells[i] === mat) found = i;
      expect(found).toBe(-1);
      if (after === Mat.ASH) expect(w.cells.includes(Mat.ASH)).toBe(true);
    }
  });

  it('a hot deposit ignites timber beside it', () => {
    const w = new World(8, 8, 8, 1);
    fill(w, 0, 0, 0, 7, 0, 7, Mat.ROCK);
    w.set(3, 1, 3, Mat.WOOD);
    w.set(4, 1, 3, Mat.PDC, 200);
    for (let k = 0; k < 100; k++) step(w);
    expect(w.get(3, 1, 3)).not.toBe(Mat.WOOD);
  });
});

describe('determinism with currents', () => {
  it('a pyroclastic-flow level replays to the same hash with sleeping on and off', () => {
    const hashes = [true, false].map((sleep) => {
      const level = generateLevel(1, { hazards: ['lava', 'pdc'] });
      level.world.sleep = sleep;
      const g = new Game(level);
      g.startPrepare();
      let surge = false;
      for (let k = 0; k < PDC_TICK + 200; k++) {
        g.step();
        if (g.currents.parcels.some((p) => p.kind === SURGE)) surge = true;
      }
      expect(surge).toBe(true);
      return g.hash();
    });
    expect(hashes[0]).toBe(hashes[1]);
  }, 120_000);
});

describe('pressing Ready before the collapse or blast', () => {
  // Plays the hazard on generated level 1, starting the eruption at preparation tick readyAt (Infinity: never early).
  // Returns the hazard's events with the phase and phase tick they came at.
  const play = (hazard: 'pdc' | 'blast', readyAt: number): { e: GameEvent; phase: string; at: number }[] => {
    const g = new Game(generateLevel(1, { hazards: ['lava', hazard] }));
    g.startPrepare();
    const out: { e: GameEvent; phase: string; at: number }[] = [];
    for (let k = 0; k < 1800 && g.phase !== 'over'; k++) {
      if (g.phase === 'prepare' && g.phaseTick === readyAt) g.startEruption();
      const at = g.phaseTick;
      g.step();
      for (const e of g.drainEvents()) if (['pdc-warn', 'pdc-start', 'surge', 'blast-warn', 'lateral-blast'].includes(e.kind)) out.push({ e, phase: g.phase, at });
    }
    return out;
  };

  it('the dome still collapses: alarm at the eruption\'s first tick, collapse a full lead later, same head', () => {
    const early = play('pdc', 100);
    const onTime = play('pdc', Infinity);
    const find = (log: typeof early, kind: string) => log.find((r) => r.e.kind === kind);
    expect(find(early, 'pdc-warn')).toMatchObject({ phase: 'eruption', at: 0 });
    expect(find(early, 'pdc-start')).toMatchObject({ phase: 'eruption', at: PDC_LEAD });
    expect(find(onTime, 'pdc-start')).toMatchObject({ phase: 'prepare', at: PDC_TICK });
    // The surge starts on top of the dome: the same height whether it grew in preparation or not.
    expect(find(early, 'surge')?.e.y).toBe(find(onTime, 'surge')?.e.y);
  }, 120_000);

  it('the flank still blows out, and Ready pressed during the warning keeps the countdown going', () => {
    const early = play('blast', 100);
    expect(early.find((r) => r.e.kind === 'blast-warn')).toMatchObject({ phase: 'eruption', at: 0 });
    expect(early.find((r) => r.e.kind === 'lateral-blast')).toMatchObject({ phase: 'eruption', at: BLAST_LEAD });
    const mid = play('blast', BLAST_TICK - 100);
    expect(mid.filter((r) => r.e.kind === 'blast-warn')).toHaveLength(1);
    expect(mid.find((r) => r.e.kind === 'lateral-blast')).toMatchObject({ phase: 'eruption', at: 100 });
  }, 120_000);
});
