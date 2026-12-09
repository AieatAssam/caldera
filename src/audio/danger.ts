import { Mat } from '../sim/materials';

// The parts of Game that danger reads. Game satisfies this structurally (tests/audio.test.ts checks it).
export interface DangerView {
  level: { hazards?: readonly string[] };
  terrain: { topMat: Uint8Array; top: Int16Array };
  world: {
    w: number;
    h: number;
    tick: number;
    cells: Uint8Array;
    meta: Uint8Array;
    idx(x: number, y: number, z: number): number;
  };
  buildings: readonly { def: { x: number; z: number }; cells: Int32Array; wet: number; destroyed: boolean }[];
  villagers: readonly { x: number; z: number; alive: boolean; evacuated: boolean }[];
}

const SAMPLE_EVERY = 10; // ticks between full scans
const NEAR = 3; // cells: a front this close is full danger
const FAR = 30; // cells: a front this far away contributes nothing
const GAS_HEIGHT = 3; // cells above the terrain top searched for flames and fumes

interface Cached {
  tick: number;
  value: number;
  wetAtStart: Uint8Array; // 1 where a column was already water when first sampled (sea, pond, reservoir)
}

const cache = new WeakMap<object, Cached>();

// Gas is never a column top (Terrain.scan skips gas), so flames and fumes are searched above the top.
// Burning wood or leaves show as a solid top with meta > 0 at top - 1.
function isHazardColumn(g: DangerView, col: number, wetAtStart: Uint8Array, flood: boolean): boolean {
  const m = g.terrain.topMat[col];
  if (m === Mat.LAVA || m === Mat.MUD) return true;
  if (flood && m === Mat.WATER && wetAtStart[col] === 0) return true;
  const x = col % g.world.w;
  const z = (col - x) / g.world.w;
  const top = g.terrain.top[col];
  for (let y = top; y < Math.min(g.world.h, top + GAS_HEIGHT); y++) {
    const c = g.world.cells[g.world.idx(x, y, z)];
    if (c === Mat.FIRE || c === Mat.FUMES) return true;
  }
  if (top > 0) {
    const below = g.world.idx(x, top - 1, z);
    const b = g.world.cells[below];
    if (b === Mat.FIRE || ((b === Mat.WOOD || b === Mat.LEAF) && g.world.meta[below] > 0)) return true;
  }
  return false;
}

function burning(g: DangerView, b: DangerView['buildings'][number]): boolean {
  for (const i of b.cells) {
    const m = g.world.cells[i];
    if (m === Mat.FIRE || (m === Mat.WOOD && g.world.meta[i] > 0)) return true;
  }
  return false;
}

function snapshotWater(top: Uint8Array): Uint8Array {
  const out = new Uint8Array(top.length);
  for (let i = 0; i < top.length; i++) out[i] = top[i] === Mat.WATER ? 1 : 0;
  return out;
}

// 0 = no front near anything worth protecting, 1 = a building is burning or flooded, or a front is at NEAR cells.
// Cost: a sample scans every column (w * h reads at most GAS_HEIGHT + 2 cells each) and then measures each hazard
// column against each target (standing huts, living non-safe villagers) with squared distances. Between samples the
// cached value is returned in O(1). A rewound tick (a retry or reset) forces a fresh sample.
// Water only counts as a front on levels with a flood hazard, and only where it appeared after the first sample,
// so sea, pond and reservoir water never read as danger.
export function dangerOf(game: DangerView): number {
  const tick = game.world.tick;
  const hit = cache.get(game.terrain);
  if (hit && tick >= hit.tick && tick - hit.tick < SAMPLE_EVERY) return hit.value;
  const wetAtStart = hit && tick >= hit.tick ? hit.wetAtStart : snapshotWater(game.terrain.topMat);
  const value = sample(game, wetAtStart);
  cache.set(game.terrain, { tick, value, wetAtStart });
  return value;
}

function sample(g: DangerView, wetAtStart: Uint8Array): number {
  const flood = g.level.hazards?.includes('flood') ?? false;
  const hazards: number[] = [];
  for (let col = 0; col < g.terrain.topMat.length; col++) {
    if (isHazardColumn(g, col, wetAtStart, flood)) hazards.push(col);
  }
  const targets: { x: number; z: number }[] = [];
  for (const b of g.buildings) {
    if (b.destroyed) continue;
    if (b.wet > 0 || burning(g, b)) return 1;
    targets.push(b.def);
  }
  for (const v of g.villagers) if (v.alive && !v.evacuated) targets.push(v);
  let best = 0;
  for (const t of targets) {
    for (const h of hazards) {
      const hx = h % g.world.w;
      const hz = (h - hx) / g.world.w;
      const d2 = (hx - t.x) ** 2 + (hz - t.z) ** 2;
      if (d2 <= NEAR * NEAR) return 1;
      if (d2 < FAR * FAR) best = Math.max(best, (FAR - Math.sqrt(d2)) / (FAR - NEAR));
    }
  }
  return best;
}
