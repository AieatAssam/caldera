// Order tools: which tool is active, its parameters, and the press/drag gestures that turn into OrderSpecs.
import { Mat } from '../sim/materials';
import type { Game, Phase } from '../game/game';
import { estimateCost } from '../game/economy';
import { lineCols, SHELTER_MAX, SHELTER_MIN, type OrderSpec } from '../game/orders';
import type { OrderColourKind } from '../render/overlay';
import type { Caps } from './caps';
import { DragGesture } from './gesture';

export type ToolId = 'pan' | 'trench' | 'berm' | 'dam' | 'road' | 'clear' | 'pump' | 'charge' | 'evacuate' | 'shelter' | 'keep-clear';
// bore is a charge's drill depth (0 = surface charge); radius is the blast radius, capped by bore.
type ParamName = 'depth' | 'height' | 'radius' | 'priority' | 'bore';
export interface Column {
  x: number;
  z: number;
}

// Readout under the rail: what the tool would cost, or why it cannot be placed.
export interface Readout {
  text: string;
  tone: 'ok' | 'warn' | 'bad';
}

// hint: the one line the rail shows while the tool is active.
export const TOOLS: readonly { id: ToolId; label: string; emergency: boolean; hint: string }[] = [
  { id: 'pan', label: 'Pan', emergency: false, hint: 'Drag to move the camera, pinch or scroll to zoom, twist two fingers or press Q/E to turn.' },
  { id: 'trench', label: 'Trench', emergency: false, hint: 'Drag a line to dig a channel that leads lava away.' },
  { id: 'berm', label: 'Berm', emergency: false, hint: 'Drag a line to raise a wall across the flow.' },
  { id: 'dam', label: 'Dam', emergency: false, hint: 'Drag across a gully to block mud and water.' },
  { id: 'road', label: 'Road', emergency: false, hint: 'Drag a level track the machines can drive.' },
  { id: 'clear', label: 'Firebreak', emergency: false, hint: 'Drag to clear grass the fire would run through.' },
  { id: 'pump', label: 'Pump', emergency: false, hint: 'Drag from water to where the pump should spill it.' },
  { id: 'charge', label: 'Charge', emergency: true, hint: 'Tap a column to blast a gap.' },
  { id: 'evacuate', label: 'Evacuate', emergency: true, hint: 'Press twice to walk everyone to the safe point.' },
  {
    id: 'shelter',
    label: 'Shelter',
    emergency: false,
    hint: `Drag a ${SHELTER_MIN}-${SHELTER_MAX} square on high ground away from the gully; the crew hides in it at the alarm.`,
  },
  {
    id: 'keep-clear',
    label: 'Keep clear',
    emergency: true,
    hint: 'Drag a rectangle idle villagers must leave and never wait in; workers still go in for jobs there. Free.',
  },
];

const PARAM_RANGE: Record<ParamName, readonly [number, number]> = {
  depth: [1, 6],
  height: [1, 6],
  radius: [1, 5],
  priority: [1, 5],
  bore: [0, 6],
};

export const PARAM_LABEL: Record<ParamName, string> = {
  depth: 'DEPTH',
  height: 'HEIGHT',
  radius: 'RADIUS',
  priority: 'PRIORITY',
  bore: 'DEPTH',
};

// Steppers each tool shows, in order; priority applies to every order tool and is shown separately.
// Hazards that make a tool one of the few the phone dock always shows.
const HAZARD_TOOL: Partial<Record<string, ToolId>> = { pdc: 'shelter', blast: 'shelter', wildfire: 'clear', flood: 'dam' };
const CORE_TOOLS: readonly ToolId[] = ['pan', 'trench', 'berm'];

const TOOL_PARAMS: Partial<Record<ToolId, readonly ParamName[]>> = {
  trench: ['depth'],
  berm: ['height'],
  charge: ['bore', 'radius'],
};
export const ORDER_TOOLS: readonly ToolId[] = ['trench', 'berm', 'dam', 'road', 'clear', 'pump', 'charge', 'shelter', 'keep-clear'];
const CONFIRM_MS = 3000;

