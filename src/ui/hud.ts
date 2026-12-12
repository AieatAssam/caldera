// Plain DOM HUD over the canvas. Static markup is built once; per-frame updates patch text and attributes in place,
// and the order list and fleet rows are rebuilt only when an order or machine is added, cancelled, re-prioritised or fused.
import type { Game } from '../game/game';
import type { Biome, Hazard, Modifier } from '../game/level';
import type { LevelEntry } from '../game/levels';
import { COSTS, scoreOf } from '../game/economy';
import { MACHINES, type MachineKind } from '../game/machines';
import { isEarth, type Order, type OrderSpec } from '../game/orders';
import { ORDER_TOOLS, PARAM_LABEL, TOOLS, toolAllowed, type Readout, type ToolId, type Tools } from './tools';
import type { Caps } from './caps';
import type { ForecastView } from './forecast-view';
import type { Settlement } from './progress';
import type { RunConfig } from './route';
import { etaText, readinessOf, remainingTasks, stopReason, WorkRate } from './readiness';
import { MEDAL_NAMES, OBJECTIVE_BONUS } from '../game/records';
import type { Finding, TimelineMark } from './debrief';
import { glyph } from './icons';
import { ICONS_SMALL, type IconName } from './assets';

export const SPEEDS = [1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];
export type FocusTarget = 'island' | 'village' | 'threat';

function isSpeed(n: number): n is Speed {
  return SPEEDS.some((s) => s === n);
}

function isMachineKind(v: string | undefined): v is MachineKind {
  return v !== undefined && Object.hasOwn(MACHINES, v);
}

// UI state the HUD and the frame loop share.
export interface Session {
  speed: Speed;
  paused: boolean;
  elevation: boolean;
  flow: boolean;
}

const TICKS_PER_SECOND = 30;
const STALL_TICKS = 3 * TICKS_PER_SECOND; // an open order with no task finished for this long shows its reason
const PHASE_ICON = { survey: 'survey', prepare: 'preparation', eruption: 'eruption', over: 'eruption' } as const;
const PHASE_NAME = { survey: 'SURVEY', prepare: 'PREPARATION', eruption: 'ERUPTION', over: 'OVER' } as const;
const KIND_NAME: Record<Order['kind'], string> = {
  trench: 'Trench',
  berm: 'Berm',
  dam: 'Dam',
  road: 'Road',
  charge: 'Charge',
  pump: 'Pump',
  clear: 'Firebreak',
  evacuate: 'Evacuate',
  shelter: 'Shelter',
  'keep-clear': 'Keep clear',
};
// Briefing text: the chips shown in the top bar and the one-line survey hint each hazard and modifier earns.
const BIOME_NAME: Record<Biome, string> = { jungle: 'JUNGLE', glacier: 'GLACIER', desert: 'DESERT', farmland: 'FARMLAND' };
const HAZARD_NAME: Record<Hazard, string> = {
  lava: 'LAVA',
  lahar: 'LAHAR',
  flood: 'FLOOD',
  ashfall: 'ASHFALL',
  wildfire: 'WILDFIRE',
  gas: 'GAS',
  pdc: 'PYROCLASTIC FLOW',
  blast: 'LATERAL BLAST',
};
const HAZARD_HINT: Record<Hazard, string> = {
  lava: 'Lava: berm a wall 2 high about 3 columns out on the side facing the volcano.',
  lahar: 'Lahar: mud stalls at walls and bakes where lava meets it.',
  flood: 'Flood: the reservoir bursts and water wells up near the houses on its side; walls will not stop it, keep budget slack.',
  ashfall: 'Ashfall: ash piles on roofs and ground; keep slack.',
  wildfire: 'Wildfire: dry grass rings the village; clear a firebreak ring 1-2 columns out from the houses, inside your lava wall.',
  gas: 'Gas: a fumarole in the street opens before the eruption; evacuate early, before it vents.',
  pdc: 'Pyroclastic flow: a dome grows in the crater during preparation and collapses; its ash surge rides over walls. Dig a shelter by the houses: at the alarm the crew takes cover, then goes back to work. Pressing Ready early does not skip it.',
  blast: 'Lateral blast: the flank bulges during preparation, then blows out toward the village; only ridges and a dug shelter protect the crew. Pressing Ready early does not skip it.',
};
const MODIFIER_NAME: Record<Modifier, string> = { secondVent: 'SECOND VENT', quake: 'QUAKE', rain: 'RAIN', night: 'NIGHT' };
const MODIFIER_HINT: Record<Modifier, string> = {
  secondVent: 'Second vent: a fissure opens beside the village; wall that flank as well.',
  quake: 'Quake: the quake cracks the wall nearest the volcano; build a second wall a few columns further out.',
  rain: 'Rain: wet ground slows work; keep slack.',
  night: 'Night: villagers walk slower; start earthworks early.',
};
// The lava wall every campaign counter is measured against, and the plain-words form of each counter tag (levels.json).
const BASE_WALL = 'a wall 2 high about 3 columns out on the volcano side';
const COUNTER_WORDS: Record<string, string> = {
  firebreak: 'a firebreak ring 1-2 columns out from the houses',
  'early evacuation': 'leaving before the fumarole vents',
  'flank wall': 'a wall along the second vent flank',
  'double wall': 'a second wall a few columns further out',
  shelter: 'a dug shelter on the lee side of the houses for the crew to take cover in at the alarm',
  diversion: 'cutting through the old levee beside the gully so the lava runs down the side channel to the sea',
};
const PLUG_WORDS = 'cutting through the old levee beside the gully and closing the gully just below the cut with a berm, so the lava runs down the side channel to the sea';

// What a campaign level's end screen and briefing know about what beats it (levels.json).
export type Counter = Pick<LevelEntry, 'counter' | 'planSummary' | 'wall'>;

// A plain wall summary (solver: 'front wall m5 h2 r0') as the margin a player reads.
function wallWords(summary: string): string {
  const m = /m(\d+)/.exec(summary);
  return `a wall about ${m ? m[1] : 3} columns out on the volcano side`;
}

// The end-screen line for a lost campaign level: what the level's counter does, in words. A diversion level that a
// plain wall also saves within its budget says so (levels.json `wall`): the cut is the cheap answer, not the only one.
export function counterLine(c: Counter): string {
  const tags = c.counter === '' ? [] : c.counter.split(' + ');
  const divert = tags.includes('diversion');
  const words = tags.map((t) => (t === 'diversion' && c.planSummary.includes('plug') ? PLUG_WORDS : (COUNTER_WORDS[t] ?? t)));
  const line = [...(divert ? [] : [BASE_WALL]), ...words].join(', plus ');
  return `What works here: ${line}${divert && c.wall ? `, or ${wallWords(c.wall)}, as much of it as the budget pays for` : ''}.`;
}

