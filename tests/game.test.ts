import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level } from '../src/game/level';
import { Terrain } from '../src/game/terrain';
import { step as simStep } from '../src/sim/sim';
import { explode } from '../src/sim/structural';
import { LAVA_CRUST } from '../src/sim/reactions';
import { findPath, findPathToAny, pathSearches } from '../src/game/path';
import { EXPOSURE_LIMIT, Game, type GameOptions, WALK_TICKS } from '../src/game/game';

const W = 24;
const H = 16;
const D = 24;
const HUT_A: BuildingDef = { x: 4, z: 4, w: 3, d: 3, value: 10, residents: 2 };
const HUT_B: BuildingDef = { x: 4, z: 14, w: 3, d: 3, value: 10, residents: 2 };
const SAFE = { x: 20, z: 20 };

const col = (x: number, z: number): number => x + z * W;

// Inclusive box fill.
function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Rock floor 3 thick, one layer of SOIL on top, so the ground surface is at y = 4.
function groundWorld(): World {
  const w = new World(W, H, D, 7);
  fill(w, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(w, 0, 3, 0, W - 1, 3, D - 1, Mat.SOIL);
  return w;
}

function makeLevel(opts: { rate?: number; prepTicks?: number; eruptionTicks?: number } = {}): Level {
  const world = groundWorld();
  fill(world, 4, 4, 4, 6, 5, 6, Mat.WOOD); // HUT_A
  fill(world, 4, 4, 14, 6, 5, 16, Mat.WOOD); // HUT_B
  fill(world, 8, 4, 3, 10, 6, 7, Mat.ROCK); // mound
  return {
    seed: 7,
    world,
    vents: [{ x: 9, y: 7, z: 5, rate: opts.rate ?? 0 }],
    buildings: [HUT_A, HUT_B],
    safe: SAFE,
    prepTicks: opts.prepTicks ?? 20,
    eruptionTicks: opts.eruptionTicks ?? 300,
    budget: 0,
  };
}

function countMat(w: World, mat: number): number {
  let n = 0;
  for (const c of w.cells) if (c === mat) n++;
  return n;
}

describe('Terrain', () => {
  it('reads top and topMat on flat ground', () => {
    const t = new Terrain(groundWorld());
    expect(t.top[col(3, 3)]).toBe(4);
    expect(t.topMat[col(3, 3)]).toBe(Mat.SOIL);
    expect(t.walkable(3, 3)).toBe(true);
  });

  it('puts the roof of a hut on top', () => {
    const t = new Terrain(makeLevel().world);
    expect(t.top[col(5, 5)]).toBe(6);
    expect(t.topMat[col(5, 5)]).toBe(Mat.WOOD);
    expect(t.walkable(5, 5)).toBe(true);
  });

  it('treats a water pond surface as not walkable', () => {
    const w = groundWorld();
    fill(w, 18, 4, 8, 20, 4, 10, Mat.WATER);
    const t = new Terrain(w);
    expect(t.top[col(19, 9)]).toBe(5);
    expect(t.topMat[col(19, 9)]).toBe(Mat.WATER);
    expect(t.walkable(19, 9)).toBe(false);
  });

  it('refuses a 2-high ledge and allows a 1-high one', () => {
    const w = groundWorld();
    fill(w, 12, 4, 20, 12, 5, 20, Mat.ROCK);
    fill(w, 12, 4, 2, 12, 4, 2, Mat.ROCK);
    const t = new Terrain(w);
    expect(t.canStep(11, 20, 12, 20)).toBe(false);
    expect(t.canStep(11, 2, 12, 2)).toBe(true);
    expect(t.canStep(11, 2, 11, 2)).toBe(false);
  });

  it('reads the ground under an overhanging canopy, but a leaf resting on a trunk or the ground is the top', () => {
    const w = groundWorld();
    fill(w, 10, 4, 10, 10, 6, 10, Mat.WOOD); // trunk to y 6
    fill(w, 9, 7, 9, 11, 7, 11, Mat.LEAF); // crown over the trunk and its 8 neighbours
    w.set(14, 4, 14, Mat.LEAF); // a leaf on the ground
    const t = new Terrain(w);
    expect([t.top[col(11, 10)], t.topMat[col(11, 10)]]).toEqual([4, Mat.SOIL]);
    expect(t.walkable(11, 10)).toBe(true);
    expect([t.top[col(10, 10)], t.topMat[col(10, 10)]]).toEqual([8, Mat.LEAF]);
    expect([t.top[col(14, 14)], t.topMat[col(14, 14)]]).toEqual([5, Mat.LEAF]);
  });

  it('refreshAwake after each sim step matches a full rescan (falling sand, lava, a blast, digs and fills, canopies)', () => {
    const w = groundWorld();
    fill(w, 18, 4, 4, 18, 6, 4, Mat.WOOD); // a tree whose trunk is blasted: the crown falls
    fill(w, 17, 7, 3, 19, 7, 5, Mat.LEAF);
    fill(w, 10, 4, 10, 10, 9, 10, Mat.WOOD); // a canopy run beside a trunk, over air, later filled under
    fill(w, 11, 7, 10, 11, 9, 10, Mat.LEAF);
    fill(w, 12, 4, 14, 12, 9, 14, Mat.WOOD); // a canopy run on a soil stalk, later dug out from under it
    fill(w, 13, 4, 14, 13, 6, 14, Mat.SOIL);
    fill(w, 13, 7, 14, 13, 9, 14, Mat.LEAF);
    fill(w, 2, 4, 2, 4, 12, 4, Mat.SAND); // a sand tower that slumps
    const t = new Terrain(w);
    for (let tick = 0; tick < 200; tick++) {
      // Crusted (stiff) lava: hot lava would run across the floor to the dug canopy column checked below.
      if (tick < 100 && tick % 3 === 0) w.set(20, 14, 20, Mat.LAVA, LAVA_CRUST);
      if (tick === 40) explode(w, 18, 5, 4, 2);
      if (tick === 60) fill(w, 11, 4, 10, 11, 6, 10, Mat.SOIL);
      if (tick === 90) fill(w, 13, 4, 14, 13, 6, 14, Mat.AIR);
      simStep(w);
      t.refreshAwake();
      const fresh = new Terrain(w);
      expect(t.top, `tick ${tick}`).toEqual(fresh.top);
      expect(t.topMat, `tick ${tick}`).toEqual(fresh.topMat);
    }
    expect(t.top[col(11, 10)]).toBe(10);
    expect(t.top[col(13, 14)]).toBe(4);
  });
});

describe('findPath', () => {
  it('finds a straight line', () => {
    const t = new Terrain(groundWorld());
    const p = findPath(t, 1, 10, 10, 10);
    expect(p).not.toBeNull();
    expect(p!.length).toBe(9);
    expect(p![p!.length - 1]).toBe(col(10, 10));
  });

  it('routes around a wall', () => {
    const w = groundWorld();
    fill(w, 5, 4, 0, 5, 5, 19, Mat.ROCK);
    const t = new Terrain(w);
    const p = findPath(t, 1, 10, 10, 10);
    expect(p).not.toBeNull();
    expect(p!.length).toBeGreaterThan(9);
    expect(Array.from(p!).some((c) => c % W === 5 && Math.floor(c / W) >= 20)).toBe(true);
    expect(p![p!.length - 1]).toBe(col(10, 10));
  });

  it('returns null when the goal is enclosed', () => {
    const w = groundWorld();
    fill(w, 5, 4, 0, 5, 5, D - 1, Mat.ROCK);
    expect(findPath(new Terrain(w), 1, 10, 10, 10)).toBeNull();
  });

  it('is deterministic', () => {
    const w = groundWorld();
    fill(w, 5, 4, 0, 5, 5, 19, Mat.ROCK);
    const t = new Terrain(w);
    const a = findPath(t, 1, 10, 10, 10);
    const b = findPath(t, 1, 10, 10, 10);
    expect(Array.from(a!)).toEqual(Array.from(b!));
  });

  it('returns an empty array when start is goal', () => {
    expect(findPath(new Terrain(groundWorld()), 3, 3, 3, 3)!.length).toBe(0);
  });

  it('findPathToAny reaches the nearest goal', () => {
    const t = new Terrain(groundWorld());
    const p = findPathToAny(t, 1, 1, (x, z) => (x === 1 && z === 4) || (x === 9 && z === 1));
    expect(p).not.toBeNull();
    expect(p!.length).toBe(3);
    expect(p![p!.length - 1]).toBe(col(1, 4));
  });
});

describe('Game', () => {
  it('starts in survey and ignores step()', () => {
    const g = new Game(makeLevel());
    expect(g.phase).toBe('survey');
    const before = g.hash();
    g.step();
    expect(g.hash()).toBe(before);
    expect(g.world.tick).toBe(0);
  });

  it('runs the sim in prepare and auto-advances through eruption to over', () => {
    const g = new Game(makeLevel({ prepTicks: 3, eruptionTicks: 5 }));
    g.startPrepare();
    g.step();
    expect(g.world.tick).toBe(1);
    expect(g.phase).toBe('prepare');
    g.step();
    g.step();
    expect(g.phase).toBe('eruption');
    expect(g.phaseTick).toBe(0);
    for (let i = 0; i < 5; i++) g.step();
    expect(g.phase).toBe('over');
    const tick = g.world.tick;
    g.step();
    expect(g.world.tick).toBe(tick);
  });

  it('emits lava only during eruption', () => {
    const level = makeLevel({ prepTicks: 3, eruptionTicks: 50 });
    level.vents = [{ x: 20, y: 4, z: 20, rate: 1 }];
    const g = new Game(level);
    g.startPrepare();
    for (let i = 0; i < 3; i++) g.step();
    expect(g.phase).toBe('eruption');
    expect(countMat(g.world, Mat.LAVA)).toBe(0);
    g.step();
    expect(countMat(g.world, Mat.LAVA)).toBeGreaterThanOrEqual(1);
  });

  it('spawns one villager per resident next to its home', () => {
    const g = new Game(makeLevel());
    expect(g.villagers.length).toBe(HUT_A.residents + HUT_B.residents);
    expect(g.alive).toBe(4);
    for (const v of g.villagers) {
      const def = g.level.buildings[v.home];
      const inside = v.x >= def.x && v.x < def.x + def.w && v.z >= def.z && v.z < def.z + def.d;
      expect(inside).toBe(false);
      expect(v.x).toBeGreaterThanOrEqual(def.x - 1);
      expect(v.x).toBeLessThanOrEqual(def.x + def.w);
      expect(v.z).toBeGreaterThanOrEqual(def.z - 1);
      expect(v.z).toBeLessThanOrEqual(def.z + def.d);
    }
  });

  it('evacuates every villager to the safe point, no faster than WALK_TICKS per column', () => {
    const g = new Game(makeLevel());
    const starts = g.villagers.map((v) => Math.abs(v.x - SAFE.x) + Math.abs(v.z - SAFE.z));
    const evacTick: number[] = [];
    g.startPrepare();
    g.evacuate();
    for (let t = 1; t <= 1000 && g.evacuated < g.villagers.length; t++) {
      g.step();
      g.villagers.forEach((v, i) => {
        if (v.evacuated && evacTick[i] === undefined) evacTick[i] = t;
      });
    }
    expect(g.evacuated).toBe(g.villagers.length);
    starts.forEach((dist, i) => {
      expect(evacTick[i]).toBeGreaterThanOrEqual(WALK_TICKS * (dist - 1));
    });
  });

  it('evacuates to a column next to the safe point when the safe column itself cannot be reached', () => {
    const level = makeLevel();
    fill(level.world, SAFE.x, 4, SAFE.z, SAFE.x, 6, SAFE.z, Mat.WOOD); // 3-high post: no step onto it
    const g = new Game(level);
    expect(findPath(g.terrain, g.villagers[0].x, g.villagers[0].z, SAFE.x, SAFE.z)).toBeNull();
    g.startPrepare();
    g.evacuate();
    for (let t = 0; t < 1000 && g.evacuated < g.villagers.length; t++) g.step();
    expect(g.evacuated).toBe(g.villagers.length);
  });

  it('kills a villager standing in fire at once', () => {
    const g = new Game(makeLevel());
    const v = g.villagers[0];
    g.world.set(v.x, g.terrain.top[col(v.x, v.z)], v.z, Mat.FIRE, 5);
    g.startPrepare();
    g.step();
    expect(v.alive).toBe(false);
  });

  it('kills a villager that has lava under its feet within about EXPOSURE_LIMIT/4 ticks', () => {
    const level = makeLevel();
    fill(level.world, 14, 4, 15, 18, 5, 17, Mat.ROCK);
    fill(level.world, 16, 4, 16, 16, 5, 16, Mat.AIR); // one-cell pocket at (16,16)
    const g = new Game(level);
    const v = g.villagers[0];
    v.x = 16;
    v.z = 16;
    level.world.set(16, 4, 16, Mat.LAVA);
    g.terrain.refresh();
    g.startPrepare();
    let ticks = 0;
    while (v.alive && ticks < 40) {
      g.step();
      ticks++;
    }
    expect(v.alive).toBe(false);
    expect(ticks).toBeLessThanOrEqual(EXPOSURE_LIMIT / 4 + 2);
  });

  it('kills a villager boxed in beside lava and survives one that can step away', () => {
    // Two-cell pocket: villager at (16,16), lava at (17,16), no way out.
    const boxed = makeLevel();
    fill(boxed.world, 14, 4, 15, 18, 5, 17, Mat.ROCK);
    fill(boxed.world, 16, 4, 16, 17, 5, 16, Mat.AIR); // two cells, as the comment says (a third let the lava wander off)
    boxed.world.set(17, 4, 16, Mat.LAVA);
    const gb = new Game(boxed);
    const vb = gb.villagers[0];
    vb.x = 16;
    vb.z = 16;
    gb.terrain.refresh();
    gb.startPrepare();
    let ticks = 0;
    while (vb.alive && ticks < 40) {
      gb.step();
      ticks++;
    }
    expect(vb.alive).toBe(false);
    expect(ticks).toBeGreaterThanOrEqual(EXPOSURE_LIMIT / 4 - 3);
    expect(ticks).toBeLessThanOrEqual(EXPOSURE_LIMIT / 4 + 6);

    // Lava only spreads on ticks divisible by its viscosity, so start at tick 1 to let the villager step off first.
    const open = makeLevel();
    fill(open.world, 17, 4, 16, 17, 4, 16, Mat.LAVA);
    open.world.tick = 1;
    const go = new Game(open);
    const vo = go.villagers[0];
    vo.x = 16;
    vo.z = 16;
    go.terrain.refresh();
    go.startPrepare();
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      go.step();
      peak = Math.max(peak, vo.exposure);
    }
    expect(peak).toBeGreaterThan(0);
    expect(vo.x !== 16 || vo.z !== 16).toBe(true);
    expect(vo.alive).toBe(true);
  });

  it('destroys a hut whose wood is burned and drops saved', () => {
    const g = new Game(makeLevel());
    const cells = g.buildings[0].cells;
    for (let k = 0; k < cells.length / 2 + 1; k++) g.world.cells[cells[k]] = Mat.AIR;
    g.startPrepare();
    g.step();
    expect(g.buildings[0].destroyed).toBe(true);
    expect(g.buildings[1].destroyed).toBe(false);
    expect(g.buildingValueStanding).toBe(HUT_B.value);
    expect(g.saved).toBe(false);
  });

  it('is lost without intervention when the vent sits next to the huts', () => {
    const g = new Game(makeLevel({ rate: 0.5, prepTicks: 20, eruptionTicks: 300 }));
    g.startPrepare();
    while (g.phase !== 'over') g.step();
    expect(g.buildings.some((b) => b.destroyed)).toBe(true);
    expect(g.saved).toBe(false);
  });

  it('is saved when everyone evacuates at eruption start and nothing erupts', () => {
    const g = new Game(makeLevel({ rate: 0, prepTicks: 20, eruptionTicks: 300 }));
    g.startPrepare();
    for (let i = 0; i < 20; i++) g.step();
    expect(g.phase).toBe('eruption');
    g.evacuate();
    while (g.phase !== 'over') g.step();
    expect(g.evacuated).toBe(g.villagers.length);
    expect(g.saved).toBe(true);
  });

  it('freezes default movement for a villager when the brain returns true', () => {
    const run = (brain: boolean): { x: number; z: number } => {
      const g = new Game(makeLevel());
      const v = g.villagers[0];
      v.path = findPath(g.terrain, v.x, v.z, SAFE.x, SAFE.z);
      if (brain) g.brain = () => true;
      g.startPrepare();
      for (let i = 0; i < 20; i++) g.step();
      return { x: v.x, z: v.z };
    };
    const start = new Game(makeLevel()).villagers[0];
    expect(run(true)).toEqual({ x: start.x, z: start.z });
    expect(run(false)).not.toEqual({ x: start.x, z: start.z });
  });

  it('is deterministic over 600 steps and changes between steps', () => {
    const build = (): Game => {
      const g = new Game(makeLevel({ rate: 0.5, prepTicks: 20, eruptionTicks: 1000 }));
      g.startPrepare();
      g.evacuate();
      return g;
    };
    const a = build();
    const b = build();
    for (let i = 0; i < 599; i++) {
      a.step();
      b.step();
    }
    const h599 = a.hash();
    a.step();
    b.step();
    expect(a.hash()).toBe(b.hash());
    expect(a.hash()).not.toBe(h599);
  });
});

