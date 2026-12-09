// The game's event stream for the renderer, audio, HUD and records. Events are side output: they are never part of
// Game.hash() and emitting them consumes no rng.
//
// Conventions: `cause` on order-added, order-done, order-cancelled and order-rejected is the order kind (or, for
// order-rejected, the human reason); on dig and place it is 'villager' or 'machine'; on villager-dead, building-lost
// and building-damaged it is the mechanism ('lava', 'fire', 'flood', 'mud', 'fumes', 'ash-load', 'blast', 'collapse', and from pyroclastic
// currents 'pdc' (dense flow), 'surge', 'lateral-blast' cause 'blast', and 'ballistic').
// 'wall-breached' is only raised for berms and dams. ignite, quench and chunk-land are aggregated per 8^3 block per
// tick, with n = the count, and anchored at the first cell of the block that reported.

export type GameEventKind =
  | 'order-added'
  | 'order-rejected'
  | 'order-done'
  | 'order-cancelled'
  | 'dig'
  | 'place'
  | 'machine-hire'
  | 'machine-work'
  | 'machine-fuel-out'
  | 'machine-lost'
  | 'charge-placed'
  | 'blast'
  | 'phase'
  | 'vent-open'
  | 'gas-seep'
  | 'bomb'
  | 'lahar'
  | 'dam-burst'
  | 'quake'
  | 'pdc-warn'
  | 'pdc-start'
  | 'surge'
  | 'blast-warn'
  | 'lateral-blast'
  | 'shelter-enter'
  | 'ignite'
  | 'quench'
  | 'chunk-land'
  | 'evacuate'
  | 'evac-blocked'
  | 'villager-safe'
  | 'villager-dead'
  | 'building-damaged'
  | 'building-lost'
  | 'wall-breached'
  | 'over';

export interface GameEvent {
  tick: number;
  kind: GameEventKind;
  x: number;
  z: number;
  y?: number;
  n?: number;
  cause?: string;
  id?: number;
}

// The buffer keeps the newest EVENT_CAP events; older ones are dropped when a drain never came.
export const EVENT_CAP = 4096;
