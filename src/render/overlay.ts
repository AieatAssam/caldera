// Game overlays as voxel cubes in the mesher's 12-byte vertex format: order ghosts, tool previews, machines, pipes,
// the safe-point beacon, survey overlays, and picking of the voxel under the cursor.
import { Mat, PROPS } from '../sim/materials';
import type { World } from '../sim/world';
import type { Game } from '../game/game';
import type { Level } from '../game/level';
import type { OrderKind } from '../game/orders';
import type { MachineKind } from '../game/machines';
import { DX, DZ, type Terrain } from '../game/terrain';
import type { Ray } from './camera';
import { CORNERS, TRI, VERTEX_BYTES } from './geometry';

type Rgba = readonly [number, number, number, number];
export interface Cube {
  x: number;
  y: number;
  z: number;
  rgba: Rgba;
  emissive: number; // 0..255, same as the mesher
}

export type OrderColourKind = Exclude<OrderKind, 'evacuate'>;

const IDLE: Rgba = [238, 236, 226, 255];
const WORKING: Rgba = [255, 176, 44, 255];
const CARRYING: Rgba = [125, 90, 58, 255];
const EVACUATING: Rgba = [60, 220, 230, 255];
const SKIN: Rgba = [224, 172, 130, 255];
const BEACON: Rgba = EVACUATING;
const FLOW: Rgba = [255, 140, 30, 150];
const CURSOR: Rgba = [255, 255, 255, 110];
const GHOST: Record<OrderKind, Rgba> = {
  evacuate: EVACUATING,
  trench: [255, 92, 40, 140],
  berm: [96, 210, 100, 140],
  dam: [96, 210, 100, 140],
  road: [240, 230, 150, 140],
  charge: [230, 60, 200, 150],
  pump: [70, 150, 230, 140],
  clear: [30, 110, 50, 140],
};
const FUSE_LIT: Rgba = [255, 70, 220, 230];
const TINTS: readonly Rgba[] = [
  [70, 120, 200, 70],
  [70, 170, 150, 70],
  [190, 200, 90, 70],
  [220, 140, 70, 70],
  [200, 80, 80, 70],
];
const BAND_LEVELS = 3; // elevation tint changes colour every 3 height levels
const MACHINE_BODY: Rgba = [242, 196, 40, 255]; // safety yellow
const PIPE: Rgba = [58, 60, 64, 255];
const ROAD: Rgba = [226, 222, 198, 90];

// Each machine is a yellow body cell with a dark cab cell on top, plus one attachment cube on a neighbouring
// column (dx, dz) at height dy. The cab and attachment colour is what tells the kinds apart.
const MACHINE_LOOK: Record<MachineKind, { cab: Rgba; dx: number; dz: number; dy: number }> = {
  excavator: { cab: [38, 52, 72, 255], dx: 1, dz: 0, dy: 1 },
  bulldozer: { cab: [92, 58, 22, 255], dx: 0, dz: 1, dy: 0 },
  drill: { cab: [70, 40, 96, 255], dx: -1, dz: 0, dy: 1 },
  pump: { cab: [24, 84, 74, 255], dx: 0, dz: -1, dy: 0 },
};

// Every cube is six faces; a vertex is position bytes, face index, rgba, emissive, padding.
export function cubeBytes(cubes: readonly Cube[]): Uint8Array {
  const out = new Uint8Array(cubes.length * 6 * 6 * VERTEX_BYTES);
  let o = 0;
  for (const c of cubes)
    for (let f = 0; f < 6; f++)
      for (const k of TRI) {
        const p = k * 3;
        out[o] = c.x + CORNERS[f][p];
        out[o + 1] = c.y + CORNERS[f][p + 1];
        out[o + 2] = c.z + CORNERS[f][p + 2];
        out[o + 3] = f;
        out[o + 4] = c.rgba[0];
        out[o + 5] = c.rgba[1];
        out[o + 6] = c.rgba[2];
        out[o + 7] = c.rgba[3];
        out[o + 8] = c.emissive;
        o += VERTEX_BYTES;
      }
  return out;
}

// Concatenates byte blocks so one upload call draws them all.
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// Living, not-evacuated villagers as cube markers: a body cube and a head cube stacked on the surface. Superseded by
// villagerBytes (people.ts) once main.ts draws that; kept so the current main.ts still compiles and shows villagers.
export function villagerCubes(g: Game): Cube[] {
  const W = g.world.w;
  const out: Cube[] = [];
  for (const v of g.villagers) {
    if (!v.alive || v.evacuated) continue;
    const y = g.terrain.top[v.x + v.z * W];
    const body = v.evacuating ? EVACUATING : v.carrying > 0 ? CARRYING : v.task >= 0 ? WORKING : IDLE;
    out.push({ x: v.x, y, z: v.z, rgba: body, emissive: 0 });
    out.push({ x: v.x, y: y + 1, z: v.z, rgba: SKIN, emissive: 0 });
  }
  return out;
}

