import type { GameEventKind } from '../game/events';

export type { GameEvent, GameEventKind } from '../game/events';

// Runtime list of the contract's kinds. Cues are keyed by GameEventKind, so a kind missing from the cue table fails to compile.
export const GAME_EVENT_KINDS = [
  'order-added', 'order-rejected', 'order-done', 'order-cancelled',
  'dig', 'place', 'machine-hire', 'machine-work', 'machine-fuel-out', 'machine-lost',
  'charge-placed', 'blast', 'phase', 'vent-open', 'gas-seep', 'bomb', 'lahar', 'dam-burst', 'quake', 'ignite', 'quench',
  'chunk-land', 'evacuate', 'evac-blocked', 'villager-safe', 'villager-dead', 'building-damaged', 'building-lost',
  'wall-breached', 'over',
] as const satisfies readonly GameEventKind[];

const KIND_SET: ReadonlySet<string> = new Set<string>(GAME_EVENT_KINDS);

export function isGameEventKind(s: string): s is GameEventKind {
  return KIND_SET.has(s);
}
