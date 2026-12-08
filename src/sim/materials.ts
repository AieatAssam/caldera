export const Mat = {
  AIR: 0,
  ROCK: 1,
  SOIL: 2,
  SAND: 3,
  WATER: 4,
  LAVA: 5,
  STEAM: 6,
  OBSIDIAN: 7,
  WOOD: 8,
  ASH: 9,
  OIL: 10,
  GAS: 11,
  FIRE: 12,
  GRAVEL: 13,
} as const;

export type MatId = (typeof Mat)[keyof typeof Mat];

export const PROPS: readonly {
  name: string;
  phase: 'empty' | 'static' | 'powder' | 'liquid' | 'gas';
  density: number;
  flammable: boolean;
  structural: boolean;
  viscosity: number;
}[] = [
  { name: 'air', phase: 'empty', density: 0, flammable: false, structural: false, viscosity: 1 },
  { name: 'rock', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  { name: 'soil', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  { name: 'sand', phase: 'powder', density: 15, flammable: false, structural: false, viscosity: 1 },
  { name: 'water', phase: 'liquid', density: 10, flammable: false, structural: false, viscosity: 1 },
  { name: 'lava', phase: 'liquid', density: 20, flammable: false, structural: false, viscosity: 6 },
  { name: 'steam', phase: 'gas', density: 2, flammable: false, structural: false, viscosity: 1 },
  { name: 'obsidian', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  { name: 'wood', phase: 'static', density: 100, flammable: true, structural: true, viscosity: 1 },
  { name: 'ash', phase: 'powder', density: 12, flammable: false, structural: false, viscosity: 1 },
  { name: 'oil', phase: 'liquid', density: 8, flammable: true, structural: false, viscosity: 2 },
  { name: 'gas', phase: 'gas', density: 1, flammable: true, structural: false, viscosity: 1 },
  { name: 'fire', phase: 'gas', density: 1, flammable: false, structural: false, viscosity: 1 },
  { name: 'gravel', phase: 'powder', density: 18, flammable: false, structural: false, viscosity: 1 },
];
