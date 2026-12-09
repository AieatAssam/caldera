import { groundUnder, lineCols, planOrder, DIG_TICKS, type OrderSpec } from './orders';
import type { Game } from './game';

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

interface Score {
  villagersSaved: number;
  casualties: number;
  buildingValue: number;
  unspent: number;
  total: number;
}

// total = 100 per living villager + standing building value + unspent budget - 150 per casualty.
// The unspent term is 0 for a lost game: no reward for not trying.
export function scoreOf(g: Game): Score {
  const villagersSaved = g.alive;
  const casualties = g.dead;
  const buildingValue = g.buildingValueStanding;
  const unspent = g.saved && g.budget > 0 ? g.budget - g.spent : 0;
  const total = villagersSaved * 100 + buildingValue + unspent - casualties * 150;
  return { villagersSaved, casualties, buildingValue, unspent, total };
}

// Upfront cost estimate for a spec against the current terrain: -1 when add() would reject it. Does not mutate g.
// Dig cells are the vegetation on task columns plus the layers above target on diggable columns (dams never dig into
// the ground); fill cells are the layers below target.
// Spoil that a trench throws out is placed later, so the estimate leaves out its placement cost.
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
  let fill = 0;
  plan.cols.forEach((col, k) => {
    // Vegetation on the column is cut first (see OrderBook.modeOf), then the column is worked from the ground.
    const ground = groundUnder(g, col);
    dig += g.terrain.top[col] - ground;
    const d = ground - plan.targets[k];
    if (d > 0 && spec.kind !== 'dam' && DIG_TICKS[g.terrain.topMat[col]] !== undefined) dig += d;
    else if (d < 0) fill -= d;
  });
  return dig * COSTS.wageDig + fill * COSTS.wagePlace;
}
