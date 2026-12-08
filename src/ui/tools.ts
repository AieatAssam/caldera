// Order tools: which tool is active, its parameters, and the press/drag gestures that turn into OrderSpecs.
import type { Game, Phase } from '../game/game';
import { lineCols, type OrderSpec } from '../game/orders';
import type { OrderColourKind } from '../render/overlay';

export type ToolId = 'pan' | 'trench' | 'berm' | 'dam' | 'road' | 'charge' | 'evacuate';
export type ParamName = 'depth' | 'height' | 'radius' | 'priority';
export interface Column {
  x: number;
  z: number;
}

export const TOOLS: readonly { id: ToolId; label: string; emergency: boolean }[] = [
  { id: 'pan', label: 'Pan', emergency: false },
  { id: 'trench', label: 'Trench', emergency: false },
  { id: 'berm', label: 'Berm', emergency: false },
  { id: 'dam', label: 'Dam', emergency: false },
  { id: 'road', label: 'Road', emergency: false },
  { id: 'charge', label: 'Charge', emergency: true },
  { id: 'evacuate', label: 'Evacuate', emergency: true },
];

export const PARAM_RANGE: Record<ParamName, readonly [number, number]> = {
  depth: [1, 6],
  height: [1, 6],
  radius: [1, 5],
  priority: [1, 5],
};

// Parameter each tool shows in its stepper; priority applies to every order tool.
export const TOOL_PARAM: Partial<Record<ToolId, ParamName>> = { trench: 'depth', berm: 'height', charge: 'radius' };
export const ORDER_TOOLS: readonly ToolId[] = ['trench', 'berm', 'dam', 'road', 'charge'];
const CONFIRM_MS = 3000;

export function toolAllowed(tool: ToolId, phase: Phase): boolean {
  if (tool === 'pan') return true;
  if (phase === 'over') return false;
  if (phase === 'eruption') return TOOLS.find((t) => t.id === tool)?.emergency ?? false;
  return true;
}

export function orderSpec(tool: ToolId, p: Record<ParamName, number>, a: Column, b: Column): OrderSpec | null {
  switch (tool) {
    case 'trench':
      return { kind: 'trench', x0: a.x, z0: a.z, x1: b.x, z1: b.z, depth: p.depth, priority: p.priority };
    case 'berm':
      return { kind: 'berm', x0: a.x, z0: a.z, x1: b.x, z1: b.z, height: p.height, priority: p.priority };
    case 'dam':
      return { kind: 'dam', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'road':
      return { kind: 'road', x0: a.x, z0: a.z, x1: b.x, z1: b.z, priority: p.priority };
    case 'charge':
      return { kind: 'charge', x: a.x, z: a.z, radius: p.radius, priority: p.priority };
    case 'evacuate':
      return { kind: 'evacuate' };
    case 'pan':
      return null;
  }
}

export interface ToolHost {
  game: Game;
  // Column under a client-pixel position, or null when the ray misses the world.
  pick(clientX: number, clientY: number): Column | null;
  // Adds the order to the game and reports a rejection to the player.
  submit(spec: OrderSpec): void;
  now(): number;
}

export class Tools {
  active: ToolId = 'pan';
  readonly params: Record<ParamName, number> = { depth: 2, height: 1, radius: 2, priority: 3 };
  hover: Column | null = null;
  private drag: { a: Column; b: Column } | null = null;
  private armedAt: number | null = null;
  private readonly host: ToolHost;

  constructor(host: ToolHost) {
    this.host = host;
  }

  // Evacuate is pressed, not selected: the first press arms it, a second within 3 s carries it out.
  press(tool: ToolId): void {
    const phase = this.host.game.phase;
    if (!toolAllowed(tool, phase)) return;
    if (tool === 'evacuate') {
      if (this.evacuateArmed()) {
        this.armedAt = null;
        this.host.submit({ kind: 'evacuate' });
      } else this.armedAt = this.host.now();
      return;
    }
    this.active = tool;
    this.drag = null;
    this.armedAt = null;
  }

  evacuateArmed(): boolean {
    return this.armedAt !== null && this.host.now() - this.armedAt < CONFIRM_MS;
  }

  adjust(name: ParamName, delta: number): void {
    const [lo, hi] = PARAM_RANGE[name];
    this.params[name] = Math.min(hi, Math.max(lo, this.params[name] + delta));
  }

  // Called every frame: a tool the phase no longer allows falls back to Pan.
  sync(): void {
    if (!toolAllowed(this.active, this.host.game.phase)) {
      this.active = 'pan';
      this.drag = null;
    }
  }

  // Columns of the line being dragged (or the single column of a charge click).
  previewColumns(): number[] {
    if (!this.drag) return [];
    const { a, b } = this.drag;
    return lineCols(a.x, a.z, b.x, b.z, this.host.game.world.w);
  }

  previewKind(): OrderColourKind | null {
    if (this.active === 'pan' || this.active === 'evacuate') return null;
    return this.active;
  }

  // Returns true when the tool consumed the press, so the camera does not pan.
  pointerDown(e: PointerEvent): boolean {
    if (e.button !== 0 || this.active === 'pan') return false;
    const at = this.host.pick(e.clientX, e.clientY);
    if (!at) return true;
    if (this.active === 'charge') {
      this.submit(at, at);
      return true;
    }
    this.drag = { a: at, b: at };
    return true;
  }

  pointerMove(e: PointerEvent): void {
    if (this.active === 'pan') {
      this.hover = null;
      return;
    }
    const at = this.host.pick(e.clientX, e.clientY);
    this.hover = at;
    if (this.drag && at) this.drag.b = at;
  }

  pointerUp(e: PointerEvent): void {
    if (!this.drag) return;
    const at = this.host.pick(e.clientX, e.clientY) ?? this.drag.b;
    const { a } = this.drag;
    this.drag = null;
    this.submit(a, at);
  }

  // Escape cancels a drag; digits 1-7 press the tools in rail order.
  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.drag) {
      this.drag = null;
      return true;
    }
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= TOOLS.length) {
      this.press(TOOLS[n - 1].id);
      return true;
    }
    return false;
  }

  private submit(a: Column, b: Column): void {
    const spec = orderSpec(this.active, this.params, a, b);
    if (spec) this.host.submit(spec);
  }
}
