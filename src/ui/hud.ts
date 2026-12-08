// Plain DOM HUD over the canvas. Static markup is built once; per-frame updates patch text and attributes in place,
// and the order list is rebuilt only when an order is added, cancelled, re-prioritised or fused.
import type { Game } from '../game/game';
import type { Order } from '../game/orders';
import { ORDER_TOOLS, PARAM_RANGE, TOOLS, TOOL_PARAM, toolAllowed, type Tools } from './tools';

export const SPEEDS = [1, 2, 4] as const;
export type Speed = (typeof SPEEDS)[number];

// UI state the HUD and the frame loop share.
export interface Session {
  speed: Speed;
  paused: boolean;
  elevation: boolean;
  flow: boolean;
}

const TICKS_PER_SECOND = 30;
const PHASE_NAME = { survey: 'SURVEY', prepare: 'PREPARATION', eruption: 'ERUPTION', over: 'OVER' } as const;
const KIND_NAME: Record<Order['kind'], string> = {
  trench: 'Trench',
  berm: 'Berm',
  dam: 'Dam',
  road: 'Road',
  charge: 'Charge',
  pump: 'Pump',
  evacuate: 'Evacuate',
};
const FLASH_MS = 1600;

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

const railButtons = TOOLS.map(
  (t, i) =>
    `<button type="button" data-tool="${t.id}" title="${t.label} (key ${i + 1})" aria-pressed="false">` +
    `<span class="key" aria-hidden="true">${i + 1}</span><span class="label">${t.label}</span></button>`,
).join('');

const MARKUP = `
<header class="top">
  <div class="brand">CALDERA</div>
  <div class="stat"><span class="lbl">Seed</span><span class="val num" id="seed"></span></div>
  <div class="stat"><span class="lbl">Phase</span><span class="val" id="phase"></span><span class="val num" id="clock"></span></div>
  <div class="stat"><span class="lbl">Alive</span><span class="val num" id="alive"></span></div>
  <div class="stat"><span class="lbl">Evacuated</span><span class="val num" id="evacuated"></span></div>
  <div class="stat"><span class="lbl">Dead</span><span class="val num" id="dead"></span></div>
  <div class="stat"><span class="lbl">Buildings</span><span class="val num" id="buildings"></span></div>
</header>
<nav class="rail" aria-label="Order tools">
  <div class="rail-tools">${railButtons}</div>
  <p class="note" id="rail-note"></p>
  <div class="stepper" id="step-param" hidden>
    <span class="lbl" id="param-label"></span>
    <span class="step-ctl"><button type="button" id="param-dec" aria-label="Decrease parameter">-</button><span class="num" id="param-val"></span><button type="button" id="param-inc" aria-label="Increase parameter">+</button></span>
  </div>
  <div class="stepper" id="step-priority" hidden>
    <span class="lbl">Priority</span>
    <span class="step-ctl"><button type="button" id="prio-dec" aria-label="Decrease new order priority">-</button><span class="num" id="prio-val"></span><button type="button" id="prio-inc" aria-label="Increase new order priority">+</button></span>
  </div>
</nav>
<aside class="orders" aria-label="Orders">
  <h2 class="lbl">Orders</h2>
  <ol id="order-list"></ol>
  <p class="flash" id="flash" role="status"></p>
</aside>
<p class="hint" id="hint">Survey the island. Place orders, then begin preparation.</p>
<footer class="phase-bar">
  <div class="group" data-phase="survey">
    <button type="button" id="begin">Begin preparation</button>
    <button type="button" id="tog-elev" aria-pressed="false">Elevation</button>
    <button type="button" id="tog-flow" aria-pressed="false">Flow</button>
  </div>
  <div class="group" data-phase="prepare">
    <button type="button" id="pause-prep">Pause</button>
    <button type="button" class="speed" data-speed="1" aria-pressed="false">1x</button>
    <button type="button" class="speed" data-speed="2" aria-pressed="false">2x</button>
    <button type="button" class="speed" data-speed="4" aria-pressed="false">4x</button>
    <button type="button" id="trigger">Trigger eruption now</button>
  </div>
  <div class="group" data-phase="eruption">
    <button type="button" id="pause-erupt">Pause</button>
  </div>
</footer>
<section class="end" id="end" hidden aria-live="polite">
  <h1 id="end-title"></h1>
  <table>
    <tr><th>Villagers alive</th><td class="num" id="end-alive"></td></tr>
    <tr><th>Evacuated</th><td class="num" id="end-evac"></td></tr>
    <tr><th>Dead</th><td class="num" id="end-dead"></td></tr>
    <tr><th>Buildings standing</th><td class="num" id="end-bld"></td></tr>
    <tr><th>Value saved</th><td class="num" id="end-value"></td></tr>
  </table>
  <div class="end-actions">
    <button type="button" id="retry">Retry seed</button>
    <button type="button" id="next">Next seed</button>
  </div>
</section>`;

