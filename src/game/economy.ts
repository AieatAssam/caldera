import { groundUnder, lineCols, planOrder, DIG_TICKS, type OrderSpec } from './orders';
import type { Game } from './game';
import { Mat } from '../sim/materials';
import { OBJECTIVE_BONUS, objectiveMet, type BonusObjective } from './records';

// Every cost is an integer number of budget units. Machine hire prices stay in MACHINES[kind].hire.
export const COSTS = {
  wageDig: 2,
  wagePlace: 1,
  wageHaulPerStep: 0,
  explosive: 60,
  fuelPerUnit: 1,
  pipePerColumn: 5,
} as const;

// Cheapest paid action: `broke` means the budget can no longer pay for even this.
export const CHEAPEST_ACTION = Math.min(
  COSTS.wageDig,
  COSTS.wagePlace,
  COSTS.explosive,
  COSTS.fuelPerUnit,
  COSTS.pipePerColumn,
);

export interface Score {
  villagersSaved: number;
  casualties: number;
  buildingValue: number;
  unspent: number;
  base: number; // the sum of the terms above
  objective: boolean; // the level's bonus objective was met
  bonus: number; // OBJECTIVE_BONUS of base, when the objective was met (0 otherwise)
  total: number;
}

// base = 100 per living villager + standing building value + unspent budget - 150 per casualty.
// The unspent term is 0 for a lost game: no reward for not trying. A met bonus objective adds OBJECTIVE_BONUS of base.
export function scoreOf(g: Game, objective?: BonusObjective): Score {
  const villagersSaved = g.alive;
  const casualties = g.dead;
  const buildingValue = g.buildingValueStanding;
  const unspent = g.saved && g.budget > 0 ? g.budget - g.spent : 0;
  const base = villagersSaved * 100 + buildingValue + unspent - casualties * 150;
  const met =
    objective !== undefined &&
    objectiveMet(objective, { dead: casualties, spent: g.spent, machinesHired: g.fleet.machines.length }, g.outcome, g);
  const bonus = met ? Math.round(Math.max(0, base) * OBJECTIVE_BONUS) : 0;
  return { villagersSaved, casualties, buildingValue, unspent, base, objective: met, bonus, total: base + bonus };
}

// Upfront cost estimate for a spec against the current terrain: -1 when add() would reject it. Does not mutate g.
// Dig cells are the vegetation on task columns plus the layers above target on diggable columns (dams never dig into
// the ground); fill cells are the layers below target.
// Every cut that is carried pays its dig wage and its placement wage when it starts (OrderBook.digCost; leaves vanish,
// so they pay the dig wage only). Fill that the cuts cannot supply is dug from a borrow pit, at the same price.
export function estimateCost(g: Game, spec: OrderSpec): number {
  if (spec.kind === 'evacuate') return g.phase === 'over' ? -1 : 0;
  const plan = planOrder(g, spec);
  if (!plan) return -1;
  if (spec.kind === 'charge') return COSTS.explosive;
  if (spec.kind === 'pump') {
    const W = g.world.w;
    const len = lineCols(spec.x0, spec.z0, plan.outlet % W, Math.floor(plan.outlet / W), W).length;
    return COSTS.pipePerColumn * len;
  }
  let dig = 0;
  let leaves = 0;
  let fill = 0;
  plan.cols.forEach((col, k) => {
    // Vegetation on the column is cut first (see OrderBook.modeOf), then the column is worked from the ground.
    const ground = groundUnder(g, col);
    const top = g.terrain.top[col];
    dig += top - ground;
    leaves += leafLayers(g, col, ground, top);
    const d = ground - plan.targets[k];
    if (d > 0 && spec.kind !== 'dam' && DIG_TICKS[g.terrain.topMat[col]] !== undefined) dig += d;
    else if (d < 0) fill -= d;
  });
  const carried = dig - leaves;
  const borrow = Math.max(0, fill - carried);
  return (dig + borrow) * COSTS.wageDig + (carried + borrow) * COSTS.wagePlace;
}

// LEAF cells in the column between from (inclusive) and to (exclusive).
function leafLayers(g: Game, col: number, from: number, to: number): number {
  const W = g.world.w;
  const x = col % W;
  const z = Math.floor(col / W);
  let n = 0;
  for (let y = from; y < to; y++) if (g.world.get(x, y, z) === Mat.LEAF) n++;
  return n;
}
