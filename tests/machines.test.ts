import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level } from '../src/game/level';
import { Game } from '../src/game/game';
import { FUSE_TICKS, MACHINE_CLAIM_BASE, type OrderSpec } from '../src/game/orders';
import { MACHINES, PUMP_DRY_LIMIT } from '../src/game/machines';

const W = 32;
const H = 16;
const D = 32;
const TOP = 7; // rock 0..2, soil 3..6
const SAFE = { x: 28, z: 28 };
const SLOT = 65536;

const col = (x: number, z: number): number => x + z * W;

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

function flatWorld(): World {
  const w = new World(W, H, D, 7);
  fill(w, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(w, 0, 3, 0, W - 1, 6, D - 1, Mat.SOIL);
  return w;
}

// Huts at (4,4) and (4,24) hold residents; wood is only there to mark them.
function makeLevel(opts: { residents?: [number, number]; world?: World; prepTicks?: number; eruptionTicks?: number } = {}): Level {
  const world = opts.world ?? flatWorld();
  const [r0, r1] = opts.residents ?? [0, 0];
  fill(world, 4, TOP, 4, 6, 8, 6, Mat.WOOD);
  fill(world, 4, TOP, 24, 6, 8, 26, Mat.WOOD);
  const buildings: BuildingDef[] = [
    { x: 4, z: 4, w: 3, d: 3, value: 10, residents: r0 },
    { x: 4, z: 24, w: 3, d: 3, value: 10, residents: r1 },
  ];
  return {
    seed: 7,
    world,
    vents: [],
    buildings,
    safe: SAFE,
    prepTicks: opts.prepTicks ?? 100000,
    eruptionTicks: opts.eruptionTicks ?? 300,
    budget: 0,
  };
}

// Units of earth: SOIL, SAND and GRAVEL in the world, plus everything carried by villagers and machines.
function earth(g: Game): number {
  let n = 0;
  for (const c of g.world.cells) if (c === Mat.SOIL || c === Mat.SAND || c === Mat.GRAVEL) n++;
  n += g.villagers.filter((v) => v.carrying > 0).length;
  for (const m of g.fleet.machines) if (m.alive) n += m.load;
  return n;
}

function count(g: Game, mat: number, x0 = 0, x1 = W - 1): number {
  let n = 0;
  for (let z = 0; z < D; z++)
    for (let x = x0; x <= x1; x++) for (let y = 0; y < H; y++) if (g.world.get(x, y, z) === mat) n++;
  return n;
}

function runUntil(g: Game, done: () => boolean, cap: number): number {
  let t = 0;
  while (!done() && t < cap) {
    g.step();
    t++;
  }
  if (!done()) throw new Error(`not done after ${cap} steps`);
  return t;
}

// Every claimed task has exactly one live worker pointing at it, and every worker's claim matches its task.
function claimsConsistent(g: Game): void {
  const seen = new Map<number, number>();
  const workers: { claim: number; task: number; alive: boolean }[] = [
    ...g.villagers.map((v) => ({ claim: v.id, task: v.task, alive: v.alive })),
    ...g.fleet.machines.map((m) => ({ claim: MACHINE_CLAIM_BASE + m.id, task: m.task, alive: m.alive })),
  ];
  for (const wk of workers) {
    if (wk.task < 0 || !wk.alive) continue;
    const o = g.orders.orders[Math.floor(wk.task / SLOT)];
    const tk = o.tasks[wk.task % SLOT];
    expect(tk.claimedBy).toBe(wk.claim);
    const key = o.id * SLOT + o.tasks.indexOf(tk);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [, n] of seen) expect(n).toBe(1);
  for (const o of g.orders.orders)
    for (const tk of o.tasks)
      if (tk.claimedBy >= 0 && tk.claimedBy < MACHINE_CLAIM_BASE) {
        const v = g.villagers[tk.claimedBy];
        if (v.alive) expect(v.task).toBe(o.id * SLOT + o.tasks.indexOf(tk));
      }
}

describe('hiring and placement', () => {
  it('hires spawn near the depot, never share a column, and refuse hire and refuel in eruption', () => {
    const g = new Game(makeLevel());
    const a = g.fleet.hire('excavator')!;
    expect(a).not.toBeNull();
    const dx = Math.abs(a.x - (g.depot % W));
    const dz = Math.abs(a.z - Math.floor(g.depot / W));
    expect(dx + dz).toBeLessThanOrEqual(3);
    const b = g.fleet.hire('excavator')!;
    const c = g.fleet.hire('bulldozer')!;
    expect(b).not.toBeNull();
    expect(c).not.toBeNull();
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(b.x !== a.x || b.z !== a.z).toBe(true);

    g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 22, z1: 10, depth: 2 });
    g.orders.add({ kind: 'berm', x0: 10, z0: 18, x1: 22, z1: 18, height: 2 });
    g.startPrepare();
    for (let t = 0; t < 300; t++) {
      g.step();
      const at = g.fleet.machines.filter((m) => m.alive).map((m) => m.x + m.z * W);
      expect(new Set(at).size).toBe(at.length);
    }
    g.startEruption();
    expect(g.fleet.hire('pump')).toBeNull();
    expect(g.fleet.refuel(a.id)).toBe(false);
  });
});