// The briefing's lava line on a diversion level: the tool, where to use it, and whether a wall is an option.
export function diversionHint(c: Counter): string {
  const plug = c.planSummary.includes('plug') ? ' Then close the gully just below the cut with a Berm.' : '';
  const wall = c.wall ? ` A wall works too, about ${/m(\d+)/.exec(c.wall)?.[1] ?? 3} columns out, but the cut is cheaper.` : ' The budget will not pay for a wall.';
  return `Lava: an old levee walls the gully above the village. Open Downhill route to see the flow, then cut a short Trench (depth 3-4) through the levee where the flow runs beside it, so the lava drains down the side channel to the sea.${plug}${wall}`;
}

// The level's biome, hazards and modifiers as one line of chips. A level with no variation metadata is jungle with lava.
export function briefingChips(biome: Biome | undefined, hazards: readonly Hazard[] | undefined, modifiers: readonly Modifier[] | undefined): string[] {
  return [
    BIOME_NAME[biome ?? 'jungle'],
    ...(hazards ?? ['lava']).map((h) => HAZARD_NAME[h]),
    ...(modifiers ?? []).map((m) => MODIFIER_NAME[m]),
  ];
}

const MACHINE_NAME: Record<MachineKind, string> = {
  excavator: 'Excavator',
  bulldozer: 'Bulldozer',
  drill: 'Drill rig',
  pump: 'Pump',
};
const LOW_BUDGET_SHARE = 0.2;
const FLASH_MS = 1600;
const UNDO_MS = 4000;
const BADGE_LIFT = 40; // px the drag badge floats above the finger
const NO_ROUTE = 'no drivable route: build a road';
const WORK_WINDOW_TICKS = 10 * TICKS_PER_SECOND;

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing HUD element ${selector}`);
  return found;
}

function clock(ticks: number): string {
  const s = Math.ceil(ticks / TICKS_PER_SECOND);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function button(label: string, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  return b;
}

// The order's key parameter as shown on its row, from the spec it was placed with.
function keyParam(spec: OrderSpec | undefined): string {
  if (!spec) return '';
  switch (spec.kind) {
    case 'trench':
      return `depth ${spec.depth}`;
    case 'berm':
      return `height ${spec.height}`;
    case 'charge':
      return spec.depth ? `radius ${spec.radius} · depth ${spec.depth}` : `radius ${spec.radius}`;
    default:
      return '';
  }
}

// A painted icon beside a text label, so it is decoration for assistive tech.
function art(name: IconName): string {
  return `<img class="art" src="${ICONS_SMALL[name]}" alt="" width="32" height="32" draggable="false">`;
}
const TOOL_ICON: Record<ToolId, IconName> = {
  pan: 'pan',
  trench: 'trench',
  berm: 'berm',
  dam: 'dam',
  road: 'road',
  clear: 'firebreak',
  pump: 'pump',
  charge: 'charge',
  evacuate: 'evacuate',
  shelter: 'shelter',
  'keep-clear': 'villagers',
};

const railButtons = TOOLS.map(
  (t) =>
    `<button type="button" data-tool="${t.id}" title="${t.label}" aria-pressed="false">` +
    `${art(TOOL_ICON[t.id])}<span class="key" aria-hidden="true"></span><span class="label">${t.label}</span></button>`,
).join('');

// One hire button per machine the loadout owns; the rest are not offered at all.
function hireButtons(kinds: readonly MachineKind[]): string {
  return kinds
    .map(
      (k) =>
        `<button type="button" data-hire="${k}" data-price="${MACHINES[k].hire}" aria-label="Hire ${MACHINE_NAME[k].toLowerCase()}">` +
        `${MACHINE_NAME[k]} <span class="num">${MACHINES[k].hire}</span></button>`,
    )
    .join('');
}

const MARKUP = `
<header class="top">
  <div class="brand">CALDERA</div>
  <div class="stat stat-phase"><img class="art" id="phase-art" alt="" width="32" height="32"><span class="val" id="phase"></span><span class="val num" id="clock"></span></div>
  <div class="stat" title="Alive"><span class="lbl">${art('villagers')}<span class="lbl-text">Alive</span></span><span class="val num" id="alive"></span></div>
  <div class="stat" title="Evacuated"><span class="lbl">${art('evacuated')}<span class="lbl-text">Evacuated</span></span><span class="val num" id="evacuated"></span></div>
  <div class="stat" title="Dead"><span class="lbl">${art('dead')}<span class="lbl-text">Dead</span></span><span class="val num" id="dead"></span></div>
  <div class="stat" title="Buildings standing"><span class="lbl">${art('buildings')}<span class="lbl-text">Buildings</span></span><span class="val num" id="buildings"></span></div>
  <div class="stat" id="budget-stat" title="Budget"><span class="lbl">${art('budget')}<span class="lbl-text">Budget</span></span><span class="val num" id="budget"></span></div>
  <div class="stat stat-mode"><span class="lbl">Mode</span><span class="val" id="mode"></span></div>
  <div class="stat" id="briefing"><span class="val" id="chips"></span></div>
  <div class="stat" id="objective-stat" hidden><span class="lbl">Bonus</span><span class="val" id="objective"></span></div>
  <div class="stat" id="beat-stat" hidden><span class="lbl">Best</span><span class="val num" id="beat"></span></div>
  <div class="stat" id="series-stat" hidden><span class="lbl">Rescue</span><span class="pips" id="pips" aria-hidden="true"></span><span class="val num" id="series-total"></span></div>
  <button type="button" class="speaker" id="mute" aria-pressed="false"></button>
  <button type="button" id="open-menu" aria-label="Pause menu">${glyph('menu')}</button>
</header>
<div id="evac-choice" hidden>
  <strong id="crew-count"></strong>
  <div><button type="button" id="send-wave"></button>
  <button type="button" id="send-all">Send all</button></div>
