import { describe, expect, it } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level } from '../src/game/level';
import { DANGER_EVERY, Game, LAVA_REACH, MUSTER_THREAT, REACT_MIN } from '../src/game/game';
import { LAVA_CRUST } from '../src/sim/reactions';
import { MUSTER_AFTER, MUSTER_SPREAD } from '../src/game/orders';
import { estimateCost } from '../src/game/economy';

const W = 32;
const H = 16;
const D = 24;
const TOP = 4; // ground surface y
const HUT: BuildingDef = { x: 2, z: 2, w: 3, d: 3, value: 10, residents: 2 };

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Flat soil island (surface y = 4), one hut in the corner, the vent far off at the east edge.
function flatLevel(carve: (w: World) => void = () => {}): Level {
  const world = new World(W, H, D, 11);
  fill(world, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(world, 0, 3, 0, W - 1, 3, D - 1, Mat.SOIL);
  fill(world, HUT.x, TOP, HUT.z, HUT.x + 2, TOP + 1, HUT.z + 2, Mat.WOOD);
  carve(world);
  return {
    seed: 11,
    world,
    vents: [{ x: W - 1, y: TOP, z: D - 1, rate: 0 }],
    buildings: [HUT],
    safe: { x: 1, z: D - 2 },
    prepTicks: 5000,
    eruptionTicks: 100,
    budget: 0,
  };
}

const lavaNear = (g: Game, x: number, z: number): boolean => {
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) if (g.terrain.topMat[x + dx + (z + dz) * W] === Mat.LAVA) return true;
  return false;
};

describe('self-preservation', () => {
  it('a villager in the path of lava on open ground walks away and lives; the lava reaches where it stood', () => {
    // A lava pool three deep at x 12..14 spreads over the flat ground; the villager stands two columns from it.
    const g = new Game(flatLevel((w) => fill(w, 12, TOP, 10, 14, TOP + 2, 12, Mat.LAVA)));
    const [v, other] = g.villagers;
    other.alive = false; // one actor, so the test reads one path
    v.x = 17;
    v.z = 11;
    g.brain = () => true; // no work or mustering: left alone it would stand there (and die, as with flee disabled)
    g.startPrepare();
    let reached = false;
    for (let i = 0; i < 400; i++) {
      g.step();
      reached ||= lavaNear(g, 17, 11);
    }
    expect(reached).toBe(true);
    expect(v.alive).toBe(true);
    expect(Math.abs(v.x - 17) + Math.abs(v.z - 11)).toBeGreaterThan(0);
    expect(lavaNear(g, v.x, v.z)).toBe(false);
  });

  it('waits its own reaction time before running, and the delays differ between villagers', () => {
    const g = new Game(flatLevel());
    const delays = g.villagers.map((v) => g.reactTicks(v));
    for (const d of delays) expect(d).toBeGreaterThanOrEqual(REACT_MIN);
    const many = new Game({ ...flatLevel(), buildings: [{ ...HUT, residents: 12 }] });
    expect(new Set(many.villagers.map((v) => many.reactTicks(v))).size).toBeGreaterThan(1);
  });

  it('a boxed-in villager never moves more than one column a tick and never leaves its pocket', () => {
    // Pocket of two columns at (20..21, 12), walled by rock two high; lava fills the east column.
    const g = new Game(
      flatLevel((w) => {
        fill(w, 19, TOP, 11, 22, TOP + 1, 13, Mat.ROCK);
        fill(w, 20, TOP, 12, 21, TOP + 1, 12, Mat.AIR);
        w.set(21, TOP, 12, Mat.LAVA);
      }),
    );
    g.terrain.refresh();
    const v = g.villagers[0];
    v.x = 20;
    v.z = 12;
    g.startPrepare();
    for (let i = 0; i < 40 && v.alive; i++) {
      const [x, z] = [v.x, v.z];
      g.step();
      expect(Math.abs(v.x - x) + Math.abs(v.z - z)).toBeLessThanOrEqual(1);
      expect(v.z).toBe(12);
      expect(v.x === 20 || v.x === 21).toBe(true);
    }
    expect(v.alive).toBe(false);
  });

  it('does not run from a ridge that the lava cannot climb', () => {
    // A lava strip on the low side of a 2-high wall; the villager stands on the far side, one column beyond the wall.
    const g = new Game(
      flatLevel((w) => {
        fill(w, 15, TOP, 0, 15, TOP + 1, D - 1, Mat.SOIL);
        fill(w, 13, TOP, 0, 14, TOP, D - 1, Mat.LAVA);
      }),
    );
    g.terrain.refresh();
    g.startPrepare();
    for (let i = 0; i < DANGER_EVERY; i++) g.step();
    const W_ = g.world.w;
    expect(g.danger[12 + 11 * W_]).toBeGreaterThanOrEqual(LAVA_REACH); // open side
    expect(g.danger[15 + 11 * W_]).toBe(0); // wall top
    expect(g.danger[16 + 11 * W_]).toBe(0); // behind the wall
  });

  it('a worker drops a job whose column turns dangerous; the task goes back to the book unclaimed', () => {
    const g = new Game(flatLevel());
    g.startPrepare();
    const o = g.orders.add({ kind: 'trench', x0: 16, z0: 8, x1: 16, z1: 12, depth: 1 });
    if (!o) throw new Error('trench rejected');
    let worker = g.villagers.find((v) => v.task >= 0);
    for (let i = 0; i < 60 && !worker; i++) {
      g.step();
      worker = g.villagers.find((v) => v.task >= 0);
    }
    if (!worker) throw new Error('nobody claimed the trench');
    const claimed = o.tasks.find((tk) => tk.claimedBy === worker.id);
    if (!claimed) throw new Error('claim not on the trench');
    // Lava two columns east of the claimed column.
    const cx = claimed.col % W;
    const cz = Math.floor(claimed.col / W);
    g.world.set(cx + 2, TOP, cz, Mat.LAVA);
    while (g.world.tick % DANGER_EVERY !== 0) g.step();
    g.step();
    expect(worker.task).toBe(-1);
    expect(claimed.claimedBy).toBe(-1);
    expect(o.status).toBe('open');
    expect(o.tasks.some((tk) => !tk.done && tk.claimedBy < 0)).toBe(true);
  });

  it('is deterministic: the same level gives the same hash with lava, flight and mustering', () => {
    const run = (): string => {
      const g = new Game(flatLevel((w) => fill(w, 12, TOP, 10, 14, TOP + 2, 12, Mat.LAVA)));
      g.villagers[0].x = 17;
      g.villagers[0].z = 11;
      g.startPrepare();
      g.orders.add({ kind: 'keep-clear', x0: 0, z0: 0, x1: 8, z1: 8 });
      for (let i = 0; i < 300; i++) g.step();
      return g.hash();
    };
    expect(run()).toBe(run());
  });
});