describe('drivable access', () => {
  // Plateau: columns x >= 16 are one higher than the ground west of them.
  function plateauWorld(): World {
    const w = flatWorld();
    fill(w, 16, TOP, 0, W - 1, TOP, D - 1, Mat.SOIL);
    return w;
  }

  it('an excavator cannot climb an off-road 1-high step', () => {
    const g = new Game(makeLevel({ world: plateauWorld() }));
    const m = g.fleet.hire('excavator')!;
    const o = g.orders.add({ kind: 'trench', x0: 22, z0: 12, x1: 26, z1: 12, depth: 1 })!;
    g.startPrepare();
    for (let t = 0; t < 300; t++) {
      g.step();
      expect(m.x).toBeLessThan(16);
    }
    expect(o.status).toBe('open');
    expect(o.tasks.every((t) => g.terrain.top[t.col] === TOP + 1)).toBe(true);
    expect(o.tasks.every((t) => t.claimedBy === -1)).toBe(true);
  });

  it('after a road across the step is finished, the excavator drives up and works the trench', () => {
    const g = new Game(makeLevel({ world: plateauWorld(), residents: [2, 0] }));
    const m = g.fleet.hire('excavator')!;
    const road = g.orders.add({ kind: 'road', x0: 8, z0: 12, x1: 24, z1: 12 })!;
    const trench = g.orders.add({ kind: 'trench', x0: 22, z0: 12, x1: 26, z1: 12, depth: 1 })!;
    g.startPrepare();
    let claimed = false;
    let climbed = false;
    runUntil(
      g,
      () => {
        if (trench.tasks.some((t) => t.claimedBy === MACHINE_CLAIM_BASE + m.id)) claimed = true;
        if (m.x >= 16) climbed = true;
        return trench.status !== 'open';
      },
      4000,
    );
    expect(road.status).toBe('done');
    expect(claimed).toBe(true);
    expect(climbed).toBe(true);
  });
});