describe('GameOptions', () => {
  const stepsToDie = (g: Game, cap: number): number => {
    let n = 0;
    while (g.villagers[0].alive && n < cap) {
      g.step();
      n++;
    }
    return n;
  };

  it('hash is unchanged by explicitly passing the defaults', () => {
    const base = new Game(makeLevel()).hash();
    expect(new Game(makeLevel(), {}).hash()).toBe(base);
    expect(
      new Game(makeLevel(), {
        walkMul: 1,
        digMul: 1,
        exposureMul: 1,
        surfaceChargeRadius: 2,
        drilledCharges: true,
      }).hash(),
    ).toBe(base);
  });

  it('a non-default option changes the hash', () => {
    const base = new Game(makeLevel()).hash();
    expect(new Game(makeLevel(), { walkMul: 0.75 }).hash()).not.toBe(base);
    expect(new Game(makeLevel(), { machines: ['pump'] }).hash()).not.toBe(base);
  });

  it('walkMul scales the villager step cooldown', () => {
    const cooldown = (opts: GameOptions): number => {
      const g = new Game(makeLevel(), opts);
      const v = g.villagers[0];
      const path = findPath(g.terrain, v.x, v.z, 10, 10);
      if (!path) throw new Error('no path');
      v.path = path;
      v.pathPos = 0;
      g.move(v);
      return v.cooldown;
    };
    expect(cooldown({})).toBe(WALK_TICKS);
    expect(cooldown({ walkMul: 0.5 })).toBe(Math.ceil(WALK_TICKS * 0.5));
  });

  it('exposureMul raises the exposure a villager survives', () => {
    const die = (opts: GameOptions): number => {
      const g = new Game(makeLevel(), opts);
      g.startPrepare();
      g.startEruption();
      for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) for (let y = 4; y <= 5; y++) g.world.set(x, y, z, Mat.FUMES);
      return stepsToDie(g, 200);
    };
    const normal = die({});
    expect(normal).toBeLessThan(EXPOSURE_LIMIT);
    expect(die({ exposureMul: 2 })).toBeGreaterThan(normal);
  });

  it('machines restricts which machines the fleet can hire', () => {
    const rich = { ...makeLevel(), budget: 1e9 };
    const restricted = new Game(rich, { machines: ['excavator'] });
    expect(restricted.fleet.hire('drill')).toBeNull();
    expect(restricted.fleet.hire('excavator')).not.toBeNull();
    const open = new Game({ ...makeLevel(), budget: 1e9 });
    expect(open.fleet.hire('drill')).not.toBeNull();
  });
});


