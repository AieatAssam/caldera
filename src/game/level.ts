import type { World } from '../sim/world';

export interface Vent {
  x: number;
  y: number;
  z: number;
  rate: number; // probability per eruption tick of emitting one LAVA cell
}

export interface BuildingDef {
  x: number;
  z: number;
  w: number;
  d: number;
  value: number;
  residents: number;
}

export type Biome = 'jungle' | 'glacier' | 'desert' | 'farmland';
export type Hazard = 'lava' | 'lahar' | 'flood' | 'ashfall' | 'wildfire' | 'gas';
export type Modifier = 'secondVent' | 'quake' | 'rain' | 'night';

export interface LevelOptions {
  biome?: Biome;
  hazards?: Hazard[];
  modifiers?: Modifier[];
}

// A walled lake uphill of the village. The dam cells are the wall segment facing the village; they are blown at
// burstTick (eruption ticks). burstTick -1 means the reservoir never bursts. The basin box holds the lake water.
export interface Reservoir {
  dam: { x: number; y: number; z: number }[];
  basin: { x0: number; z0: number; x1: number; z1: number }; // inclusive columns
  burstTick: number;
}

export interface Level {
  seed: number;
  world: World;
  vents: Vent[];
  buildings: BuildingDef[];
  safe: { x: number; z: number };
  prepTicks: number;
  eruptionTicks: number;
  budget: number;
  // Variation metadata. Hand-built levels may leave these out: the defaults are jungle, ['lava'] and no modifiers.
  biome?: Biome;
  hazards?: Hazard[];
  modifiers?: Modifier[];
  reservoir?: Reservoir;
  quakeTick?: number; // eruption tick of the quake, when the 'quake' modifier is on
}