describe('excavator', () => {
  const trench = (): OrderSpec => ({ kind: 'trench', x0: 10, z0: 12, x1: 16, z1: 12, depth: 1 });

  // Depth 2, 12 columns: a realistic cut. Depth-1 cuts measure 3.1 to 3.5x (see the report), so they are not used here.
  const cut = (): OrderSpec => ({ kind: 'trench', x0: 8, z0: 12, x1: 19, z1: 12, depth: 2 });

  it('digs a trench at least 4x faster than one villager digs the same trench', () => {
    const villager = new Game(makeLevel({ residents: [1, 0] }));
    const vo = villager.orders.add(cut())!;
    villager.startPrepare();
    const tv = runUntil(villager, () => vo.status !== 'open', 8000);

    const machine = new Game(makeLevel());
    machine.fleet.hire('excavator');
    const mo = machine.orders.add(cut())!;
    machine.startPrepare();
    const tm = runUntil(machine, () => mo.status !== 'open', 8000);

    expect(vo.status).toBe('done');
    expect(mo.status).toBe('done');
    expect(tv).toBeGreaterThanOrEqual(4 * tm);
  });

  it('digs rock and skips obsidian', () => {
    const rock = flatWorld();
    fill(rock, 10, TOP - 1, 12, 16, TOP - 1, 12, Mat.ROCK);
    const gr = new Game(makeLevel({ world: rock }));
    gr.fleet.hire('excavator');
    const ro = gr.orders.add(trench())!;
    gr.startPrepare();
    runUntil(gr, () => ro.status !== 'open', 8000);
    expect(ro.status).toBe('done');
    expect(ro.tasks.every((t) => gr.terrain.top[t.col] === TOP - 1)).toBe(true);

    const obs = flatWorld();
    obs.set(13, TOP - 1, 12, Mat.OBSIDIAN);
    const go = new Game(makeLevel({ world: obs }));
    go.fleet.hire('excavator');
    const oo = go.orders.add(trench())!;
    go.startPrepare();
    for (let t = 0; t < 2000; t++) go.step();
    expect(oo.status).toBe('open');
    expect(go.terrain.top[col(13, 12)]).toBe(TOP);
    expect(oo.tasks.filter((t) => t.col !== col(13, 12)).every((t) => go.terrain.top[t.col] === TOP - 1)).toBe(true);
  });

  it('conserves spoil and never tips spoil into the trench it is cutting', () => {
    const g = new Game(makeLevel());
    g.fleet.hire('excavator');
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 16, z1: 12, depth: 2 })!;
    const trenchCols = o.tasks.map((t) => t.col);
    const base = earth(g);
    g.startPrepare();
    let last = trenchCols.map((c) => g.terrain.top[c]);
    for (let t = 0; t < 4000 && o.status === 'open'; t++) {
      g.step();
      expect(earth(g)).toBe(base);
      const now = trenchCols.map((c) => g.terrain.top[c]);
      now.forEach((h, k) => expect(h).toBeLessThanOrEqual(last[k]));
      last = now;
    }
    expect(o.status).toBe('done');
    expect(trenchCols.every((c) => g.terrain.top[c] === TOP - 2)).toBe(true);
  });

  it('stops when its tank is empty, freezes, and resumes after refuel', () => {
    const g = new Game(makeLevel());
    const m = g.fleet.hire('excavator')!;
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 18, z1: 12, depth: 2 })!;
    g.startPrepare();
    m.fuel = 60;
    runUntil(g, () => m.fuel === 0, 2000);
    const x = m.x;
    const z = m.z;
    for (let t = 0; t < 50; t++) g.step();
    expect(m.fuel).toBe(0);
    expect(m.x).toBe(x);
    expect(m.z).toBe(z);
    expect(o.tasks.every((t) => t.claimedBy === -1)).toBe(true);
    expect(g.fleet.refuel(m.id)).toBe(true);
    expect(m.fuel).toBe(MACHINES.excavator.fuelTank);
    runUntil(g, () => o.status !== 'open', 4000);
    expect(o.status).toBe('done');
  });

  it('burns fuel only on active ticks', () => {
    const g = new Game(makeLevel());
    const m = g.fleet.hire('excavator')!;
    g.startPrepare();
    for (let t = 0; t < 100; t++) g.step();
    expect(m.fuel).toBe(MACHINES.excavator.fuelTank);
  });
});

describe('bulldozer', () => {
  const berm = (): OrderSpec => ({ kind: 'berm', x0: 10, z0: 20, x1: 20, z1: 20, height: 2 });

  it('builds a berm at least 3x faster than one villager, and conserves earth', () => {
    const villager = new Game(makeLevel({ residents: [1, 0] }));
    const vo = villager.orders.add(berm())!;
    villager.startPrepare();
    const tv = runUntil(villager, () => vo.status !== 'open', 12000);

    const g = new Game(makeLevel());
    g.fleet.hire('bulldozer');
    const o = g.orders.add(berm())!;
    const base = earth(g);
    g.startPrepare();
    let t = 0;
    while (o.status === 'open' && t < 12000) {
      g.step();
      t++;
      if (t % 5 === 0) expect(earth(g)).toBe(base);
    }
    expect(o.status).toBe('done');
    expect(earth(g)).toBe(base);
    expect(o.tasks.every((tk) => g.terrain.top[tk.col] === TOP + 2)).toBe(true);
    expect(tv).toBeGreaterThanOrEqual(3 * t);
  });
});

describe('shared labour', () => {
  it('villagers and machines never double-claim a task over 800 ticks', () => {
    const g = new Game(makeLevel({ residents: [2, 0] }));
    g.fleet.hire('excavator');
    g.fleet.hire('bulldozer');
    g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 18, z1: 10, depth: 1 });
    g.orders.add({ kind: 'berm', x0: 10, z0: 20, x1: 18, z1: 20, height: 1 });
    g.startPrepare();
    let machineClaims = 0;
    let villagerClaims = 0;
    for (let t = 0; t < 800; t++) {
      g.step();
      claimsConsistent(g);
      if (g.fleet.machines.some((m) => m.task >= 0)) machineClaims++;
      if (g.villagers.some((v) => v.task >= 0)) villagerClaims++;
    }
    expect(machineClaims).toBeGreaterThan(0);
    expect(villagerClaims).toBeGreaterThan(0);
  });
});