describe('idle villagers and keep-clear zones', () => {
  it('an idle villager walks to the muster point, on the village side away from the vent', () => {
    const g = new Game(flatLevel());
    const v = g.villagers[0];
    g.startPrepare();
    for (let i = 0; i < MUSTER_AFTER + 200; i++) g.step();
    const m = g.musterCol();
    expect(Math.max(Math.abs(v.x - (m % W)), Math.abs(v.z - Math.floor(m / W)))).toBeLessThanOrEqual(MUSTER_SPREAD);
    // The vent is at the far (+x, +z) corner; the muster point lies on the hut's other side.
    expect(m % W).toBeLessThanOrEqual(HUT.x + 1);
    expect(Math.floor(m / W)).toBeLessThanOrEqual(HUT.z + 1);
  });

  it('idle villagers inside a keep-clear zone leave it, the muster point moves outside it, and cancelling lifts it', () => {
    const g = new Game(flatLevel());
    g.startPrepare();
    for (let i = 0; i < MUSTER_AFTER + 200; i++) g.step();
    const before = g.musterCol();
    // A zone over the whole corner where they gathered.
    const zone = g.orders.add({ kind: 'keep-clear', x0: 0, z0: 0, x1: 10, z1: 10 });
    if (!zone) throw new Error('zone rejected');
    expect(zone.status).toBe('done');
    const m = g.musterCol();
    expect(g.keepClear(before)).toBe(true);
    expect(g.keepClear(m)).toBe(false);
    for (let i = 0; i < MUSTER_AFTER + 300; i++) g.step();
    for (const v of g.villagers) expect(g.keepClear(v.x + v.z * W), `villager ${v.id} at ${v.x},${v.z}`).toBe(false);
    g.orders.cancel(zone.id);
    expect(zone.status).toBe('cancelled');
    expect(g.keepClear(before)).toBe(false);
  });

  it('workers still go into a keep-clear zone to do a job there', () => {
    const g = new Game(flatLevel());
    g.startPrepare();
    g.orders.add({ kind: 'keep-clear', x0: 10, z0: 6, x1: 20, z1: 16 });
    const o = g.orders.add({ kind: 'trench', x0: 15, z0: 10, x1: 15, z1: 12, depth: 1 });
    if (!o) throw new Error('trench rejected');
    for (let i = 0; i < 1500 && o.status === 'open'; i++) g.step();
    expect(o.status).toBe('done');
  });

  it('is free, allowed in the eruption, and rejected off the map', () => {
    const g = new Game(flatLevel());
    expect(estimateCost(g, { kind: 'keep-clear', x0: 3, z0: 3, x1: 9, z1: 9 })).toBe(0);
    g.startPrepare();
    g.startEruption();
    expect(g.orders.add({ kind: 'keep-clear', x0: 3, z0: 3, x1: 9, z1: 9 })).not.toBeNull();
    expect(g.orders.add({ kind: 'keep-clear', x0: 3, z0: 3, x1: W, z1: 9 })).toBeNull();
    expect(g.spent).toBe(0);
  });
});