interface OrderRow {
  item: HTMLLIElement;
  count: HTMLSpanElement;
  bar: HTMLProgressElement;
  prio: HTMLSpanElement;
}

export class Hud {
  private readonly game: Game;
  private readonly tools: Tools;
  private readonly session: Session;
  private readonly root: HTMLElement;
  private readonly toolButtons = new Map<string, HTMLButtonElement>();
  private readonly rows = new Map<number, OrderRow>();
  private listKey = '';
  private flashTimer = 0;

  constructor(root: HTMLElement, game: Game, tools: Tools, session: Session) {
    this.root = root;
    this.game = game;
    this.tools = tools;
    this.session = session;
    root.innerHTML = MARKUP;
    for (const t of TOOLS) this.toolButtons.set(t.id, el(root, `button[data-tool="${t.id}"]`));
    this.bind();
  }

  flash(message: string): void {
    el(this.root, '#flash').textContent = message;
    window.clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => {
      el(this.root, '#flash').textContent = '';
    }, FLASH_MS);
  }

  update(): void {
    this.tools.sync();
    this.updateTopBar();
    this.updateRail();
    this.updateOrders();
    this.updatePhaseBar();
    const { phase } = this.game;
    el(this.root, '#hint').hidden = phase !== 'survey' || this.liveOrders().length > 0;
    el(this.root, '#end').hidden = phase !== 'over';
    if (phase === 'over') this.updateEnd();
  }

  private bind(): void {
    const { root, game, tools, session } = this;
    for (const t of TOOLS) {
      this.toolButtons.get(t.id)?.addEventListener('click', () => tools.press(t.id));
    }
    const step = (id: string, fn: (delta: number) => void): void => {
      el(root, `#${id}-dec`).addEventListener('click', () => fn(-1));
      el(root, `#${id}-inc`).addEventListener('click', () => fn(1));
    };
    step('param', (d) => {
      const name = TOOL_PARAM[tools.active];
      if (name) tools.adjust(name, d);
    });
    step('prio', (d) => tools.adjust('priority', d));
    el(root, '#begin').addEventListener('click', () => {
      session.paused = false;
      game.startPrepare();
    });
    el(root, '#trigger').addEventListener('click', () => game.startEruption());
    for (const id of ['pause-prep', 'pause-erupt']) {
      el(root, `#${id}`).addEventListener('click', () => {
        session.paused = !session.paused;
      });
    }
    for (const b of root.querySelectorAll<HTMLButtonElement>('button.speed'))
      b.addEventListener('click', () => {
        session.speed = Number(b.dataset.speed) as Speed;
        session.paused = false;
      });
    el(root, '#tog-elev').addEventListener('click', () => {
      session.elevation = !session.elevation;
    });
    el(root, '#tog-flow').addEventListener('click', () => {
      session.flow = !session.flow;
    });
    el(root, '#retry').addEventListener('click', () => location.reload());
    el(root, '#next').addEventListener('click', () => {
      const params = new URLSearchParams(location.search);
      params.set('seed', String(game.level.seed + 1));
      location.assign(`?${params.toString()}`);
    });
  }

  private liveOrders(): Order[] {
    return this.game.orders.orders.filter((o) => o.status !== 'cancelled');
  }

  private updateTopBar(): void {
    const { game, root } = this;
    const { phase } = game;
    const total = phase === 'prepare' ? game.level.prepTicks : phase === 'eruption' ? game.level.eruptionTicks : 0;
    el(root, '#seed').textContent = String(game.level.seed);
    el(root, '#phase').textContent = PHASE_NAME[phase];
    el(root, '#clock').textContent =
      phase === 'survey' ? '--:--' : phase === 'over' ? '00:00' : clock(Math.max(0, total - game.phaseTick));
    el(root, '#alive').textContent = String(game.alive);
    el(root, '#evacuated').textContent = String(game.evacuated);
    el(root, '#dead').textContent = String(game.dead);
    const standing = game.buildings.filter((b) => !b.destroyed).length;
    el(root, '#buildings').textContent = `${standing} / ${game.buildings.length}`;
  }

  private updateRail(): void {
    const { game, tools, root } = this;
    const { phase } = game;
    for (const t of TOOLS) {
      const btn = this.toolButtons.get(t.id);
      if (!btn) continue;
      btn.disabled = !toolAllowed(t.id, phase);
      btn.setAttribute('aria-pressed', String(tools.active === t.id));
    }
    const evac = this.toolButtons.get('evacuate');
    if (evac) {
      const label = evac.querySelector('.label');
      if (label) label.textContent = tools.evacuateArmed() ? 'Confirm evacuate' : 'Evacuate';
    }
    el(root, '#rail-note').textContent =
      phase === 'eruption' ? 'Emergency orders only' : phase === 'over' ? 'Orders closed' : '';

    const param = TOOL_PARAM[tools.active];
    const stepper = el(root, '#step-param');
    stepper.hidden = param === undefined;
    if (param) {
      const [lo, hi] = PARAM_RANGE[param];
      el(root, '#param-label').textContent = param.toUpperCase();
      el(root, '#param-val').textContent = String(tools.params[param]);
      el<HTMLButtonElement>(root, '#param-dec').disabled = tools.params[param] <= lo;
      el<HTMLButtonElement>(root, '#param-inc').disabled = tools.params[param] >= hi;
    }
    const isOrderTool = ORDER_TOOLS.includes(tools.active);
    el(root, '#step-priority').hidden = !isOrderTool;
    el(root, '#prio-val').textContent = String(tools.params.priority);
  }

  private updateOrders(): void {
    const list = el(this.root, '#order-list');
    const shown = this.liveOrders().reverse();
    const key = `${this.game.phase}|${shown.map((o) => `${o.id}:${o.status}:${o.priority}:${o.fuse > 0 ? 1 : 0}`).join(',')}`;
    if (key !== this.listKey) {
      this.listKey = key;
      this.rows.clear();
      list.replaceChildren(...shown.map((o) => this.row(o)));
      if (shown.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty';
        empty.textContent = 'No orders';
        list.append(empty);
      }
    }
    for (const o of shown) {
      const row = this.rows.get(o.id);
      if (!row) continue;
      const total = o.tasks.length;
      const done = o.tasks.filter((t) => t.done).length;
      row.bar.max = Math.max(1, total);
      row.bar.value = total === 0 ? (o.status === 'done' ? 1 : 0) : done;
      row.count.textContent = this.countText(o, done, total);
      row.prio.textContent = String(o.priority);
    }
  }

  private countText(o: Order, done: number, total: number): string {
    if (o.kind === 'charge') {
      if (o.fuse > 0) return `lit ${Math.ceil(o.fuse / TICKS_PER_SECOND)}s`;
      return o.status === 'done' ? 'blown' : 'set';
    }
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
    const bar = document.createElement('progress');
    bar.className = 'bar';
    item.append(head, bar);
    this.rows.set(o.id, { item, count, bar, prio });
    return item;
  }

  private updatePhaseBar(): void {
    const { game, session, root } = this;
    for (const g of root.querySelectorAll<HTMLElement>('.phase-bar .group'))
      g.hidden = g.dataset.phase !== game.phase;
    const pause = session.paused ? 'Resume' : 'Pause';
    el(root, '#pause-prep').textContent = pause;
    el(root, '#pause-erupt').textContent = pause;
    for (const b of root.querySelectorAll<HTMLButtonElement>('button.speed'))
      b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === session.speed));
    el(root, '#tog-elev').setAttribute('aria-pressed', String(session.elevation));
    el(root, '#tog-flow').setAttribute('aria-pressed', String(session.flow));
  }

  private updateEnd(): void {
    const { game, root } = this;
    const end = el(root, '#end');
    end.dataset.result = game.saved ? 'saved' : 'lost';
    el(root, '#end-title').textContent = game.saved ? 'VILLAGE SAVED' : 'VILLAGE LOST';
    el(root, '#end-alive').textContent = String(game.alive);
    el(root, '#end-evac').textContent = String(game.evacuated);
    el(root, '#end-dead').textContent = String(game.dead);
    el(root, '#end-bld').textContent = `${game.buildings.filter((b) => !b.destroyed).length} / ${game.buildings.length}`;
    el(root, '#end-value').textContent = `${game.buildingValueStanding} / ${game.buildingValueTotal}`;
  }
}
