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
import { box, CORNERS, Geometry, IDENTITY, TRI, VERTEX_BYTES } from './geometry';

type Rgba = readonly [number, number, number, number];
export interface Cube {
  x: number;
  y: number;
  z: number;
  rgba: Rgba;
  emissive: number; // 0..255, same as the mesher
}

export type OrderColourKind = Exclude<OrderKind, 'evacuate'>;

const EVACUATING: Rgba = [60, 220, 230, 255];
const BEACON: Rgba = EVACUATING;
const FLOW: Rgba = [255, 140, 30, 150];
const CURSOR: Rgba = [255, 255, 255, 110];
const GHOST: Record<OrderKind, Rgba> = {
  evacuate: EVACUATING,
  trench: [255, 110, 40, 225],
  berm: [120, 240, 110, 225],
  dam: [120, 240, 110, 225],
  road: [255, 240, 160, 225],
  charge: [240, 80, 220, 235],
  pump: [90, 170, 255, 225],
  clear: [240, 255, 200, 225],
  shelter: [200, 170, 255, 230],
  'keep-clear': [255, 214, 64, 225],
};
// A keep-clear zone in force: a solid amber border and a faint checkered fill, flat on the ground.
const ZONE_EDGE: Rgba = [255, 214, 64, 150];
const ZONE_FILL: Rgba = [255, 214, 64, 45];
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
const TRACK: Rgba = [40, 40, 44, 255];
const SHADOW: Rgba = [24, 24, 24, 255];
const ROAD: Rgba = [226, 222, 198, 90];