// Greyed-out paint for a machine with no fuel: its luminance, dimmed.
function greyed(c: Rgba): Rgba {
  const lum = Math.round((0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) * 0.7);
  return [lum, lum, lum, c[3]];
}

// Hired, living machines: a two-cell yellow body with its cab on top and one attachment cube beside it. Out of fuel
// they are greyed. Destroyed machines draw nothing.
export function machineCubes(g: Game): Cube[] {
  const { terrain: t, world: w } = g;
  const W = w.w;
  const out: Cube[] = [];
  for (const m of g.fleet.machines) {
    if (!m.alive) continue;
    const look = MACHINE_LOOK[m.kind];
    const paint = (c: Rgba): Rgba => (m.fuel <= 0 ? greyed(c) : c);
    const y = t.top[m.x + m.z * W];
    out.push({ x: m.x, y, z: m.z, rgba: paint(MACHINE_BODY), emissive: 0 });
    out.push({ x: m.x, y: y + 1, z: m.z, rgba: paint(look.cab), emissive: 0 });
    const ax = m.x + look.dx;
    const az = m.z + look.dz;
    if (ax < 0 || az < 0 || ax >= W || az >= w.d) continue;
    const nb = ax + az * W;
    if (t.topMat[nb] === Mat.WATER) continue;
    out.push({ x: ax, y: t.top[nb] + look.dy, z: az, rgba: paint(look.cab), emissive: 0 });
  }
  return out;
}

// Dark pipe cubes at ground level on every column a pump order has laid.
export function pipeCubes(g: Game): Cube[] {
  const W = g.world.w;
  const out: Cube[] = [];
  for (const o of g.orders.orders)
    if (o.kind === 'pump' && o.status !== 'cancelled')
      for (const c of o.pipe) out.push({ x: c % W, y: g.terrain.top[c], z: Math.floor(c / W), rgba: PIPE, emissive: 0 });
  return out;
}

// Flat pale tint on every finished road column.
export function roadCubes(g: Game): Cube[] {
  const W = g.world.w;
  const out: Cube[] = [];
  g.orders.road.forEach((on, c) => {
    if (on) out.push({ x: c % W, y: g.terrain.top[c], z: Math.floor(c / W), rgba: ROAD, emissive: 0 });
  });
  return out;
}

// Ghosts for every open order's unfinished tasks. Fill tasks sit one cell under their target so they show above
// the ground; dig tasks sit in the air on the surface, since their target is below it.
export function ghostCubes(g: Game, timeSec: number): Cube[] {
  const { terrain: t } = g;
  const W = g.world.w;
  const out: Cube[] = [];
  for (const o of g.orders.orders) {
    if (o.status !== 'open') continue;
    for (const tk of o.tasks) {
      if (tk.done) continue;
      const top = t.top[tk.col];
      const x = tk.col % W;
      const z = Math.floor(tk.col / W);
      if (o.kind === 'charge') {
        if (o.fuse > 0) {
          const pulse = Math.round(127 + 128 * Math.sin(timeSec * 12));
          out.push({ x, y: top, z, rgba: FUSE_LIT, emissive: pulse });
        } else out.push({ x, y: top, z, rgba: GHOST.charge, emissive: 0 });
        continue;
      }
      const y = top < tk.targetTop ? tk.targetTop - 1 : top;
      out.push({ x, y, z, rgba: GHOST[o.kind], emissive: 0 });
    }
  }
  return out;
}

// Tool preview for the columns of a line being dragged: the ghost colour, more transparent, on the surface.
export function previewCubes(t: Terrain, kind: OrderColourKind, cols: readonly number[]): Cube[] {
  const W = t.world.w;
  const [r, g, b] = GHOST[kind];
  return cols.map((c): Cube => ({ x: c % W, y: t.top[c], z: Math.floor(c / W), rgba: [r, g, b, 70], emissive: 0 }));
}

export function cursorCubes(t: Terrain, col: number): Cube[] {
  const W = t.world.w;
  return [{ x: col % W, y: t.top[col], z: Math.floor(col / W), rgba: CURSOR, emissive: 0 }];
}

// Three-high emissive column on the safe point.
export function beaconCubes(level: Level, t: Terrain): Cube[] {
  const W = t.world.w;
  const col = level.safe.x + level.safe.z * W;
  const y = t.top[col];
  return [0, 1, 2].map((k) => ({ x: level.safe.x, y: y + k, z: level.safe.z, rgba: BEACON, emissive: 255 }));
}

