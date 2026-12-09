import { Mat } from '../sim/materials';

// RGBA 0..255 per material id, same order as Mat.
export const COLOR: readonly [number, number, number, number][] = [
  [0, 0, 0, 0], // AIR
  [118, 126, 138, 255], // ROCK
  [125, 90, 58, 255], // SOIL
  [222, 201, 142, 255], // SAND
  [40, 110, 210, 150], // WATER
  [255, 104, 24, 255], // LAVA
  [240, 242, 246, 70], // STEAM
  [30, 22, 40, 255], // OBSIDIAN
  [88, 46, 26, 255], // WOOD
  [176, 176, 172, 255], // ASH
  [28, 22, 14, 220], // OIL
  [182, 206, 72, 50], // GAS
  [255, 176, 44, 200], // FIRE
  [142, 142, 142, 255], // GRAVEL
  [34, 92, 36, 255], // LEAF
  [66, 46, 30, 255], // MUD
  [214, 236, 248, 235], // ICE
  [150, 196, 52, 110], // FUMES
  [62, 44, 36, 255], // PDC: dark block-and-ash, glowing (EMISSIVE)
  [128, 108, 90, 190], // SURGE: grey-brown ash cloud
];

// Top face of exposed SOIL (see mesh.ts).
export const GRASS: readonly [number, number, number] = [96, 140, 64];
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
