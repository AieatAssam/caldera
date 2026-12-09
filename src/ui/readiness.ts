// What still stands between the player and the eruption: the Ready check, the work rate behind order ETAs, and the
// reason a stalled order has stopped. Reads only the order book and villager fields that exist today.
import type { Game } from '../game/game';
import type { Order } from '../game/orders';

const TICKS_PER_SECOND = 30;

export interface Readiness {
  unfinished: number; // orders still open
  enRoute: number; // evacuees alive and not yet at the safe point
  ready: boolean;
  summary: string; // one line: "2 orders unfinished · 3 villagers not yet safe"
}

export function readinessOf(game: Game): Readiness {
  const unfinished = game.orders.orders.filter((o) => o.status === 'open').length;
  const enRoute = game.villagers.filter((v) => v.alive && v.evacuating && !v.evacuated).length;
  const parts: string[] = [];
  if (unfinished > 0) parts.push(`${unfinished} ${unfinished === 1 ? 'order' : 'orders'} unfinished`);
  if (enRoute > 0) parts.push(`${enRoute} ${enRoute === 1 ? 'villager' : 'villagers'} not yet safe`);
  return { unfinished, enRoute, ready: parts.length === 0, summary: parts.join(' · ') };
}

// Tasks done across all orders, sampled as the sim runs. The rate is over the last window of ticks.
export class WorkRate {
  private readonly samples: { tick: number; done: number }[] = [];
  private readonly windowTicks: number;

  constructor(windowTicks: number) {
    this.windowTicks = windowTicks;
  }

  record(tick: number, done: number): void {
    const last = this.samples[this.samples.length - 1];
    if (last && tick - last.tick < TICKS_PER_SECOND / 5) return;
    this.samples.push({ tick, done });
    while (this.samples.length > 2 && tick - this.samples[0].tick > this.windowTicks) this.samples.shift();
  }

  // Tasks completed per tick over the window; 0 until two samples exist.
  perTick(): number {
    if (this.samples.length < 2) return 0;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const dt = last.tick - first.tick;
    return dt > 0 ? Math.max(0, (last.done - first.done) / dt) : 0;
  }
}

// Remaining tasks of an order, or -1 for orders with no task list (charges, evacuation).
export function remainingTasks(o: Order): number {
  if (o.tasks.length === 0) return -1;
  return o.tasks.filter((t) => !t.done).length;
}

// "ETA 12 s" from the work rate, or "no progress yet" while the rate is zero.
export function etaText(remaining: number, perTick: number): string {
  if (perTick <= 0) return 'no progress yet';
  return `ETA ${Math.max(1, Math.ceil(remaining / perTick / TICKS_PER_SECOND))} s`;
}

// Why an open order with unfinished tasks is not moving, from what the order book shows; null when a crew can reach it.
export function stopReason(o: Order, aliveVillagers: number): string | null {
  if (o.status !== 'open' || o.kind === 'charge' || o.kind === 'pump') return null;
  if (remainingTasks(o) <= 0) return null;
  if (aliveVillagers === 0) return 'stopped: no villagers left to work it';
  if (o.tasks.every((t) => t.done || t.claimedBy < 0)) return 'stopped: no crew has claimed it';
  return null;
}
