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

export interface Level {
  seed: number;
  world: World;
  vents: Vent[];
  buildings: BuildingDef[];
  safe: { x: number; z: number };
  prepTicks: number;
  eruptionTicks: number;
  budget: number;
}