// Tools the loadout cannot use are hidden, not disabled: a pump tool needs a hired pump.
function toolOwned(tool: ToolId, caps: Caps): boolean {
  return tool !== 'pump' || caps.machines.includes('pump');
}

export function toolAllowed(tool: ToolId, phase: Phase): boolean {
  if (tool === 'pan') return true;
  if (phase === 'over') return false;
  if (phase === 'eruption') return TOOLS.find((t) => t.id === tool)?.emergency ?? false;
  return true;
}

function orderSpec(tool: ToolId, p: Record<ParamName, number>, a: Column, b: Column): OrderSpec | null {
  switch (tool) {
    case 'trench':
      return { kind: 'trench', x0: a.x, z0: a.z, x1: b.x, z1: b.z, depth: p.depth, priority: p.priority };
    case 'berm':
      return { kind: 'berm', x0: a.x, z0: a.z, x1: b.x, z1: b.z, height: p.height, priority: p.priority };
    case 'dam':
      return { kind: 'dam', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'road':
      return { kind: 'road', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'clear':
      return { kind: 'clear', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'pump':
      return { kind: 'pump', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'charge':
      return { kind: 'charge', x: a.x, z: a.z, radius: p.radius, depth: p.bore, priority: p.priority };
    case 'shelter': {
      // The far corner is clamped so each side stays within the shelter's size limits.
      const side = (from: number, to: number): number => {
        const len = Math.min(SHELTER_MAX, Math.max(SHELTER_MIN, Math.abs(to - from) + 1)) - 1;
        return from + (to < from ? -len : len);
      };
      return { kind: 'shelter', x0: a.x, z0: a.z, x1: side(a.x, b.x), z1: side(a.z, b.z), priority: p.priority };
    }
    case 'keep-clear':
      return { kind: 'keep-clear', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'evacuate':
      return { kind: 'evacuate' };
    case 'pan':
      return null;
  }
}

interface ToolHost {
  game: Game;
  caps: Caps;
  // Column under a client-pixel position, or null when the ray misses the world.
  pick(clientX: number, clientY: number): Column | null;
  submit(spec: OrderSpec): void;
  // A press the tool refuses before it reaches the order book.
  reject(message: string): void;
  now(): number;
}

export class Tools {
  active: ToolId = 'pan';
  readonly params: Record<ParamName, number> = { depth: 2, height: 1, radius: 2, priority: 3, bore: 0 };
  hover: Column | null = null;
  // Screen position of the finger or cursor while a drag is live, for the cost badge that follows it.
  pointer: { x: number; y: number } | null = null;
  private readonly gesture = new DragGesture<Column>();
  private armedAt: number | null = null;
  private readonly host: ToolHost;
  // The tools a tutorial step has taught so far; null outside the tutorial (every owned tool shows).
  taught: readonly string[] | null = null;

  constructor(host: ToolHost) {
    this.host = host;
    // The defaults may sit above the loadout's caps (surface radius 2 by default): clamp them into range.
    this.adjust('radius', 0);
  }

  // Evacuate is pressed, not selected: the first press arms it, a second within 3 s carries it out.
  press(tool: ToolId): void {
    const phase = this.host.game.phase;
    if (!toolAllowed(tool, phase) || !this.visible(tool)) return;
    if (tool === 'evacuate') {
      if (this.evacuateArmed()) {
        this.armedAt = null;
        this.host.submit({ kind: 'evacuate' });
      } else this.armedAt = this.host.now();
      return;
    }
    this.active = tool;
    this.gesture.abort();
    this.armedAt = null;
  }

  sendWave(): void {
    if (!this.evacuateArmed() || !this.visible('evacuate') || this.host.game.crewSize < 2) return;
    this.armedAt = null;
    this.host.submit({ kind: 'evacuate', wave: true });
  }

  evacuateArmed(): boolean {
    return this.armedAt !== null && this.host.now() - this.armedAt < CONFIRM_MS;
  }

  // Whether the loadout lets the player use this tool at all.
  visible(tool: ToolId): boolean {
    return toolOwned(tool, this.host.caps) && (this.taught === null || this.taught.includes(tool));
  }

  // The few tools the phone dock keeps in its bar for this phase and level; the rest sit behind More.
  primary(tool: ToolId): boolean {
    const { game } = this.host;
    if (game.phase === 'eruption') return tool === 'pan' || (TOOLS.find((t) => t.id === tool)?.emergency ?? false);
    return CORE_TOOLS.includes(tool) || (game.level.hazards ?? []).some((h) => HAZARD_TOOL[h] === tool);
  }

  // The steppers a tool shows. Drill depth appears only with drilled charges in the loadout.
  paramsFor(tool: ToolId): readonly ParamName[] {
    const names = TOOL_PARAMS[tool] ?? [];
    return this.host.caps.drilledCharges ? names : names.filter((n) => n !== 'bore');
  }

  // Limits of a stepper. A surface charge (bore 0) is capped by the loadout's surface radius; a drilled one reaches
  // radius 5. Depth is 0 unless drilled charges are owned.
  range(name: ParamName): readonly [number, number] {
    const { caps } = this.host;
    if (name === 'radius') return [1, this.params.bore === 0 ? caps.surfaceChargeRadius : 5];
    if (name === 'bore') return [0, caps.drilledCharges ? 6 : 0];
    return PARAM_RANGE[name];
  }

  adjust(name: ParamName, delta: number): void {
    const [lo, hi] = this.range(name);
    this.params[name] = Math.min(hi, Math.max(lo, this.params[name] + delta));
    if (name === 'bore') this.params.radius = Math.min(this.params.radius, this.range('radius')[1]);
  }

  // Called every frame: a tool the phase no longer allows falls back to Pan.
  sync(): void {
    if (!toolAllowed(this.active, this.host.game.phase) || !this.visible(this.active)) {
      this.active = 'pan';
      this.gesture.abort();
    }
  }

  // Columns of the line being dragged (or the single column of a charge click).
  previewColumns(): number[] {
    const span = this.gesture.current;
    if (!span) return [];
    const W = this.host.game.world.w;
    const spec = orderSpec(this.active, this.params, span.a, span.b);
    if (spec?.kind !== 'shelter' && spec?.kind !== 'keep-clear') return lineCols(span.a.x, span.a.z, span.b.x, span.b.z, W);
    const cols: number[] = [];
    for (let z = Math.min(spec.z0, spec.z1); z <= Math.max(spec.z0, spec.z1); z++)
      for (let x = Math.min(spec.x0, spec.x1); x <= Math.max(spec.x0, spec.x1); x++)
        if (x >= 0 && z >= 0 && x < W && z < this.host.game.world.d) cols.push(x + z * W);
    return cols;
  }

  previewKind(): OrderColourKind | null {
    if (this.active === 'pan' || this.active === 'evacuate') return null;
    return this.active;
  }

  // Cost and validity of what the tool would place now: the drag line, or the hovered column for Charge.
  readout(): Readout | null {
    const spec = this.previewSpec();
    if (!spec) return null;
    const { game } = this.host;
    const cols = spec.kind === 'charge' ? 1 : this.previewColumns().length;
    const problem = this.problem(spec);
    if (problem) return { text: problem, tone: 'bad' };
    const cost = estimateCost(game, spec);
    if (cost < 0) return { text: spec.kind === 'shelter' || spec.kind === 'keep-clear' ? 'off the island edge' : 'cannot build here', tone: 'bad' };
    const colsText = `${cols} ${cols === 1 ? 'col' : 'cols'}`;
    if (spec.kind === 'charge' && (spec.depth ?? 0) > 0 && !this.hired('drill'))
      return { text: 'needs a drill rig hired', tone: 'warn' };
    if (spec.kind === 'pump' && !this.hired('pump')) return { text: 'needs a pump hired', tone: 'warn' };
    if (cost > game.remaining) return { text: `${cost} · ${colsText} · cannot afford`, tone: 'bad' };
    return { text: `est. ${cost} · ${colsText}`, tone: 'ok' };
  }

  // Returns true when the tool consumed the press, so the camera does not pan. The gesture belongs to this pointer
  // until its release (pointerUp) or a cancel (pointerCancel, lost capture, Escape).
  pointerDown(e: PointerEvent): boolean {
    if (e.button !== 0 || this.active === 'pan') return false;
    const at = this.host.pick(e.clientX, e.clientY);
    if (!at) return true;
    if (this.active === 'charge') {
      this.submit(at, at);
      return true;
    }
    if (this.gesture.begin(e.pointerId, at)) this.pointer = { x: e.clientX, y: e.clientY };
    return true;
  }

  pointerMove(e: PointerEvent): void {
    if (this.active === 'pan') {
      this.hover = null;
      return;
    }
    const at = this.host.pick(e.clientX, e.clientY);
    this.hover = at;
    this.gesture.move(e.pointerId, at);
    if (this.gesture.current) this.pointer = { x: e.clientX, y: e.clientY };
  }

  // Only the pressing pointer's release places the order. A release off the world keeps the last column.
  pointerUp(e: PointerEvent): void {
    const span = this.gesture.end(e.pointerId, this.host.pick(e.clientX, e.clientY));
    if (!this.gesture.current) this.pointer = null;
    if (span) this.submit(span.a, span.b);
  }

  // pointercancel and lost capture: the gesture is dropped and nothing is ordered.
  pointerCancel(e: PointerEvent): void {
    this.gesture.abort(e.pointerId);
    if (!this.gesture.current) this.pointer = null;
  }

  // Cancels a live drag. Returns false when there was none, so Escape can do something else.
  cancel(): boolean {
    if (this.gesture.current === null) return false;
    this.gesture.abort();
    this.pointer = null;
    return true;
  }

  // Digits press the visible tools in rail order (the rail numbers them the same way). A held digit presses once, so
  // a key repeat can never supply the second press that confirms Evacuate.
  key(e: KeyboardEvent): boolean {
    // 0 is the tenth tool, as on a keyboard's digit row.
    const n = e.key === '0' ? 10 : Number(e.key);
    if (!Number.isInteger(n) || n < 1 || n > 10) return false;
    if (e.repeat) return true;
    const shown = TOOLS.filter((t) => this.visible(t.id));
    if (n > shown.length) return false;
    this.press(shown[n - 1].id);
    return true;
  }

  // The spec the current gesture would submit, for the readout: a drag line, or a Charge under the cursor.
  private previewSpec(): OrderSpec | null {
    const span = this.gesture.current;
    if (span) return orderSpec(this.active, this.params, span.a, span.b);
    if (this.active === 'charge' && this.hover) return orderSpec(this.active, this.params, this.hover, this.hover);
    return null;
  }

  // Reasons the UI refuses a spec before the game sees it. Pumps draw from water only.
  private problem(spec: OrderSpec): string | null {
    const { game } = this.host;
    if (spec.kind === 'pump' && game.terrain.topMat[spec.x0 + spec.z0 * game.world.w] !== Mat.WATER)
      return 'suction must be on water';
    return null;
  }

  private hired(kind: 'drill' | 'pump'): boolean {
    return this.host.game.fleet.machines.some((m) => m.alive && m.kind === kind);
  }

  private submit(a: Column, b: Column): void {
    const spec = orderSpec(this.active, this.params, a, b);
    if (!spec) return;
    const problem = this.problem(spec);
    if (problem) this.host.reject(problem);
    else this.host.submit(spec);
  }
}
