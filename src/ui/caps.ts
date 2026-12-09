// What the player may build in one run. Campaign and daily runs take their caps from the profile's loadout; the raw
// seed path takes everything (GameOptions defaults).
import type { GameOptions } from '../game/game';
import type { MachineKind } from '../game/machines';
import { loadoutOf, type Profile } from '../game/meta';

export interface Caps {
  walkMul: number;
  digMul: number;
  exposureMul: number;
  machines: readonly MachineKind[];
  surfaceChargeRadius: 1 | 2;
  drilledCharges: boolean;
  forecast: boolean;
}

export const OPEN_CAPS: Caps = {
  walkMul: 1,
  digMul: 1,
  exposureMul: 1,
  machines: ['excavator', 'bulldozer', 'drill', 'pump'],
  surfaceChargeRadius: 2,
  drilledCharges: true,
  forecast: true,
};

export function capsOf(p: Profile): Caps {
  const l = loadoutOf(p);
  return {
    walkMul: l.walkMul,
    digMul: l.digMul,
    exposureMul: l.exposureMul,
    machines: l.machines,
    surfaceChargeRadius: l.surfaceChargeRadius,
    drilledCharges: l.drilledCharges,
    forecast: l.forecast,
  };
}

export function gameOptionsOf(c: Caps): GameOptions {
  return {
    walkMul: c.walkMul,
    digMul: c.digMul,
    exposureMul: c.exposureMul,
    machines: c.machines,
    surfaceChargeRadius: c.surfaceChargeRadius,
    drilledCharges: c.drilledCharges,
  };
}