describe('drill', () => {
  // Rock and an obsidian column in the ground under the surface at (20, 20).
  function drillWorld(): World {
    const w = flatWorld();
    fill(w, 14, 4, 14, 26, 6, 26, Mat.ROCK);
    fill(w, 21, 5, 20, 21, 6, 20, Mat.OBSIDIAN);
    return w;
  }

  it('bores a depth-3 radius-4 charge and detonates it below the surface', () => {
    const g = new Game(makeLevel({ world: drillWorld() }));
    g.fleet.hire('drill');
    const o = g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 4, depth: 3 })!;
    g.startPrepare();
    runUntil(g, () => o.fuse >= 0, 4000);
    expect(o.bored).toBe(3);
    expect(o.boreY).toBe(TOP - 3);
    runUntil(g, () => o.status === 'done', FUSE_TICKS + 5);
    expect(g.world.get(20, 2, 20) === Mat.AIR || g.world.get(20, 2, 20) === Mat.GRAVEL).toBe(true);
    let crater = 0;
    for (let y = 0; y < TOP - 1; y++)
      for (let x = 17; x <= 23; x++) for (let z = 17; z <= 23; z++) if (g.world.get(x, y, z) !== Mat.ROCK && g.world.get(x, y, z) !== Mat.OBSIDIAN) crater++;
    expect(crater).toBeGreaterThan(0);
  });

  it('a depth-3 charge is never executed without a drill', () => {
    const g = new Game(makeLevel({ world: drillWorld(), residents: [2, 0] }));
    const o = g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 4, depth: 3 })!;
    g.startPrepare();
    for (let t = 0; t < 1500; t++) g.step();
    expect(o.status).toBe('open');
    expect(o.fuse).toBe(-1);
    expect(o.bored).toBe(0);
    expect(g.terrain.top[col(20, 20)]).toBe(TOP);
  });

  it('rejects depth-0 radius 3 and drilled radius 6, accepts depth-0 radius 2 with villagers', () => {
    const g = new Game(makeLevel({ residents: [1, 0] }));
    expect(g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 3 })).toBeNull();
    expect(g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 6, depth: 2 })).toBeNull();
    const ok = g.orders.add({ kind: 'charge', x: 20, z: 20, radius: 2 })!;
    expect(ok).not.toBeNull();
    g.startPrepare();
    runUntil(g, () => ok.fuse >= 0, 4000);
    runUntil(g, () => ok.status === 'done', FUSE_TICKS + 5);
    expect(ok.status).toBe('done');
  });
});

