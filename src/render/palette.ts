import { Mat } from '../sim/materials';
import { LAVA_CRUST, LEAF_BURN_TICKS, OIL_BURN_TICKS, WOOD_BURN_TICKS } from '../sim/reactions';

// RGBA 0..255 per material id, same order as Mat.
export const COLOR: readonly [number, number, number, number][] = [
  [0, 0, 0, 0], // AIR
  [118, 126, 138, 255], // ROCK
  [125, 90, 58, 255], // SOIL
  [222, 201, 142, 255], // SAND
  [25, 120, 195, 150], // WATER
  [255, 104, 24, 255], // LAVA
  [240, 242, 246, 70], // STEAM
  [30, 22, 40, 255], // OBSIDIAN
  [88, 46, 26, 255], // WOOD
  [176, 176, 172, 255], // ASH
  [28, 22, 14, 220], // OIL
  [182, 206, 72, 50], // GAS
  [255, 150, 36, 120], // FIRE: translucent, so the flame billboards and smoke show through the block
  [142, 142, 142, 255], // GRAVEL
  [44, 114, 64, 255], // LEAF
  [66, 46, 30, 255], // MUD
  [214, 236, 248, 235], // ICE
  [150, 196, 52, 110], // FUMES
  [62, 44, 36, 255], // PDC: dark block-and-ash, glowing (EMISSIVE)
  [128, 108, 90, 190], // SURGE: grey-brown ash cloud
];

// Top face of exposed SOIL (see mesh.ts).
export const GRASS: readonly [number, number, number] = [108, 156, 78];
// LEAF lying on the ground (a wildfire level's dry grass): a thin straw-coloured slab, not a dark canopy cube.
export const DRY_GRASS: readonly [number, number, number, number] = [190, 160, 74, 255];
export const DRY_GRASS_HEIGHT = 0.3;

export const EMISSIVE: readonly number[] = COLOR.map((_, m) =>
  m === Mat.LAVA || m === Mat.FIRE ? 255 : m === Mat.PDC ? 170 : m === Mat.SURGE ? 50 : 0,
);

export function isTranslucent(mat: number): boolean {
  return COLOR[mat][3] < 255 && mat !== Mat.AIR;
}

// Drawn for any id that has no palette entry, so a bad id shows as magenta on screen instead of throwing.
const MISSING: readonly [number, number, number, number] = [255, 0, 255, 255];
export function colourOf(id: number): readonly [number, number, number, number] {
  return id >= 0 && id < COLOR.length ? COLOR[id] : MISSING;
}

// Lava cools with its age (the sim's lava meta, 0 at the vent up to LAVA_CRUST): white-yellow, yellow, orange, red-orange,
// red and the deep red of a crusting flow, in LAVA_STEPS bands. Each band carries a heat in its emissive byte, from 255
// down to 200: the shaders read it back (see webgl2.ts) to grow dark crust plates over glowing cracks as heat falls.
const LAVA_STEPS = 6;
export const LAVA_RAMP: readonly (readonly [number, number, number, number])[] = [
  [255, 205, 95, 255],
  [255, 158, 40, 255],
  [255, 112, 26, 255],
  [228, 62, 16, 255],
  [170, 34, 12, 255],
  [104, 20, 10, 255],
];
export const LAVA_EMISSIVE: readonly number[] = [255, 244, 233, 222, 211, 200];

export function lavaStep(meta: number): number {
  return Math.min(LAVA_STEPS - 1, Math.floor((meta * LAVA_STEPS) / LAVA_CRUST));
}

// Burning WOOD, OIL and LEAF (meta = ticks left) pass through three looks as the fuel is used up: bright orange glow,
// red embers, black charcoal. The emissive stays below the lava band (200+) so the shaders never read it as lava.
const BURN_STEPS = 3;
export const BURN_EMISSIVE: readonly number[] = [185, 170, 120];
const BURN_TICKS = new Uint8Array(256);
BURN_TICKS[Mat.WOOD] = WOOD_BURN_TICKS;
BURN_TICKS[Mat.OIL] = OIL_BURN_TICKS;
BURN_TICKS[Mat.LEAF] = LEAF_BURN_TICKS;
export const BURN_RGBA: Record<number, readonly (readonly [number, number, number, number])[]> = {
  [Mat.WOOD]: [
    [255, 122, 32, 255],
    [170, 52, 18, 255],
    [34, 24, 22, 255],
  ],
  [Mat.LEAF]: [
    [255, 138, 36, 255],
    [150, 40, 16, 255],
    [30, 22, 18, 255],
  ],
  [Mat.OIL]: [
    [255, 150, 40, 255],
    [140, 50, 20, 255],
    [24, 20, 18, 255],
  ],
};

// 0..BURN_STEPS-1 for a burning cell, from freshly lit to nearly burnt out; -1 for anything that is not burning.
export function burnStep(m: number, meta: number): number {
  const ticks = BURN_TICKS[m];
  if (ticks === 0 || meta === 0) return -1;
  return Math.max(0, Math.min(BURN_STEPS - 1, Math.floor((1 - meta / ticks) * BURN_STEPS)));
}

// Ground a fire has passed over is blackened: its colour keeps SCORCH_KEEP of itself and the rest turns charcoal.
export const SCORCH_KEEP = 0.2;
export const SCORCH_TO: readonly number[] = [36, 30, 28];
