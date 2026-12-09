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
  LEAF: 14,
  MUD: 15,
  ICE: 16,
  FUMES: 17,
  PDC: 18,
  SURGE: 19,
} as const;

export const PROPS: readonly {
  name: string;
  phase: 'empty' | 'static' | 'powder' | 'liquid' | 'gas';
  density: number;
  flammable: boolean;
  structural: boolean;
  viscosity: number;
  stiff?: boolean; // liquid that never slides sideways off its own kind (mounds at slope 1)
  sinks?: boolean; // gas that falls and spreads like a liquid instead of rising
}[] = [
  { name: 'air', phase: 'empty', density: 0, flammable: false, structural: false, viscosity: 1 },
  { name: 'rock', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  { name: 'soil', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  { name: 'sand', phase: 'powder', density: 15, flammable: false, structural: false, viscosity: 1 },
  { name: 'water', phase: 'liquid', density: 10, flammable: false, structural: false, viscosity: 1 },
  { name: 'lava', phase: 'liquid', density: 20, flammable: false, structural: false, viscosity: 6, stiff: true },
  { name: 'steam', phase: 'gas', density: 2, flammable: false, structural: false, viscosity: 1 },
  { name: 'obsidian', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  { name: 'wood', phase: 'static', density: 100, flammable: true, structural: true, viscosity: 1 },
  { name: 'ash', phase: 'powder', density: 12, flammable: false, structural: false, viscosity: 1 },
  { name: 'oil', phase: 'liquid', density: 8, flammable: true, structural: false, viscosity: 2 },
  { name: 'gas', phase: 'gas', density: 1, flammable: true, structural: false, viscosity: 1 },
  { name: 'fire', phase: 'gas', density: 1, flammable: false, structural: false, viscosity: 1 },
  { name: 'gravel', phase: 'powder', density: 18, flammable: false, structural: false, viscosity: 1 },
  { name: 'leaf', phase: 'static', density: 100, flammable: true, structural: true, viscosity: 1 },
  { name: 'mud', phase: 'liquid', density: 16, flammable: false, structural: false, viscosity: 3, stiff: true },
  { name: 'ice', phase: 'static', density: 100, flammable: false, structural: true, viscosity: 1 },
  // Density 0: displaces nothing, so it only moves into AIR (the spec's 0.5 does not fit the integer table).
  { name: 'fumes', phase: 'gas', density: 0, flammable: false, structural: false, viscosity: 1, sinks: true },
  // Pyroclastic density current deposit: hot block-and-ash that lies like powder; meta = heat ticks left, then ASH.
  { name: 'pdc', phase: 'powder', density: 14, flammable: false, structural: false, viscosity: 1 },
  // Dilute surge / blast cloud: hot ash-laden gas that rises (co-PDC lift-off); meta = ticks left, then AIR.
  { name: 'surge', phase: 'gas', density: 1, flammable: false, structural: false, viscosity: 1 },
];

// Typed lookup tables for the hot loops (indexed by material id; 256 entries so any byte is safe).
const P_EMPTY = 0;
export const P_STATIC = 1;
export const P_POWDER = 2;
export const P_LIQUID = 3;
export const P_GAS = 4;
const PHASE_CODE = { empty: P_EMPTY, static: P_STATIC, powder: P_POWDER, liquid: P_LIQUID, gas: P_GAS } as const;
export const PHASE = new Uint8Array(256);
export const DENSITY = new Uint8Array(256);
export const VISCOSITY = new Uint8Array(256).fill(1);
export const STRUCTURAL = new Uint8Array(256);
export const STIFF = new Uint8Array(256);
export const SINKS = new Uint8Array(256);
PROPS.forEach((p, m) => {
  PHASE[m] = PHASE_CODE[p.phase];
  DENSITY[m] = p.density;
  VISCOSITY[m] = p.viscosity;
  STRUCTURAL[m] = p.structural ? 1 : 0;
  STIFF[m] = p.stiff ? 1 : 0;
  SINKS[m] = p.sinks ? 1 : 0;
});