// Translucent tint on every land column, banded by height.
export function elevationCubes(t: Terrain): Cube[] {
  const W = t.world.w;
  const out: Cube[] = [];
  for (let c = 0; c < t.top.length; c++) {
    if (t.topMat[c] === Mat.WATER) continue;
    const band = Math.floor(t.top[c] / BAND_LEVELS);
    out.push({ x: c % W, y: t.top[c], z: Math.floor(c / W), rgba: TINTS[band % TINTS.length], emissive: 0 });
  }
  return out;
}

function neighbours(t: Terrain, c: number): number[] {
  const W = t.world.w;
  const D = t.world.d;
  const x = c % W;
  const z = Math.floor(c / W);
  const out: number[] = [];
  for (let k = 0; k < 4; k++) {
    const nx = x + DX[k];
    const nz = z + DZ[k];
    if (nx >= 0 && nz >= 0 && nx < W && nz < D) out.push(nx + nz * W);
  }
  return out;
}

// The steepest neighbour that is lower, or an equal-height sea cell; -1 if none.
function steepestStep(t: Terrain, c: number): number {
  let best = -1;
  for (const n of neighbours(t, c)) {
    const sea = t.topMat[n] === Mat.WATER;
    const qualifies = t.top[n] < t.top[c] || (t.top[n] === t.top[c] && sea);
    if (qualifies && (best < 0 || t.top[n] < t.top[best])) best = n;
  }
  return best;
}

// Breadth-first search over the flat plateau around c for the nearest cell that can step down. Returns the cells
// from c's neighbour to that cell, or null if the plateau is a pit.
function plateauRoute(t: Terrain, c: number): number[] | null {
  const h = t.top[c];
  const parent = new Map<number, number>([[c, -1]]);
  const queue = [c];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (steepestStep(t, cur) >= 0) {
      const route: number[] = [];
      for (let k = cur; k !== c; k = parent.get(k) ?? c) route.unshift(k);
      return route;
    }
    for (const n of neighbours(t, cur)) {
      if (parent.has(n) || t.top[n] !== h || t.topMat[n] === Mat.WATER) continue;
      parent.set(n, cur);
      queue.push(n);
    }
  }
  return null;
}

// Steepest-descent path over the heightmap from a column (grid index), stopping at the sea or a pit.
// Heights never increase along it: flat stretches are crossed by the shortest route to a way down.
export function flowColumns(t: Terrain, start: number): number[] {
  const path = [start];
  let cur = start;
  while (t.topMat[cur] !== Mat.WATER) {
    const down = steepestStep(t, cur);
    if (down >= 0) {
      path.push(down);
      cur = down;
      continue;
    }
    const route = plateauRoute(t, cur);
    if (!route) break;
    path.push(...route);
    cur = route[route.length - 1];
  }
  return path;
}

export function flowCubes(level: Level, t: Terrain): Cube[] {
  const W = t.world.w;
  const out: Cube[] = [];
  for (const v of level.vents)
    for (const c of flowColumns(t, v.x + v.z * W))
      out.push({ x: c % W, y: t.top[c], z: Math.floor(c / W), rgba: FLOW, emissive: 60 });
  return out;
}

// First solid (non-air, non-gas) voxel the ray meets, or null. Clips the ray to the world box, then walks the grid.
export function pickColumn(w: World, ray: Ray): { x: number; y: number; z: number } | null {
  const o = ray.origin;
  const d = ray.dir;
  const size = [w.w, w.h, w.d];
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) {
      if (o[k] < 0 || o[k] > size[k]) return null;
      continue;
    }
    let a = -o[k] / d[k];
    let b = (size[k] - o[k]) / d[k];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  const entry = [0, 1, 2].map((k) => o[k] + d[k] * t0);
  const cell = [0, 1, 2].map((k) => Math.min(size[k] - 1, Math.max(0, Math.floor(entry[k]))));
  const step = d.map((v) => (v > 0 ? 1 : -1));
  const tDelta = d.map((v) => (Math.abs(v) < 1e-12 ? Infinity : Math.abs(1 / v)));
  const tMax = [0, 1, 2].map((k) => {
    if (Math.abs(d[k]) < 1e-12) return Infinity;
    const boundary = step[k] > 0 ? cell[k] + 1 : cell[k];
    return (boundary - o[k]) / d[k];
  });
  for (;;) {
    const [x, y, z] = cell;
    const m = w.cells[w.idx(x, y, z)];
    if (m !== Mat.AIR && PROPS[m].phase !== 'gas') return { x, y, z };
    const k = tMax[0] <= tMax[1] && tMax[0] <= tMax[2] ? 0 : tMax[1] <= tMax[2] ? 1 : 2;
    if (tMax[k] > t1) return null;
    cell[k] += step[k];
    if (cell[k] < 0 || cell[k] >= size[k]) return null;
    tMax[k] += tDelta[k];
  }
}
