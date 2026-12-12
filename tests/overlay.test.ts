import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import type { BuildingDef, Level } from '../src/game/level';
import { Game } from '../src/game/game';
import { Terrain } from '../src/game/terrain';
import { Camera, project } from '../src/render/camera';
import { flowColumns, ghostCubes, machineBoxes, pickColumn, pipeCubes, roadCubes } from '../src/render/overlay';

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

  it('every order ghost is nearly opaque, so it reads on grass and on rock', () => {
    const g = new Game(gameLevel());
    const o = g.orders.add({ kind: 'berm', x0: 10, z0: 10, x1: 10, z1: 14, height: 2 });
    if (!o) throw new Error('order rejected');
    for (const c of ghostCubes(g, 0)) expect(c.rgba[3]).toBeGreaterThanOrEqual(200);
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

describe('keep-clear zones', () => {
  it('draw a full border and a checkered fill on the ground while in force, and nothing once cancelled', () => {
    const g = new Game(gameLevel());
    const o = g.orders.add({ kind: 'keep-clear', x0: 10, z0: 10, x1: 14, z1: 13 });
    if (!o) throw new Error('zone rejected');
    const cubes = ghostCubes(g, 0);
    const at = new Set(cubes.map((c) => `${c.x},${c.z}`));
    for (let x = 10; x <= 14; x++) expect(at.has(`${x},10`) && at.has(`${x},13`)).toBe(true);
    for (let z = 10; z <= 13; z++) expect(at.has(`10,${z}`) && at.has(`14,${z}`)).toBe(true);
    expect(at.has('11,12')).toBe(false); // (x + z) odd inside: left open, the hatch
    expect(at.has('12,12')).toBe(true);
    expect(cubes.every((c) => c.y === 4)).toBe(true);
    g.orders.cancel(o.id);
    expect(ghostCubes(g, 0)).toHaveLength(0);
  });
});

describe('machines', () => {
  const YELLOW = [242, 196, 40, 255];

  it('draws a two-cell yellow body with a cab and an attachment per living machine', () => {
    const g = new Game(gameLevel());
    const m = g.fleet.hire('excavator');
    if (!m) throw new Error('no machine route');
    const boxes = machineBoxes(g);
    const body = boxes.find((b) => b.rgba.join(',') === YELLOW.join(','));
    expect(body?.lo[1]).toBeCloseTo(4 + 0.22, 6);
    expect(body?.lo[0]).toBeGreaterThanOrEqual(m.x);
    expect(body?.hi[0]).toBeLessThanOrEqual(m.x + 1);
    expect(boxes.length).toBeGreaterThan(5);
  });

  it('greys a machine that is out of fuel and draws nothing for a destroyed one', () => {
    const g = new Game(gameLevel());
    const m = g.fleet.hire('bulldozer');
    if (!m) throw new Error('no machine route');
    m.fuel = 0;
    const greyed = machineBoxes(g).filter((b) => b.rgba[3] === 255);
    expect(greyed.length).toBeGreaterThan(0);
    expect(greyed.every((b) => b.rgba[0] === b.rgba[1] && b.rgba[1] === b.rgba[2])).toBe(true);
    m.alive = false;
    expect(machineBoxes(g)).toHaveLength(0);
  });

  it('gives each kind its own silhouette and cab colour', () => {
    const shapeOf = (kind: 'excavator' | 'bulldozer' | 'drill' | 'pump'): string => {
      const g = new Game(gameLevel());
      if (!g.fleet.hire(kind)) throw new Error('no machine route');
      return machineBoxes(g)
        .map((b) => `${b.rgba.join(',')}:${b.hi.map((v, k) => (v - b.lo[k]).toFixed(2)).join('x')}`)
        .join('|');
    };
    const shapes = new Set([shapeOf('excavator'), shapeOf('bulldozer'), shapeOf('drill'), shapeOf('pump')]);
    expect(shapes.size).toBe(4);
  });
});

describe('pipes and roads', () => {
  it('draws a dark cube on each laid pipe column and a pale tint on each road column', () => {
    const g = new Game(gameLevel());
    const o = g.orders.add({ kind: 'pump', x0: 10, z0: 10, x1: 14, z1: 10 });
    if (!o) throw new Error('order rejected');
    o.pipe.push(11 + 10 * 24, 12 + 10 * 24);
    expect(pipeCubes(g)).toHaveLength(2);
    expect(pipeCubes(g)[0]).toMatchObject({ y: 4 });
    g.orders.road[5 + 5 * 24] = 1;
    expect(roadCubes(g)).toHaveLength(1);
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