describe('evacuation with no initial route (REVIEW 1.4)', () => {
  // The five columns within distance 1 of SAFE (the only arrival cells), raised into a 2-high wall: no route reaches them.
  const ARRIVALS = [
    [SAFE.x, SAFE.z],
    [SAFE.x - 1, SAFE.z],
    [SAFE.x + 1, SAFE.z],
    [SAFE.x, SAFE.z - 1],
    [SAFE.x, SAFE.z + 1],
  ];

  it('marks stranded evacuees blocked, reports each once, and moves them when the route reopens', () => {
    const level = makeLevel({ prepTicks: 1000, eruptionTicks: 1000 });
    const g = new Game(level);
    g.startPrepare();
    for (const [x, z] of ARRIVALS) {
      g.world.set(x, 4, z, Mat.ROCK);
      g.world.set(x, 5, z, Mat.ROCK);
    }
    g.step();
    g.evacuate();
    const reports = () => g.drainEvents().filter((e) => e.kind === 'evac-blocked').length;
    expect(g.villagers.every((v) => g.evacState(v) === 'blocked')).toBe(true);
    expect(reports()).toBe(g.villagers.length);
    for (let i = 0; i < 300; i++) g.step();
    expect(g.villagers.every((v) => g.evacState(v) === 'blocked')).toBe(true);
    expect(reports()).toBe(0);
    for (const [x, z] of ARRIVALS) {
      g.world.set(x, 4, z, Mat.SOIL);
      g.world.set(x, 5, z, Mat.AIR);
    }
    for (let i = 0; i < 1500 && g.evacuated < g.villagers.length; i++) g.step();
    expect(g.evacuated).toBe(g.villagers.length);
    expect(g.villagers.every((v) => g.evacState(v) === 'safe')).toBe(true);
  });

  it('searches again only after the walkability changed and the backoff has passed', () => {
    const g = new Game(makeLevel());
    g.startPrepare();
    for (const [x, z] of ARRIVALS) {
      g.world.set(x, 4, z, Mat.ROCK);
      g.world.set(x, 5, z, Mat.ROCK);
    }
    g.step();
    g.evacuate();
    const before = pathSearches.n;
    for (let i = 0; i < 200; i++) g.step(); // nothing changes: no searches at all
    expect(pathSearches.n - before).toBe(0);
  });
});