</div>
<div class="left">
  <nav class="rail" aria-label="Order tools">
    <div class="rail-tools">${railButtons}<button type="button" id="more-tools" aria-expanded="false" aria-label="More tools">${glyph('more')}<span class="label">More</span></button></div>
    <p class="note" id="rail-note"></p>
    <div class="stepper" id="step-0" hidden>
      <span class="lbl"></span>
      <span class="step-ctl"><button type="button" class="dec">-</button><span class="num"></span><button type="button" class="inc">+</button></span>
    </div>
    <div class="stepper" id="step-1" hidden>
      <span class="lbl"></span>
      <span class="step-ctl"><button type="button" class="dec">-</button><span class="num"></span><button type="button" class="inc">+</button></span>
    </div>
    <div class="stepper" id="step-priority" hidden>
      <span class="lbl">Priority</span>
      <span class="step-ctl"><button type="button" id="prio-dec" aria-label="Decrease new order priority">-</button><span class="num" id="prio-val"></span><button type="button" id="prio-inc" aria-label="Increase new order priority">+</button></span>
    </div>
    <p class="cost" id="cost" hidden></p>
    <button type="button" id="undo" hidden>${glyph('undo')}<span>Undo</span></button>
  </nav>
</div>
<p class="drag-cost num" id="drag-cost" aria-hidden="true" hidden></p>
<div class="chips" aria-label="Camera and orders">
  <button type="button" data-focus="island" aria-label="Focus island (F)" title="Island (F)">${glyph('island')}<span class="chip-text">Island</span></button>
  <button type="button" data-focus="village" aria-label="Focus village (V)" title="Village (V)">${glyph('village')}<span class="chip-text">Village</span></button>
  <button type="button" data-focus="threat" aria-label="Focus threat (T)" title="Threat (T)">${glyph('threat')}<span class="chip-text">Threat</span></button>
  <button type="button" data-rotate="1" aria-label="Rotate view (E)" title="Rotate (E)">${glyph('rotate')}<span class="chip-text">Rotate</span></button>
  <button type="button" id="orders-toggle" aria-expanded="true" aria-controls="sheet" aria-label="Orders and briefing">${glyph('orders')}<span class="chip-text">Orders</span><span class="badge num" id="orders-badge" hidden></span></button>
</div>
<aside class="orders" id="sheet" aria-label="Orders and briefing">
  <div class="hint" id="hint">
    <p>Survey the island. Place orders, then begin preparation.</p>
    <ul class="survey-hints" id="survey-hints"></ul>
  </div>
  <div class="layers" data-phase="survey">
    <button type="button" id="tog-elev" aria-pressed="false">Elevation</button>
    <button type="button" id="tog-flow" aria-pressed="false">Downhill route</button>
    <button type="button" id="tog-forecast" aria-pressed="false" hidden>Forecast</button>
  </div>
  <section class="plant" id="plant" aria-label="Plant">
    <h2 class="lbl">Plant</h2>
    <div class="hire" id="hire"></div>
    <ul class="fleet" id="fleet"></ul>
  </section>
  <h2 class="lbl">Orders</h2>
  <ol id="order-list"></ol>
  <p class="flash" id="flash" role="status"></p>
</aside>
<section class="ready" id="ready" hidden aria-live="polite">
  <p id="ready-text"></p>
  <button type="button" id="ready-go">Start anyway</button>
  <button type="button" id="ready-wait">Keep preparing</button>
</section>
<footer class="phase-bar">
  <div class="group" data-phase="survey">
    <button type="button" id="begin" class="primary">Begin preparation</button>
  </div>
  <div class="group" data-phase="prepare">
    <button type="button" id="pause-prep">Pause</button>
    <button type="button" class="speed" data-speed="1" aria-pressed="false">1x</button>
    <button type="button" class="speed" data-speed="2" aria-pressed="false">2x</button>
    <button type="button" class="speed" data-speed="4" aria-pressed="false">4x</button>
    <button type="button" id="trigger" class="primary">Ready</button>
  </div>
  <div class="group" data-phase="eruption">
    <button type="button" id="pause-erupt">Pause</button>
  </div>
</footer>
<section class="end" id="end" hidden aria-live="polite" aria-labelledby="end-title">
  <header class="end-head">
    <h1 id="end-title"></h1>
    <span class="medal" id="end-medal" hidden></span>
  </header>
  <p class="end-target" id="end-target"></p>
  <table>
    <tr><th>Villagers saved</th><td class="num" id="sc-saved"></td></tr>
    <tr><th>Casualties</th><td class="num" id="sc-casualties"></td></tr>
    <tr><th>Building value</th><td class="num" id="sc-building"></td></tr>
    <tr><th>Unspent budget</th><td class="num" id="sc-unspent"></td></tr>
    <tr><th>Total score</th><td class="num" id="sc-total"></td></tr>
  </table>
  <p class="end-line num" id="end-earned"></p>
  <p class="end-line" id="end-par"></p>
  <p class="end-line" id="end-bonus" hidden></p>
  <p class="end-line" id="end-pb"></p>
  <ul class="end-achievements" id="end-achievements" hidden></ul>
  <section class="end-wrong" id="end-wrong" hidden>
    <h2 class="lbl">What went wrong</h2>
    <ul id="end-causes"></ul>
  </section>
  <div class="timeline" id="end-timeline" aria-label="Eruption timeline"></div>
  <p class="end-line" id="end-counter" hidden></p>
  <p class="end-line" id="end-series" hidden></p>
  <p class="end-line" id="end-note"></p>
  <div class="end-actions">
    <button type="button" id="retry"></button>
    <button type="button" id="retry-plan">Retry with my plan</button>
    <button type="button" id="next"></button>
    <button type="button" id="menu">Menu</button>
  </div>
