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
  [196, 190, 60, 45], // FUMES
];

// Top face of exposed SOIL (see mesh.ts).
export const GRASS: readonly [number, number, number] = [96, 140, 64];

export const EMISSIVE: readonly number[] = COLOR.map((_, m) =>
  m === Mat.LAVA || m === Mat.FIRE ? 255 : 0,
);

export function isTranslucent(mat: number): boolean {
  return COLOR[mat][3] < 255 && mat !== Mat.AIR;
}