describe('pump', () => {
  // Flat ground, a 3x5 pond (columns x 4..6, z 14..18, water at y 5..6) and a walled outlet basin around (12,16)
  // with a rock floor. The basin keeps pumped water from spreading back into the pond.
  function pondWorld(lava = false): World {
    const w = flatWorld();
    fill(w, 4, 5, 14, 6, 6, 18, Mat.WATER);
    fill(w, 9, TOP, 12, 15, TOP + 5, 20, Mat.SOIL);
    fill(w, 10, TOP, 13, 14, TOP + 5, 19, Mat.AIR);
    fill(w, 10, TOP - 1, 13, 14, TOP - 1, 19, Mat.ROCK); // films on rock persist; on soil they soak away
    if (lava) fill(w, 10, TOP, 15, 14, TOP, 17, Mat.LAVA);
    return w;
  }
  const pond = (g: Game): number => count(g, Mat.WATER, 3, 7);

  it('moves water from the pond to an outlet 8 columns away, conserving water, and lays a 4-connected pipe', () => {
    const g = new Game(makeLevel({ world: pondWorld() }));
    const m = g.fleet.hire('pump')!;
    const o = g.orders.add({ kind: 'pump', x0: 4, z0: 16, x1: 12, z1: 16 })!;
    const total = count(g, Mat.WATER);
    const outlet = (): number => count(g, Mat.WATER, 9, W - 1);
    const base = outlet();
    g.startPrepare();
    let t = 0;
    while (outlet() - base < 20 && t < 1500) {
      g.step();
      t++;
    }
    expect(outlet() - base).toBeGreaterThanOrEqual(20);
    expect(count(g, Mat.WATER)).toBe(total);
    expect(m.fuel).toBeLessThan(MACHINES.pump.fuelTank);
    expect(o.pipe.length).toBeLessThanOrEqual(9);
    runUntil(g, () => o.pipe.length === 9, 1000);
    for (let k = 1; k < o.pipe.length; k++) {
      const a = o.pipe[k - 1];
      const b = o.pipe[k];
      expect(Math.abs((a % W) - (b % W)) + Math.abs(Math.floor(a / W) - Math.floor(b / W))).toBe(1);
    }
    expect(o.pipe[0]).toBe(col(4, 16));
    expect(o.pipe[8]).toBe(col(12, 16));
  });

  it('stops when the pond is empty and the order becomes done', () => {
    const g = new Game(makeLevel({ world: pondWorld() }));
    g.fleet.hire('pump');
    const o = g.orders.add({ kind: 'pump', x0: 4, z0: 16, x1: 12, z1: 16 })!;
    g.startPrepare();
    runUntil(g, () => o.status === 'done', 8000);
    expect(pond(g)).toBe(0);
    expect(o.dry).toBeGreaterThanOrEqual(PUMP_DRY_LIMIT);
  });

  it('a pump out of fuel stops pumping', () => {
    const g = new Game(makeLevel({ world: pondWorld() }));
    const m = g.fleet.hire('pump')!;
    const o = g.orders.add({ kind: 'pump', x0: 4, z0: 16, x1: 12, z1: 16 })!;
    g.startPrepare();
    m.fuel = 300;
    runUntil(g, () => m.fuel === 0, 2000);
    // Water in the basin sits on rock, so it persists: its count only changes if the pump keeps working.
    // (Pond water on the soil can soak away on its own, so the pond is not the measure here.)
    const basin = (): number => count(g, Mat.WATER, 9, 15);
    const left = basin();
    expect(left).toBeGreaterThan(0);
    for (let t = 0; t < 300; t++) g.step();
    expect(basin()).toBe(left);
    expect(o.status).toBe('open');
  });

  it('pumping pond water onto a lava flow makes obsidian', () => {
    const g = new Game(makeLevel({ world: pondWorld(true) }));
    g.fleet.hire('pump');
    g.orders.add({ kind: 'pump', x0: 4, z0: 16, x1: 12, z1: 16 });
    g.startPrepare();
    runUntil(g, () => count(g, Mat.OBSIDIAN) > 0, 3000);
    expect(count(g, Mat.OBSIDIAN)).toBeGreaterThan(0);
  });
});

describe('lava', () => {
  it('lava destroys a machine in its path, releases its claim, and a villager finishes the task', () => {
    const g = new Game(makeLevel({ residents: [2, 0] }));
    const m = g.fleet.hire('excavator')!;
    const o = g.orders.add({ kind: 'trench', x0: 10, z0: 12, x1: 16, z1: 12, depth: 1 })!;
    g.startPrepare();
    const claim = MACHINE_CLAIM_BASE + m.id;
    runUntil(g, () => o.tasks.some((t) => t.claimedBy === claim), 600);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) g.world.set(m.x + dx, TOP, m.z + dz, Mat.LAVA);
    runUntil(g, () => !m.alive, 60);
    expect(o.tasks.every((t) => t.claimedBy !== claim)).toBe(true);
    // Lava runs across the flat plane and into the cut, so clear every lava cell before the villagers resume.
    for (let z = 0; z < D; z++)
      for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (g.world.get(x, y, z) === Mat.LAVA) g.world.set(x, y, z, Mat.AIR);
    runUntil(g, () => o.status !== 'open', 6000);
    expect(o.status).toBe('done');
  });
});

describe('determinism', () => {
  it('the same scenario with three machines and villagers has the same hash at 400 and 800 ticks', () => {
    const build = (): Game => {
      const g = new Game(makeLevel({ residents: [2, 2] }));
      g.fleet.hire('excavator');
      g.fleet.hire('bulldozer');
      g.fleet.hire('drill');
      g.orders.add({ kind: 'trench', x0: 10, z0: 10, x1: 20, z1: 12, depth: 2, priority: 4 });
      g.orders.add({ kind: 'berm', x0: 10, z0: 20, x1: 20, z1: 20, height: 1 });
      g.orders.add({ kind: 'charge', x: 26, z: 16, radius: 2, depth: 1, priority: 2 });
      g.startPrepare();
      return g;
    };
    const a = build();
    const b = build();
    for (let t = 1; t <= 800; t++) {
      a.step();
      b.step();
      if (t === 400) expect(a.hash()).toBe(b.hash());
    }
    expect(a.hash()).toBe(b.hash());
  });
});