</section>`;

interface OrderRow {
  item: HTMLLIElement;
  count: HTMLSpanElement;
  note: HTMLSpanElement;
  bar: HTMLProgressElement;
  prio: HTMLSpanElement;
}

interface FleetRow {
  item: HTMLLIElement;
  state: HTMLSpanElement;
  hint: HTMLSpanElement;
  bar: HTMLProgressElement;
  refuel: HTMLButtonElement;
}

// What the HUD asks of the app: navigation and camera moves. The app owns runs; the HUD only names what was pressed.
export interface HudActions {
  focus(target: FocusTarget): void;
  rotate(dir: 1 | -1): void;
  look(x: number, z: number): void; // moves the camera to a column (the debrief's Show me)
  retry(withPlan: boolean): void;
  start(config: RunConfig): void;
  menu(): void;
  mute(): void;
  pause(): void; // opens the pause menu (settings, restart, quit)
}

export type RescuePip = 'done' | 'current' | 'todo' | 'lost';

// Everything the debrief shows, built by the app from the settlement and the run's events.
export interface DebriefView {
  settlement: Settlement;
  findings: Finding[];
  marks: TimelineMark[];
  next: { label: string; config: RunConfig } | null;
  planCount: number;
  retryLabel: string;
  seriesLine: string | null; // the rescue chain's summary, when this run is a rescue island or the chain just ended
}

export interface HudDeps {
  game: Game;
  tools: Tools;
  session: Session;
  caps: Caps;
  forecast: ForecastView;
  actions: HudActions;
  mode: string; // top-bar label of the run: DAILY, LEVEL n, PRACTICE, TUTORIAL or RESCUE n of 3
  counter: Counter | null; // what beats the campaign level (counter '' for a plain wall); null on other routes
  objective: string | null; // the bonus objective in words; null where there is none
  beat: number | null; // the Daily best score the run is measured against; null otherwise
  rescue: { pips: RescuePip[]; runningTotal: number } | null; // the rescue chain's progress, null outside a rescue run
  muted: boolean;
}

// Par comparison in words: the solver's cost is the par; spending less is under par.
function parLine(spent: number, par: number): string {
  if (spent === par) return 'at par';
  return spent < par ? `under par by ${par - spent}` : `over par by ${spent - par}`;
}

export class Hud {
  private readonly game: Game;
  private readonly tools: Tools;
  private readonly session: Session;
  private readonly caps: Caps;
  private readonly forecast: ForecastView;
  private readonly actions: HudActions;
  private readonly mode: string;
  private readonly counter: Counter | null;
  private readonly root: HTMLElement;
  private readonly toolButtons = new Map<string, HTMLButtonElement>();
  private readonly rows = new Map<number, OrderRow>();
  private readonly fleetRows = new Map<number, FleetRow>();
  private readonly specs = new Map<number, OrderSpec>();
  private readonly rate = new WorkRate(WORK_WINDOW_TICKS);
  // Per open order: the done-task count last seen and the tick it last changed (for stall reasons).
  private readonly progressSeen = new Map<number, { done: number; tick: number }>();
  private listKey = '';
  private flashTimer = 0;
  private undoTimer = 0;
  private undoId: number | null = null;
  private toolsKey = '';
  private shownBudget = '';
  private readyOpen = false;
  private nextConfig: RunConfig | null = null;
  private readonly muteButton: HTMLButtonElement;
  private readonly beatBest: number | null;

  constructor(root: HTMLElement, deps: HudDeps) {
    this.root = root;
    this.game = deps.game;
    this.tools = deps.tools;
    this.session = deps.session;
    this.caps = deps.caps;
    this.forecast = deps.forecast;
    this.actions = deps.actions;
    this.mode = deps.mode;
    this.counter = deps.counter;
    root.innerHTML = MARKUP;
    const { level } = deps.game;
    el(root, '#chips').textContent = briefingChips(level.biome, level.hazards, level.modifiers).join(' · ');
    el(root, '#chips').title = el(root, '#chips').textContent ?? '';
    el(root, '#survey-hints').replaceChildren(
      ...[
        ...(level.hazards ?? ['lava']).map((h) =>
          h === 'lava' && this.counter?.counter.split(' + ').includes('diversion') ? diversionHint(this.counter) : HAZARD_HINT[h],
        ),
        ...(level.modifiers ?? []).map((m) => MODIFIER_HINT[m]),
      ].map(
        (text) => {
          const li = document.createElement('li');
          li.textContent = text;
          return li;
        },
      ),
    );
    el(root, '#hire').innerHTML = hireButtons(this.caps.machines);
    this.muteButton = el<HTMLButtonElement>(root, '#mute');
    this.setMuted(deps.muted);
    if (deps.objective !== null) {
      el(root, '#objective-stat').hidden = false;
      el(root, '#objective').textContent = deps.objective;
      el(root, '#objective').title = deps.objective;
    }
    this.beatBest = deps.beat;
    if (deps.beat !== null) el(root, '#beat-stat').hidden = false;
    if (deps.rescue !== null) {
      const pips = el(root, '#pips');
      pips.replaceChildren(...deps.rescue.pips.map((p) => {
        const pip = document.createElement('i');
        pip.className = `pip pip-${p}`;
        return pip;
      }));
      el(root, '#series-stat').hidden = false;
      el(root, '#series-total').textContent = String(deps.rescue.runningTotal);
    }
    for (const t of TOOLS) this.toolButtons.set(t.id, el<HTMLButtonElement>(root, `button[data-tool="${t.id}"]`));
    this.bind();
    this.setDrawer(!window.matchMedia('(max-width: 719px)').matches);
  }

  // The orders and briefing sheet: open, or folded away behind its chip. Phones start folded so the island keeps
  // the screen.
  setDrawer(open: boolean): void {
    el(this.root, '#orders-toggle').setAttribute('aria-expanded', String(open));
    el(this.root, '.orders').classList.toggle('collapsed', !open);
  }

  // After an order is placed: an Undo chip for a few seconds, which cancels it while it is still open.
  offerUndo(id: number): void {
    this.undoId = id;
    window.clearTimeout(this.undoTimer);
    this.undoTimer = window.setTimeout(() => {
      this.undoId = null;
    }, UNDO_MS);
  }

  flash(message: string): void {
    el(this.root, '#flash').textContent = message;
    window.clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => {
      el(this.root, '#flash').textContent = '';
    }, FLASH_MS);
  }

  // Remembers the spec an order was placed with, for its row's key parameter.
  record(id: number, spec: OrderSpec): void {
    this.specs.set(id, spec);
  }

  // Ready: starts the eruption at once when nothing is left; otherwise opens the summary with the two choices.
  requestStart(): void {
    if (readinessOf(this.game).ready) this.game.startEruption();
    else this.readyOpen = true;
  }

  update(): void {
    this.tools.sync();
    this.updateTopBar();
    this.updateRail();
    this.updatePlant();
    this.updateOrders();
    this.updatePhaseBar();
    const { phase } = this.game;
    el(this.root, '#hint').hidden = phase !== 'survey' || this.liveOrders().length > 0;
    el(this.root, '#end').hidden = phase !== 'over';
    // The phone sheet opens just above the dock, whose height changes with the active tool, so it never covers a
    // control the player or the coach needs.
    const dock = el(this.root, '.left').getBoundingClientRect();
    this.root.style.setProperty('--dock-h', `${Math.max(0, Math.round(window.innerHeight - dock.top))}px`);
    el(this.root, '.orders').hidden = phase === 'over';
    this.updateReady();
  }

  private bind(): void {
    const { root, game, tools, session, actions } = this;
    for (const t of TOOLS) {
      this.toolButtons.get(t.id)?.addEventListener('click', () => {
        tools.press(t.id);
        el(root, '.rail').classList.remove('more');
        el(root, '#more-tools').setAttribute('aria-expanded', 'false');
      });
    }
    el(root, '#send-wave').addEventListener('click', () => tools.sendWave());
    el(root, '#send-all').addEventListener('click', () => tools.press('evacuate'));
    for (const slot of [0, 1]) {
      const box = el(root, `#step-${slot}`);
      el(box, '.dec').addEventListener('click', () => this.stepParam(slot, -1));
      el(box, '.inc').addEventListener('click', () => this.stepParam(slot, 1));
    }
    el(root, '#prio-dec').addEventListener('click', () => tools.adjust('priority', -1));
    el(root, '#prio-inc').addEventListener('click', () => tools.adjust('priority', 1));
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-hire]'))
      b.addEventListener('click', () => {
        const kind = b.dataset.hire;
        if (!isMachineKind(kind)) return;
        if (!game.fleet.hire(kind)) this.flash('No drivable route from the depot');
      });
    el(root, '#more-tools').addEventListener('click', () => {
      const rail = el(root, '.rail');
      const open = !rail.classList.contains('more');
      rail.classList.toggle('more', open);
      el(root, '#more-tools').setAttribute('aria-expanded', String(open));
    });
    el(root, '#undo').addEventListener('click', () => {
      if (this.undoId !== null) this.game.orders.cancel(this.undoId);
      this.undoId = null;
    });
    el(root, '#orders-toggle').addEventListener('click', () => {
      this.setDrawer(el(root, '#orders-toggle').getAttribute('aria-expanded') !== 'true');
    });
    el(root, '#begin').addEventListener('click', () => {
      session.paused = false;
      game.startPrepare();
    });
    el(root, '#trigger').addEventListener('click', () => this.requestStart());
    el(root, '#ready-go').addEventListener('click', () => {
      this.readyOpen = false;
      this.game.startEruption();
    });
    el(root, '#ready-wait').addEventListener('click', () => {
      this.readyOpen = false;
    });
    for (const id of ['pause-prep', 'pause-erupt']) {
      el(root, `#${id}`).addEventListener('click', () => {
        session.paused = !session.paused;
      });
    }
    for (const b of root.querySelectorAll<HTMLButtonElement>('button.speed'))
      b.addEventListener('click', () => {
        const speed = Number(b.dataset.speed);
        if (!isSpeed(speed)) return;
        session.speed = speed;
        session.paused = false;
      });
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-focus]'))
      b.addEventListener('click', () => {
        const target = b.dataset.focus;
        if (target === 'island' || target === 'village' || target === 'threat') actions.focus(target);
      });
    el(root, '[data-rotate]').addEventListener('click', () => actions.rotate(1));
    el(root, '#tog-elev').addEventListener('click', () => {
      session.elevation = !session.elevation;
    });
    el(root, '#tog-flow').addEventListener('click', () => {
      session.flow = !session.flow;
    });
    el(root, '#tog-forecast').addEventListener('click', () => this.forecast.toggle());
    el(root, '#retry').addEventListener('click', () => actions.retry(false));
    el(root, '#retry-plan').addEventListener('click', () => actions.retry(true));
    el(root, '#next').addEventListener('click', () => {
      if (this.nextConfig) actions.start(this.nextConfig);
    });
    el(root, '#menu').addEventListener('click', () => actions.menu());
    this.muteButton.addEventListener('click', () => actions.mute());
    el(root, '#open-menu').addEventListener('click', () => actions.pause());
  }

  // Shows the mute state on the top-bar speaker button.
  setMuted(muted: boolean): void {
    this.muteButton.innerHTML = `${glyph(muted ? 'muted' : 'sound')}<span class="chip-text">${muted ? 'Muted' : 'Sound'}</span>`;
    this.muteButton.setAttribute('aria-pressed', String(muted));
    this.muteButton.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  }

  // Enter on the debrief: presses the primary action (Next when there is one, else Retry). False when none is shown.
  activatePrimary(): boolean {
    const next = el<HTMLButtonElement>(this.root, '#next');
    const retry = el<HTMLButtonElement>(this.root, '#retry');
    const target = !next.hidden ? next : retry;
    if (target.disabled) return false;
    target.click();
    return true;
  }

  // Steps the parameter in stepper slot `slot` of the active tool.
  private stepParam(slot: number, delta: number): void {
    const name = this.tools.paramsFor(this.tools.active)[slot];
    if (name) this.tools.adjust(name, delta);
  }

  private liveOrders(): Order[] {
    return this.game.orders.orders.filter((o) => o.status !== 'cancelled');
  }

  private updateTopBar(): void {
    const { game, root } = this;
    const { phase } = game;
    const total = phase === 'prepare' ? game.level.prepTicks : phase === 'eruption' ? game.level.eruptionTicks : 0;
    el(root, '#mode').textContent = this.mode;
    el(root, '#phase').textContent = PHASE_NAME[phase];
    const art = el<HTMLImageElement>(root, '#phase-art');
    const src = ICONS_SMALL[PHASE_ICON[phase]];
    if (art.getAttribute('src') !== src) art.src = src;
    el(root, '#clock').textContent =
      phase === 'survey' ? '--:--' : phase === 'over' ? '00:00' : clock(Math.max(0, total - game.phaseTick));
    el(root, '#alive').textContent = String(game.alive);
    el(root, '#evacuated').textContent = String(game.evacuated);
    el(root, '#dead').textContent = String(game.dead);
    const standing = game.buildings.filter((b) => !b.destroyed).length;
    el(root, '#buildings').textContent = `${standing} / ${game.buildings.length}`;
    this.updateBudget();
    this.updateBeat();
  }

  // The Daily best and this run's score against it: how far ahead or behind the player is.
  private updateBeat(): void {
    if (this.beatBest === null) return;
    // Before the eruption every house still stands, so a delta would only flatter the player.
    if (this.game.phase !== 'eruption' && this.game.phase !== 'over') {
      el(this.root, '#beat').textContent = String(this.beatBest);
      return;
    }
    const delta = scoreOf(this.game).total - this.beatBest;
    el(this.root, '#beat').textContent = `${this.beatBest} (${delta >= 0 ? '+' : ''}${delta})`;
  }

  private updateBudget(): void {
    const { game, root } = this;
    const stat = el(root, '#budget-stat');
    const out = el(root, '#budget');
    if (game.budget === 0) {
      stat.dataset.state = 'unlimited';
      out.textContent = 'UNLIMITED';
    } else if (game.broke) {
      stat.dataset.state = 'broke';
      out.textContent = 'OUT OF FUNDS';
    } else {
      stat.dataset.state = game.remaining < LOW_BUDGET_SHARE * game.budget ? 'low' : 'ok';
      out.textContent = `${game.remaining} / ${game.budget}`;
    }
    // A changed figure pops once: the class is removed and re-added after a reflow so the animation restarts.
    if (out.textContent !== this.shownBudget) {
      if (this.shownBudget !== '') {
        out.classList.remove('pop');
        void out.offsetWidth;
        out.classList.add('pop');
      }
      this.shownBudget = out.textContent ?? '';
    }
  }

  private updateRail(): void {
    const { game, tools, root } = this;
    const { phase } = game;
    // Hidden tools leave the rail and the rail numbers the rest in order, as the digit keys do. A tutorial step can
    // show more tools, so this is redone whenever the visible set or the phone dock's primary set changes.
    const key = TOOLS.map((t) => `${tools.visible(t.id) ? 1 : 0}${tools.primary(t.id) ? 1 : 0}`).join('');
    if (key !== this.toolsKey) {
      this.toolsKey = key;
      let n = 0;
      let extra = 0;
      for (const t of TOOLS) {
        const btn = this.toolButtons.get(t.id);
        if (!btn) continue;
        btn.hidden = !tools.visible(t.id);
        if (btn.hidden) continue;
        n++;
        const digit = n === 10 ? '0' : n < 10 ? String(n) : '';
        el(btn, '.key').textContent = digit;
        btn.title = digit ? `${t.label} (key ${digit})` : t.label;
        btn.dataset.primary = String(tools.primary(t.id));
        if (!tools.primary(t.id)) extra++;
      }
      el(root, '#more-tools').hidden = extra === 0;
    }
    for (const t of TOOLS) {
      const btn = this.toolButtons.get(t.id);
      if (!btn) continue;
      btn.disabled = !toolAllowed(t.id, phase);
      btn.setAttribute('aria-pressed', String(tools.active === t.id));
    }
    el(root, '#undo').hidden = this.undoId === null || this.game.orders.orders[this.undoId]?.status !== 'open';
    const evac = this.toolButtons.get('evacuate');
    const choice = el(root, '#evac-choice');
    choice.hidden = !tools.evacuateArmed() || phase === 'over' || game.crewSize < 2 || !!tools.taught;
    if (!choice.hidden) {
      const stay = Math.floor(game.crewSize / 2);
      el(choice, '#crew-count').textContent = `Evacuate · ${game.crewSize} workers`;
      el(choice, '#send-wave').textContent = `Send ${game.crewSize - stay} · Keep ${stay}`;
    }
    if (evac) {
      const label = evac.querySelector('.label');
      if (label) label.textContent = tools.evacuateArmed() ? 'Confirm evacuate' : 'Evacuate';
    }
    el(root, '#rail-note').textContent =
      phase === 'over'
        ? 'Orders closed'
        : tools.active !== 'pan'
          ? (TOOLS.find((t) => t.id === tools.active)?.hint ?? '')
          : phase === 'eruption'
            ? 'Emergency orders only'
            : '';

    const names = tools.paramsFor(tools.active);
    for (let slot = 0; slot < 2; slot++) {
      const box = el(root, `#step-${slot}`);
      const name = names[slot];
      box.hidden = name === undefined;
      if (name === undefined) continue;
      const [lo, hi] = tools.range(name);
      const value = tools.params[name];
      const label = PARAM_LABEL[name].toLowerCase();
      el(box, '.lbl').textContent = PARAM_LABEL[name];
      el(box, '.num').textContent = String(value);
      const dec = el<HTMLButtonElement>(box, '.dec');
      const inc = el<HTMLButtonElement>(box, '.inc');
      dec.disabled = value <= lo;
      inc.disabled = value >= hi;
      dec.setAttribute('aria-label', `Decrease ${label}`);
      inc.setAttribute('aria-label', `Increase ${label}`);
    }
    const isOrderTool = ORDER_TOOLS.includes(tools.active);
    el(root, '#step-priority').hidden = !isOrderTool;
    el(root, '#prio-val').textContent = String(tools.params.priority);

    this.updateCost(tools.readout());
  }

  // The readout under the rail, and a copy that floats above the finger while a drag is live so the hand never hides
  // it. A refused placement leads with a cross, so the reason does not rest on colour alone.
  private updateCost(readout: Readout | null): void {
    const cost = el(this.root, '#cost');
    const badge = el(this.root, '#drag-cost');
    cost.hidden = readout === null;
    const at = this.tools.pointer;
    badge.hidden = readout === null || at === null;
    if (!readout) return;
    const text = readout.tone === 'bad' ? `\u2715 ${readout.text}` : readout.text;
    cost.textContent = text;
    cost.dataset.tone = readout.tone;
    if (!at) return;
    badge.textContent = text;
    badge.dataset.tone = readout.tone;
    badge.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y - BADGE_LIFT)}px) translate(-50%, -100%)`;
  }

  private updatePlant(): void {
    const { game, root } = this;
    const plant = el(root, '#plant');
    // Without machines in the loadout there is nothing to hire or watch: the panel is not shown at all.
    const setup = (game.phase === 'survey' || game.phase === 'prepare') && this.caps.machines.length > 0;
    plant.hidden = !setup;
    if (!setup) return;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-hire]')) {
      const price = Number(b.dataset.price);
      b.disabled = !game.canAfford(price);
    }
    const fleet = el(root, '#fleet');
    for (const m of game.fleet.machines) {
      if (this.fleetRows.has(m.id)) continue;
      const item = document.createElement('li');
      const head = document.createElement('div');
      head.className = 'row-head';
      const name = document.createElement('span');
      name.className = 'kind';
      name.textContent = MACHINE_NAME[m.kind];
      const state = document.createElement('span');
      state.className = 'num';
      head.append(name, state);
      const bar = document.createElement('progress');
      bar.className = 'bar';
      bar.max = MACHINES[m.kind].fuelTank;
      const foot = document.createElement('div');
      foot.className = 'row-head';
      const refuel = button('Refuel');
      refuel.className = 'refuel';
      refuel.addEventListener('click', () => {
        if (!game.fleet.refuel(m.id)) this.flash('Cannot afford fuel');
      });
      const hint = document.createElement('p');
      hint.className = 'hint-line';
      foot.append(refuel);
      item.append(head, bar, foot, hint);
      fleet.append(item);
      this.fleetRows.set(m.id, { item, state, hint, bar, refuel });
    }
    for (const m of game.fleet.machines) {
      const row = this.fleetRows.get(m.id);
      if (!row) continue;
      const idle = m.alive && m.fuel > 0 && m.task === -1;
      const stateText = !m.alive ? 'destroyed' : m.fuel <= 0 ? 'out of fuel' : m.task === -1 ? 'idle' : 'working';
      row.item.dataset.state = stateText;
      row.state.textContent = stateText;
      row.bar.value = Math.max(0, m.fuel);
      row.hint.textContent = idle && this.hasOpenWork(m.kind) ? NO_ROUTE : '';
      const cost = (MACHINES[m.kind].fuelTank - m.fuel) * COSTS.fuelPerUnit;
      row.refuel.textContent = `Refuel ${cost}`;
      row.refuel.disabled = !m.alive || cost <= 0 || !game.canAfford(cost);
    }
  }

  // Whether open work exists that this kind of machine could take. Machines re-seek every tick, so an idle machine
  // with such work is idle because none of it is reachable. The fleet's drive rule is private, so this is the proxy.
  private hasOpenWork(kind: MachineKind): boolean {
    const { orders } = this.game;
    const open = orders.orders.filter((o) => o.status === 'open');
    if (kind === 'pump') return open.some((o) => o.kind === 'pump');
    if (kind === 'drill') return open.some((o) => o.kind === 'charge' && o.depth > 0 && o.fuse < 0);
    const want = kind === 'excavator' ? 'dig' : 'fill';
    return open.some((o) => isEarth(o) && o.tasks.some((tk) => !tk.done && tk.claimedBy < 0 && orders.modeOf(tk) === want));
  }

  private updateOrders(): void {
    const list = el(this.root, '#order-list');
    const shown = this.liveOrders().reverse();
    const key = `${this.game.phase}|${shown.map((o) => `${o.id}:${o.status}:${o.priority}:${o.fuse > 0 ? 1 : 0}`).join(',')}`;
    if (key !== this.listKey) {
      this.listKey = key;
      this.rows.clear();
      list.replaceChildren(...shown.map((o) => this.row(o)));
      const open = shown.filter((o) => o.status === 'open').length;
      const badge = el(this.root, '#orders-badge');
      badge.hidden = open === 0;
      badge.textContent = String(open);
      if (shown.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty';
        empty.textContent = 'No orders';
        list.append(empty);
      }
    }
    const tick = this.game.world.tick;
    let doneTasks = 0;
    for (const o of this.game.orders.orders) doneTasks += o.tasks.filter((t) => t.done).length;
    this.rate.record(tick, doneTasks);
    const perTick = this.rate.perTick();
    const crew = this.game.alive;
    for (const o of shown) {
      const row = this.rows.get(o.id);
      if (!row) continue;
      const total = o.tasks.length;
      const done = o.tasks.filter((t) => t.done).length;
      row.bar.max = Math.max(1, total);
      row.bar.value = total === 0 ? (o.status === 'done' ? 1 : 0) : done;
      row.count.textContent = this.countText(o, done, total);
      row.prio.textContent = String(o.priority);
      row.note.textContent = this.noteText(o, done, perTick, crew, tick);
    }
  }

  // The line under an order: its stop reason when it is stalled, else its ETA while work is moving.
  private noteText(o: Order, done: number, perTick: number, crew: number, tick: number): string {
    if (o.status !== 'open' || o.kind === 'charge' || o.kind === 'pump') return o.blocked ?? '';
    const seen = this.progressSeen.get(o.id);
    if (!seen || seen.done !== done) this.progressSeen.set(o.id, { done, tick });
    if (o.blocked) return o.blocked;
    const reason = stopReason(o, crew);
    if (reason) return reason;
    const stalledFor = tick - (this.progressSeen.get(o.id)?.tick ?? tick);
    if (stalledFor >= STALL_TICKS && this.game.phase === 'prepare') return 'stopped: no progress for 3 s';
    const remaining = remainingTasks(o);
    return remaining > 0 ? etaText(remaining, perTick) : '';
  }

  private countText(o: Order, done: number, total: number): string {
    if (o.kind === 'charge') {
      if (o.fuse > 0) return `lit ${Math.ceil(o.fuse / TICKS_PER_SECOND)}s`;
      return o.status === 'done' ? 'blown' : 'set';
    }
    if (o.kind === 'keep-clear') return 'in force';
    if (total === 0) return o.status === 'done' ? 'done' : 'pending';
    return `${done}/${total}`;
  }

  private row(o: Order): HTMLLIElement {
    const item = document.createElement('li');
    item.dataset.kind = o.kind;
    item.dataset.status = o.status;
    const head = document.createElement('div');
    head.className = 'row-head';
    const name = document.createElement('span');
    name.className = 'kind';
    name.textContent = KIND_NAME[o.kind];
    const param = keyParam(this.specs.get(o.id));
    if (param) {
      const dim = document.createElement('span');
      dim.className = 'param';
      dim.textContent = ` ${param}`;
      name.append(dim);
    }
    const count = document.createElement('span');
    count.className = 'count num';
    const prio = document.createElement('span');
    prio.className = 'num prio';
    head.append(name, count);
    if (o.status === 'open') {
      const pctl = document.createElement('span');
      pctl.className = 'step-ctl';
      const dec = button('-', { 'aria-label': `Lower priority of ${KIND_NAME[o.kind]} order` });
      const inc = button('+', { 'aria-label': `Raise priority of ${KIND_NAME[o.kind]} order` });
      dec.addEventListener('click', () => this.game.orders.setPriority(o.id, this.game.orders.orders[o.id].priority - 1));
      inc.addEventListener('click', () => this.game.orders.setPriority(o.id, this.game.orders.orders[o.id].priority + 1));
      pctl.append(dec, prio, inc);
      head.append(pctl);
      if (o.fuse < 0) {
        const cancel = button('Cancel', { 'aria-label': `Cancel ${KIND_NAME[o.kind]} order` });
        cancel.className = 'cancel';
        cancel.addEventListener('click', () => this.game.orders.cancel(o.id));
        head.append(cancel);
      }
    } else {
      head.append(prio);
    }
    if (o.kind === 'keep-clear' && o.status === 'done') {
      // A zone is in force from placement; Cancel lifts it.
      const cancel = button('Cancel', { 'aria-label': `Cancel ${KIND_NAME[o.kind]} order` });
      cancel.className = 'cancel';
      cancel.addEventListener('click', () => this.game.orders.cancel(o.id));
      head.append(cancel);
    }
    const bar = document.createElement('progress');
    bar.className = 'bar';
    const note = document.createElement('span');
    note.className = 'note order-note';
    item.append(head, bar, note);
    this.rows.set(o.id, { item, count, note, bar, prio });
    return item;
  }

  private updatePhaseBar(): void {
    const { game, session, root } = this;
    for (const g of root.querySelectorAll<HTMLElement>('.phase-bar .group[data-phase], .layers[data-phase]'))
      g.hidden = g.dataset.phase !== game.phase;
    const pause = session.paused ? 'Resume' : 'Pause';
    el(root, '#pause-prep').textContent = pause;
    el(root, '#pause-erupt').textContent = pause;
    for (const b of root.querySelectorAll<HTMLButtonElement>('button.speed'))
      b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === session.speed));
    el(root, '#tog-elev').setAttribute('aria-pressed', String(session.elevation));
    el(root, '#tog-flow').setAttribute('aria-pressed', String(session.flow));
    const forecastBtn = el<HTMLButtonElement>(root, '#tog-forecast');
    forecastBtn.hidden = !this.caps.forecast;
    forecastBtn.textContent = this.forecast.label;
    forecastBtn.setAttribute('aria-pressed', String(this.forecast.pressed));
  }

  // The Ready summary: shown only while the player is asked to confirm, and only during preparation.
  private updateReady(): void {
    const open = this.readyOpen && this.game.phase === 'prepare';
    const box = el(this.root, '#ready');
    box.hidden = !open;
    if (open) el(this.root, '#ready-text').textContent = readinessOf(this.game).summary;
  }

  // Focuses the primary action once the debrief is open, so Enter confirms it.
  focusPrimary(): void {
    const next = el<HTMLButtonElement>(this.root, '#next');
    (next.hidden ? el<HTMLButtonElement>(this.root, '#retry') : next).focus();
  }

  // Written once when the run settles. Practice runs bank nothing, so they show no earned line.
  showEnd(view: DebriefView): void {
    const { game, root } = this;
    const { settlement: result } = view;
    const end = el(root, '#end');
    end.hidden = false; // the camera refits to the free area, which must already count this panel
    const score = scoreOf(game);
    const mode = result.mode;
    const scored = mode === 'campaign' || mode === 'daily' || mode === 'series';
    const practice = mode === 'practice';
    const tutorial = mode === 'tutorial';
    end.dataset.result = game.saved ? 'saved' : 'lost';
    el(root, '#end-title').textContent = game.saved ? 'VILLAGE SAVED' : 'VILLAGE LOST';
    const medal = el(root, '#end-medal');
    medal.hidden = !(scored && game.saved && result.medal > 0);
    medal.textContent = MEDAL_NAMES[result.medal].toUpperCase();
    medal.dataset.medal = MEDAL_NAMES[result.medal];
    el(root, '#end-target').textContent = scored ? result.nextTarget : '';
    el(root, '#sc-saved').textContent = String(score.villagersSaved);
    el(root, '#sc-casualties').textContent = String(score.casualties);
    el(root, '#sc-building').textContent = String(score.buildingValue);
    el(root, '#sc-unspent').textContent = String(score.unspent);
    el(root, '#sc-total').textContent = String(result.score);
    el(root, '#end-earned').textContent = practice || tutorial ? '' : `Earned ${result.earned} · bank ${result.bank}`;
    el(root, '#end-par').textContent = result.par === null ? '' : parLine(game.spent, result.par);
    const bonus = el(root, '#end-bonus');
    bonus.hidden = result.objective === null;
    if (result.objective) {
      const { text, met } = result.objective;
      bonus.textContent = met
        ? `Bonus objective met (${text}): +${Math.round(OBJECTIVE_BONUS * 100)} % score`
        : `Bonus objective missed: ${text}`;
    }
    el(root, '#end-pb').textContent = pbLine(result, scored);
    const achievements = el(root, '#end-achievements');
    achievements.hidden = result.newAchievements.length === 0;
    achievements.replaceChildren(
      ...result.newAchievements.map((a) => {
        const li = document.createElement('li');
        li.textContent = `New achievement: ${a.title}`;
        return li;
      }),
    );
    const wrong = el(root, '#end-wrong');
    wrong.hidden = view.findings.length === 0;
    el(root, '#end-causes').replaceChildren(
      ...view.findings.map((f) => {
        const li = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = f.text;
        const show = button('Show me', { 'aria-label': `Show me: ${f.text}` });
        show.className = 'show-me';
        show.addEventListener('click', () => this.actions.look(f.x, f.z));
        li.append(text, show);
        return li;
      }),
    );
    const timeline = el(root, '#end-timeline');
    timeline.hidden = view.marks.length === 0;
    timeline.replaceChildren(
      ...view.marks.map((m) => {
        const tick = document.createElement('i');
        tick.className = `mark mark-${m.kind}`;
        tick.style.left = `${(m.at * 100).toFixed(1)}%`;
        return tick;
      }),
    );
    const counterEl = el(root, '#end-counter');
    const lost = !game.saved && mode === 'campaign' ? this.counter : null;
    counterEl.hidden = lost === null;
    counterEl.textContent = lost === null ? '' : counterLine(lost);
    const seriesEl = el(root, '#end-series');
    seriesEl.hidden = view.seriesLine === null;
    seriesEl.textContent = view.seriesLine ?? '';
    const note = practice
      ? 'Practice run: nothing is banked.'
      : tutorial
        ? 'Tutorial: nothing is banked.'
        : result.saveFailed
          ? 'Progress cannot be saved in this browser.'
          : '';
    el(root, '#end-note').textContent = note;
    const retryBtn = el(root, '#retry');
    retryBtn.textContent = view.retryLabel;
    retryBtn.title = 'Shortcut: R';
    const planBtn = el<HTMLButtonElement>(root, '#retry-plan');
    planBtn.disabled = view.planCount === 0;
    planBtn.title = view.planCount === 0 ? 'No Survey or Prepare orders to restore' : `Restores ${view.planCount} orders`;
    const nextBtn = el<HTMLButtonElement>(root, '#next');
    this.nextConfig = view.next?.config ?? null;
    nextBtn.hidden = view.next === null;
    nextBtn.textContent = view.next?.label ?? '';
    this.focusPrimary();
  }
}

// The personal-best line: a new best by how much, the best it beats, or nothing for a first result on a lost run.
function pbLine(result: Settlement, scored: boolean): string {
  if (!scored) return '';
  if (result.previousBest === 0) return result.score > 0 && result.medal > 0 ? 'First saved score here' : '';
  if (result.score > result.previousBest) return `New personal best: +${result.score - result.previousBest}`;
  return `Personal best ${result.previousBest}`;
}