describe('within-tick terrain (REVIEW 1.5)', () => {
  it('explodeAt rescans the columns it reaches, so later actors see the new ground', () => {
    const g = new Game(makeLevel());
    g.startPrepare();
    g.explodeAt(10, 4, 10, 2, 'test');
    const fresh = new Terrain(g.world);
    expect(Array.from(g.terrain.top)).toEqual(Array.from(fresh.top));
    expect(Array.from(g.terrain.topMat)).toEqual(Array.from(fresh.topMat));
  });
});

describe('what a burned hut is put down to', () => {
  // A cell of crusted lava against HUT_A's east wall sets it alight; the hut burns down during preparation.
  const lostCause = (hazards: Level['hazards']): string | undefined => {
    const level = { ...makeLevel({ prepTicks: 5000 }), hazards };
    level.world.set(7, 4, 5, Mat.LAVA, LAVA_CRUST);
    const g = new Game(level);
    g.startPrepare();
    for (let k = 0; k < 3000; k++) {
      g.step();
      const lost = g.drainEvents().find((e) => e.kind === 'building-lost');
      if (lost) return lost.cause;
    }
    return undefined;
  };

  it('is the lava on a level without wildfire (wall or cut advice, not a firebreak)', () => {
    expect(lostCause(['lava'])).toBe('lava');
  });

  it('is fire on a wildfire level', () => {
    expect(lostCause(['lava', 'wildfire'])).toBe('fire');
  });
});