// Each machine points its attachment (arm, blade, mast, outlet) along (dx, dz); the cab colour tells the kinds apart.
const MACHINE_LOOK: Record<MachineKind, { cab: Rgba; dx: number; dz: number }> = {
  excavator: { cab: [38, 52, 72, 255], dx: 1, dz: 0 },
  bulldozer: { cab: [92, 58, 22, 255], dx: 0, dz: 1 },
  drill: { cab: [70, 40, 96, 255], dx: -1, dz: 0 },
  pump: { cab: [24, 84, 74, 255], dx: 0, dz: -1 },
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

// Greyed-out paint for a machine with no fuel: its luminance, dimmed.
function greyed(c: Rgba): Rgba {
  const lum = Math.round((0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) * 0.7);
  return [lum, lum, lum, c[3]];
}

// Hired, living machines: a two-cell yellow body with its cab on top and one attachment cube beside it. Out of fuel
// they are greyed. Destroyed machines draw nothing.
// Boxes making up one machine, in world units: lo and hi corners, and a colour.
export interface Box {
  lo: [number, number, number];
  hi: [number, number, number];
  rgba: Rgba;
}

// The machine's silhouette as boxes. The frame runs along the attachment direction (dx, dz): a is along it, c across
// it, h up from the ground at the machine's cell. Living machines only; out of fuel they are greyed.
export function machineBoxes(g: Game): Box[] {
  const { terrain: t, world: w } = g;
  const W = w.w;
  const out: Box[] = [];
  for (const m of g.fleet.machines) {
    if (!m.alive) continue;
    const look = MACHINE_LOOK[m.kind];
    const paint = (c: Rgba): Rgba => (m.fuel <= 0 ? greyed(c) : c);
    const y0 = t.top[m.x + m.z * W];
    const cx = m.x + 0.5;
    const cz = m.z + 0.5;
    // Points of the frame in world x and z: forward (dx, dz), side (-dz, dx).
    const at = (a: number, c: number): [number, number] => [cx + look.dx * a - look.dz * c, cz + look.dz * a + look.dx * c];
    const part = (a0: number, a1: number, c0: number, c1: number, h0: number, h1: number, rgba: Rgba, greys = true): void => {
      const [x0, z0] = at(a0, c0);
      const [x1, z1] = at(a1, c1);
      out.push({
        lo: [Math.min(x0, x1), y0 + h0, Math.min(z0, z1)],
        hi: [Math.max(x0, x1), y0 + h1, Math.max(z0, z1)],
        rgba: greys ? paint(rgba) : rgba,
      });
    };
    part(-0.55, 0.55, -0.55, 0.55, 0, 0.02, SHADOW, false); // ground shadow, a dark outline around the footprint
    part(-0.42, 0.42, -0.42, 0.42, 0, 0.22, TRACK);
    part(-0.3, 0.3, -0.3, 0.3, 0.22, 0.6, MACHINE_BODY);
    if (m.kind === 'excavator') {
      part(-0.3, 0.0, -0.28, 0.28, 0.6, 1.0, look.cab); // cab
      part(0.05, 1.0, -0.07, 0.07, 0.8, 1.0, MACHINE_BODY); // boom
      part(0.85, 1.0, -0.07, 0.07, 0.15, 1.0, MACHINE_BODY); // stick
      part(0.8, 1.05, -0.14, 0.14, 0.0, 0.22, look.cab); // bucket
    } else if (m.kind === 'bulldozer') {
      part(-0.3, 0.0, -0.28, 0.28, 0.6, 1.0, look.cab); // cab
      part(0.38, 0.47, -0.46, 0.46, 0.22, 0.62, look.cab); // blade
    } else if (m.kind === 'drill') {
      part(-0.3, 0.3, -0.3, 0.3, 0.6, 0.7, look.cab); // head
      part(-0.45, -0.32, -0.12, 0.12, 0.22, 2.0, look.cab); // mast
    } else {
      part(-0.2, 0.2, -0.42, 0.42, 0.6, 0.95, look.cab); // pump drum
      part(0.3, 0.55, -0.08, 0.08, 0.3, 0.5, PIPE); // outlet
    }
  }
  return out;
}

export function machineBytes(g: Game): Uint8Array {
  const geo = new Geometry();
  for (const b of machineBoxes(g)) box(geo, b.lo, b.hi, IDENTITY, b.rgba);
  return geo.bytes();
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
    if (o.kind === 'keep-clear' && o.status === 'done') {
      out.push(...zoneCubes(t, o.x, o.z, o.x1, o.z1));
      continue;
    }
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

// One keep-clear rectangle: border columns in the edge colour, inner columns checkered (hatched) in the fill colour.
export function zoneCubes(t: Terrain, x0: number, z0: number, x1: number, z1: number): Cube[] {
  const W = t.world.w;
  const [xa, xb] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [za, zb] = [Math.min(z0, z1), Math.max(z0, z1)];
  const out: Cube[] = [];
  for (let z = za; z <= zb; z++)
    for (let x = xa; x <= xb; x++) {
      const edge = x === xa || x === xb || z === za || z === zb;
      if (!edge && (x + z) % 2 === 1) continue;
      out.push({ x, y: t.top[x + z * W], z, rgba: edge ? ZONE_EDGE : ZONE_FILL, emissive: 0 });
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

// Survey markers: a short emissive column on the main vent and on the second vent (the same style), and a lower one on
// the fumarole in the village street. Labels are drawn by the HUD over these columns.
const VENT_MARK: Rgba = [255, 60, 40, 255];
const FUMAROLE_MARK: Rgba = [150, 196, 52, 255];
export function markerCubes(level: Level, t: Terrain): Cube[] {
  const W = t.world.w;
  const column = (x: number, z: number, rgba: Rgba, height: number): Cube[] => {
    const y = t.top[x + z * W];
    return Array.from({ length: height }, (_, k) => ({ x, y: y + k, z, rgba, emissive: 255 }));
  };
  const out = level.vents.flatMap((v) => column(v.x, v.z, VENT_MARK, 3));
  if (level.fumarole) out.push(...column(level.fumarole.x, level.fumarole.z, FUMAROLE_MARK, 2));
  return out;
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