describe('wildfire and a threatened muster point', () => {
  // A dry-grass carpet (one LEAF on the ground) over x 0..19 with a hut in it; bare soil from x 20 east.
  const GRASS_HUT: BuildingDef = { x: 15, z: 10, w: 3, d: 3, value: 10, residents: 6 };
  const grassLevel = (): Level => {
    const level = flatLevel((w) => {
      fill(w, 0, TOP, 0, 19, TOP, D - 1, Mat.LEAF);
      fill(w, HUT.x, TOP, HUT.z, HUT.x + 2, TOP + 1, HUT.z + 2, Mat.LEAF); // no hut in the corner here
      fill(w, GRASS_HUT.x, TOP, GRASS_HUT.z, GRASS_HUT.x + 2, TOP + 1, GRASS_HUT.z + 2, Mat.WOOD);
    });
    return { ...level, hazards: ['lava', 'wildfire'], buildings: [GRASS_HUT] };
  };
  const leafNear = (g: Game, x: number, z: number): boolean => {
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const c = x + dx + (z + dz) * W;
        if (x + dx >= 0 && z + dz >= 0 && x + dx < W && z + dz < D && g.terrain.topMat[c] === Mat.LEAF) return true;
      }
    return false;
  };

  it('idle villagers in the grass leave it when the eruption starts, and the fire that burns their muster point kills no one', () => {
    const g = new Game(grassLevel());
    g.startPrepare();
    for (let i = 0; i < MUSTER_AFTER + 200; i++) g.step();
    const start = g.villagers.map((v) => v.x + v.z * W);
    for (const c of start) expect(leafNear(g, c % W, Math.floor(c / W))).toBe(true); // gathered in the grass
    g.startEruption();
    // Embers set the far edge of the grass alight, 13 columns from the hut (a grass fire outruns a walker).
    for (let z = 0; z < D; z++) g.world.set(1, TOP + 1, z, Mat.FIRE);
    for (let i = 0; i < 600; i++) g.step();
    for (const c of start) expect(g.terrain.topMat[c]).not.toBe(Mat.LEAF); // the fire came through where they stood
    for (const v of g.villagers) {
      expect(v.alive, `villager ${v.id}`).toBe(true);
      expect(leafNear(g, v.x, v.z), `villager ${v.id} at ${v.x},${v.z}`).toBe(false);
    }
  });

  it('the muster point moves off grass once the wildfire threatens, and away from lava that comes near it', () => {
    const g = new Game(grassLevel());
    g.startPrepare();
    const home = g.musterCol();
    expect(leafNear(g, home % W, Math.floor(home / W))).toBe(true);
    g.startEruption();
    for (let i = 0; i < DANGER_EVERY; i++) g.step();
    const m = g.musterCol();
    expect(leafNear(g, m % W, Math.floor(m / W))).toBe(false);

    // A lava-only level: lava beside the muster point (west of it, away from the hut) pushes it more than
    // MUSTER_THREAT columns away.
    const lava = new Game(flatLevel());
    lava.startPrepare();
    const at = lava.musterCol();
    const lx = at % W;
    const lz = Math.floor(at / W) - 1;
    lava.world.set(lx, TOP, lz, Mat.LAVA, LAVA_CRUST);
    lava.terrain.refresh();
    for (let i = 0; i < DANGER_EVERY; i++) lava.step();
    const moved = lava.musterCol();
    expect(Math.abs((moved % W) - lx) + Math.abs(Math.floor(moved / W) - lz)).toBeGreaterThan(MUSTER_THREAT);
  });

  it('gas is not a threat: fumes drifting through the village leave the muster point where it was', () => {
    const g = new Game(flatLevel());
    g.startPrepare();
    const home = g.musterCol();
    fill(g.world, 6, TOP, 0, 12, TOP + 1, 10, Mat.FUMES);
    g.terrain.refresh();
    for (let i = 0; i < 2 * DANGER_EVERY; i++) g.step();
    expect(g.hazardous).toBe(false);
    expect(g.musterCol()).toBe(home);
  });
});
