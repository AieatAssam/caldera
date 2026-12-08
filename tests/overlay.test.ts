import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level } from '../src/game/level';
import { Game } from '../src/game/game';
import { Terrain } from '../src/game/terrain';
import { Camera, project } from '../src/render/camera';
import { cubeBytes, flowColumns, ghostCubes, pickColumn, villagerCubes } from '../src/render/overlay';

const W = 24;
const H = 16;
const D = 24;
const HUT_A: BuildingDef = { x: 4, z: 4, w: 3, d: 3, value: 10, residents: 2 };
const HUT_B: BuildingDef = { x: 4, z: 14, w: 3, d: 3, value: 10, residents: 2 };

function fill(w: World, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: number): void {
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) w.set(x, y, z, mat);
}

// Rock below y=3, soil above: ground surface at y=4 everywhere.
function slab(): World {
  const w = new World(W, H, D, 7);
  fill(w, 0, 0, 0, W - 1, 2, D - 1, Mat.ROCK);
  fill(w, 0, 3, 0, W - 1, 3, D - 1, Mat.SOIL);
  return w;
}

function gameLevel(): Level {
  const world = slab();
  fill(world, 4, 4, 4, 6, 5, 6, Mat.WOOD);
  fill(world, 4, 4, 14, 6, 5, 16, Mat.WOOD);
  return {
    seed: 7,
    world,
    vents: [{ x: 12, y: 4, z: 12, rate: 0 }],
    buildings: [HUT_A, HUT_B],
    safe: { x: 20, z: 20 },
    prepTicks: 20,
    eruptionTicks: 300,
    budget: 0,
  };
}

describe('villagers', () => {
  it('draws a body and head cube per living, non-evacuated villager', () => {
    const g = new Game(gameLevel());
    expect(villagerCubes(g)).toHaveLength(8);
    expect(cubeBytes(villagerCubes(g))).toHaveLength(8 * 36 * 12);
    g.villagers[0].alive = false;
    g.villagers[1].evacuated = true;
    expect(villagerCubes(g)).toHaveLength(4);
    expect(villagerCubes(g).every((c) => c.y >= 4)).toBe(true);
  });
});

describe('order ghosts', () => {
  it('draws one ghost per unfinished task and drops done or cancelled orders', () => {
    const g = new Game(gameLevel());
    const o = g.orders.add({ kind: 'berm', x0: 10, z0: 10, x1: 10, z1: 14, height: 2 });
    if (!o) throw new Error('order rejected');
    expect(o.tasks).toHaveLength(5);
    expect(ghostCubes(g, 0)).toHaveLength(5);
    o.tasks[0].done = true;
    expect(ghostCubes(g, 0)).toHaveLength(4);
    g.orders.cancel(o.id);
    expect(ghostCubes(g, 0)).toHaveLength(0);
  });

  it('pulses an emissive cube for a lit charge', () => {
    const g = new Game(gameLevel());
    const o = g.orders.add({ kind: 'charge', x: 5, z: 5, radius: 2 });
    if (!o) throw new Error('order rejected');
    expect(ghostCubes(g, 0)[0].emissive).toBe(0);
    o.fuse = 10;
    expect(ghostCubes(g, 0)[0].emissive).toBeGreaterThan(0);
  });
});

// Cone of radius 6 around (12,12), with a flat 3x3 crater floor on top; plain at height 4 outside.
function coneTerrain(): Terrain {
  const w = new World(W, H, D, 7);
  for (let z = 0; z < D; z++)
    for (let x = 0; x < W; x++) {
      const d = Math.max(Math.abs(x - 12), Math.abs(z - 12));
      const top = d <= 1 ? 10 : 4 + Math.max(0, 6 - d);
      fill(w, x, 0, z, x, 2, z, Mat.ROCK);
      fill(w, x, 3, z, x, top - 1, z, Mat.SOIL);
    }
  return new Terrain(w);
}

describe('flow overlay', () => {
  it('starts at the vent and never climbs', () => {
    const t = coneTerrain();
    const start = 12 + 12 * W;
    const path = flowColumns(t, start);
    expect(path[0]).toBe(start);
    expect(path.length).toBeGreaterThan(6);
    for (let i = 1; i < path.length; i++) expect(t.top[path[i]]).toBeLessThanOrEqual(t.top[path[i - 1]]);
  });
});

describe('pickColumn', () => {
  const aspect = 1.5;

  it('a ray through the target hits the target column', () => {
    const w = slab();
    const c = new Camera();
    c.target = [8.5, 4, 8.5];
    c.zoom = 20;
    expect(pickColumn(w, c.ray(0, 0, aspect))).toMatchObject({ x: 8, z: 8 });
  });

  it('picks a known column on a flat slab from all four quarters', () => {
    const w = slab();
    const c = new Camera();
    c.target = [8, 4, 8];
    c.zoom = 20;
    for (let q = 0; q < 4; q++) {
      c.quarter = q;
      const m = c.viewProj(aspect);
      for (const [x, z] of [[2, 3], [9, 11], [14, 6]]) {
        const [nx, ny] = project(m, [x + 0.5, 4, z + 0.5]);
        expect(pickColumn(w, c.ray(nx, ny, aspect))).toMatchObject({ x, z });
      }
    }
  });

  it('returns null for a ray that misses the world', () => {
    expect(pickColumn(slab(), { origin: [100, 100, 100], dir: [0, 1, 0] })).toBeNull();
    expect(pickColumn(slab(), { origin: [-5, 40, -5], dir: [0, 1, 0] })).toBeNull();
  });
});
