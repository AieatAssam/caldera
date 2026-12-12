// The debrief's reading of a finished run's events: when the eruption began, where things happened relative to the
// village, what went wrong first, and the timeline marks. Pure: callers pass the events and the village.
import type { GameEvent } from '../game/events';

export interface Point {
  readonly x: number;
  readonly z: number;
}

// One line of "What went wrong": where it happened, so the player can be shown the place.
export interface Finding {
  readonly text: string;
  readonly x: number;
  readonly z: number;
  readonly tick: number;
}

export interface TimelineMark {
  readonly at: number; // 0..1 along the eruption
  readonly kind: 'breach' | 'loss' | 'death' | 'blast';
}

const TICKS_PER_SECOND = 30;
const MAX_FINDINGS = 4;

// What each mechanism did, in words, and the one thing that would have helped.
const MECHANISM: Record<string, { name: string; advice: string }> = {
  lava: { name: 'lava', advice: 'wall the lava off, or cut it a channel away from the houses' },
  fire: { name: 'wildfire', advice: 'cut a firebreak sooner' },
  flood: { name: 'flood water', advice: 'keep the houses off the flood path' },
  mud: { name: 'mud', advice: 'keep people off the lahar path' },
  fumes: { name: 'fumes', advice: 'evacuate earlier' },
  'ash-load': { name: 'ash load', advice: 'clear the roofs or evacuate' },
  blast: { name: 'a blast', advice: 'keep charges clear of the village' },
  collapse: { name: 'a collapse', advice: 'keep people away from failing walls' },
};

// The tick the eruption began, from the phase event. Before it (or with none in the log) the first tick is used.
export function eruptionStart(events: readonly GameEvent[]): number {
  const phase = events.find((e) => e.kind === 'phase' && e.cause === 'eruption');
  if (phase) return phase.tick;
  return events.length > 0 ? events[0].tick : 0;
}

// Eruption time as m:ss from the start of the eruption; a time before it is shown as 0:00.
export function timeText(tick: number, start: number): string {
  const s = Math.max(0, Math.floor((tick - start) / TICKS_PER_SECOND));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// The compass side of a point as seen from the village. North is -z (the map's top edge in the default camera).
export function compassOf(x: number, z: number, village: Point): string {
  const dx = x - village.x;
  const dz = z - village.z;
  const ns = dz < 0 ? 'north' : 'south';
  const ew = dx > 0 ? 'east' : 'west';
  const useNs = Math.abs(dz) >= Math.abs(dx) * 0.5;
  const useEw = Math.abs(dx) >= Math.abs(dz) * 0.5;
  if (useNs && useEw) return `${ns}-${ew}`;
  return useNs ? ns : ew;
}

// The first breach, the first house lost, and the deaths grouped by mechanism, in the order they happened. Each item
// carries the place it happened for the "Show me" button.
export function findingsOf(events: readonly GameEvent[], village: Point): Finding[] {
  const start = eruptionStart(events);
  const out: Finding[] = [];
  const first = (kind: GameEvent['kind']): GameEvent | undefined => events.find((e) => e.kind === kind);
  const breach = first('wall-breached');
  if (breach) {
    out.push({
      text: `Wall breached on the ${compassOf(breach.x, breach.z, village)} side at ${timeText(breach.tick, start)}`,
      x: breach.x,
      z: breach.z,
      tick: breach.tick,
    });
  }
  const lost = events.find((e) => e.kind === 'building-lost');
  if (lost) {
    const mech = MECHANISM[lost.cause ?? ''];
    out.push({
      text: `A house was lost to ${mech?.name ?? 'the eruption'} on the ${compassOf(lost.x, lost.z, village)} side at ${timeText(lost.tick, start)}${mech ? `: ${mech.advice}` : ''}`,
      x: lost.x,
      z: lost.z,
      tick: lost.tick,
    });
  }
  const deaths = events.filter((e) => e.kind === 'villager-dead');
  const causes = [...new Set(deaths.map((e) => e.cause ?? ''))];
  for (const cause of causes) {
    const mine = deaths.filter((e) => (e.cause ?? '') === cause);
    const at = mine[0];
    const mech = MECHANISM[cause];
    const count = mine.length;
    out.push({
      text: `${count} ${count === 1 ? 'villager' : 'villagers'} died to ${mech?.name ?? 'the eruption'} (first at ${timeText(at.tick, start)}): ${mech?.advice ?? 'act earlier'}`,
      x: at.x,
      z: at.z,
      tick: at.tick,
    });
  }
  return out.sort((a, b) => a.tick - b.tick).slice(0, MAX_FINDINGS);
}

// Marks along the eruption for the timeline strip: breaches, losses, deaths and blasts, from the start to the last tick.
export function timelineOf(events: readonly GameEvent[]): TimelineMark[] {
  const start = eruptionStart(events);
  const last = events.length > 0 ? events[events.length - 1].tick : start;
  const span = Math.max(1, last - start);
  const kinds: Record<string, TimelineMark['kind']> = {
    'wall-breached': 'breach',
    'building-lost': 'loss',
    'villager-dead': 'death',
    blast: 'blast',
  };
  const out: TimelineMark[] = [];
  for (const e of events) {
    const kind = kinds[e.kind];
    if (kind === undefined || e.tick < start) continue;
    out.push({ at: Math.min(1, (e.tick - start) / span), kind });
  }
  return out;
}
