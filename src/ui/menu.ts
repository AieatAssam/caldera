// Title menu, campaign list and the Workshop, all in one overlay root. Starting a run is a callback to the app, which
// swaps the page's run in place; nothing here loads a URL.
import { LEVELS } from '../game/levels';
import { Workshop } from './shop';
import { campaignKey, type ProfileStore } from './progress';
import type { RunConfig } from './route';

type MenuView = 'menu' | 'campaign' | 'workshop';

export interface MenuActions {
  start(config: RunConfig): void;
}

const MARKUP = `
<section class="panel-screen title-panel" data-view="menu" aria-labelledby="title-h">
  <h1 id="title-h" class="title">CALDERA</h1>
  <p class="premise">A volcano wakes above a village. Dig, wall and evacuate before the lava arrives.</p>
  <nav class="menu-actions" aria-label="Modes">
    <button type="button" data-go="campaign">Campaign</button>
    <button type="button" data-go="daily">Daily challenge</button>
    <button type="button" data-go="workshop">Workshop</button>
  </nav>
  <p class="bank-line"><span class="lbl">Bank</span> <span class="num" data-bank></span></p>
  <p class="save-note" data-save-note hidden>progress cannot be saved in this browser</p>
</section>
<section class="panel-screen campaign-panel" data-view="campaign" hidden aria-labelledby="campaign-h">
  <header class="screen-head">
    <h2 id="campaign-h">Campaign</h2>
    <span class="bank-line"><span class="lbl">Bank</span> <span class="num" data-bank></span></span>
    <button type="button" data-back>Back</button>
  </header>
  <table class="levels">
    <thead><tr><th>Level</th><th class="num">Seed</th><th class="num">Budget</th><th class="num">Par</th><th class="num">Best</th><th>Status</th></tr></thead>
    <tbody data-rows></tbody>
  </table>
  <p class="save-note" data-save-note hidden>progress cannot be saved in this browser</p>
</section>
<section class="panel-screen workshop-panel" data-view="workshop" hidden></section>
<p class="menu-foot">Mouse: drag to pan, wheel to zoom, click a tool then the island. Keys: Q / E turn, F fit, 1-9 tools, Space pause, Esc back.</p>`;

export class Menu {
  private view: MenuView = 'menu';
  private readonly root: HTMLElement;
  private readonly store: ProfileStore;
  private readonly today: string;
  private readonly actions: MenuActions;
  private readonly workshop: Workshop;
  private opener: HTMLElement | null = null;

  // today is the local date the daily button plays. It is read once by the caller, not here.
  constructor(root: HTMLElement, store: ProfileStore, today: string, actions: MenuActions) {
    this.root = root;
    this.store = store;
    this.today = today;
    this.actions = actions;
    root.innerHTML = MARKUP;
    // The tutorial leads the title menu until the profile has a result; after that it sits at the end.
    const tutorial = document.createElement('button');
    tutorial.type = 'button';
    tutorial.dataset.go = 'tutorial';
    tutorial.textContent = 'Tutorial';
    const actionsRow = this.section('menu').querySelector<HTMLElement>('.menu-actions');
    if (!actionsRow) throw new Error('missing menu actions');
    if (Object.keys(store.current.best).length === 0) actionsRow.prepend(tutorial);
    else actionsRow.append(tutorial);
    this.workshop = new Workshop(this.section('workshop'), store);
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-go]'))
      b.addEventListener('click', () => this.go(b.dataset.go ?? '', b));
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-back]')) b.addEventListener('click', () => this.show('menu'));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.view !== 'menu' && !root.hidden) this.show('menu');
    });
    this.renderBank();
  }

  get screen(): MenuView {
    return this.view;
  }

  // Redraws the visible view from the profile (after a save from another tab, or a finished run).
  refresh(): void {
    this.renderBank();
    if (this.view === 'campaign') this.renderCampaign();
    if (this.view === 'workshop') this.workshop.render();
  }

  private section(view: MenuView): HTMLElement {
    const found = this.root.querySelector<HTMLElement>(`[data-view="${view}"]`);
    if (!found) throw new Error(`missing menu view ${view}`);
    return found;
  }

  private go(target: string, opener: HTMLElement): void {
    if (target === 'daily') {
      this.actions.start({ kind: 'daily', date: this.today });
      return;
    }
    if (target === 'tutorial') {
      this.actions.start({ kind: 'tutorial', autoplan: false });
      return;
    }
    this.opener = opener;
    if (target === 'campaign' || target === 'workshop') this.show(target);
  }

  // Shows one view. Returning to the title restores focus to the button that opened the view.
  show(view: MenuView): void {
    this.view = view;
    for (const v of ['menu', 'campaign', 'workshop'] as const) this.section(v).hidden = v !== view;
    if (view === 'campaign') this.renderCampaign();
    if (view === 'workshop') this.workshop.render();
    this.renderBank();
    const first = this.section(view).querySelector<HTMLElement>('button, h1');
    if (view === 'menu') {
      const back = this.opener;
      if (back?.isConnected) back.focus();
      else first?.focus();
    } else first?.focus();
  }

  private renderBank(): void {
    const text = String(this.store.current.bank);
    for (const n of this.root.querySelectorAll<HTMLElement>('[data-bank]')) n.textContent = text;
    for (const n of this.root.querySelectorAll<HTMLElement>('[data-save-note]')) n.hidden = !this.store.saveFailed;
  }

  private renderCampaign(): void {
    const body = this.section('campaign').querySelector<HTMLElement>('[data-rows]');
    if (!body) throw new Error('missing campaign rows');
    const p = this.store.current;
    body.replaceChildren(
      ...LEVELS.map((entry, index) => {
        const best = p.best[campaignKey(index)] ?? 0;
        // Level N+1 opens once level N has a banked score; level 0 is always open.
        const unlocked = index === 0 || (p.best[campaignKey(index - 1)] ?? 0) > 0;
        const reason = unlocked ? '' : `clear level ${index} first`;
        const tr = document.createElement('tr');
        const cell = (text: string, cls = 'num'): HTMLTableCellElement => {
          const td = document.createElement('td');
          td.className = cls;
          td.textContent = text;
          return td;
        };
        const levelTd = document.createElement('td');
        const play = document.createElement('button');
        play.type = 'button';
        play.textContent = `Level ${index + 1}`;
        play.disabled = !unlocked;
        play.addEventListener('click', () => this.actions.start({ kind: 'campaign', level: index, autoplan: false }));
        levelTd.append(play);
        const status = document.createElement('td');
        status.textContent = unlocked ? (best > 0 ? 'cleared' : 'open') : `locked: ${reason}`;
        status.className = !unlocked ? 'locked' : best > 0 ? 'cleared' : '';
        tr.append(levelTd, cell(String(entry.seed)), cell(String(entry.budget)), cell(String(entry.par)), cell(best > 0 ? String(best) : '-'), status);
        return tr;
      }),
    );
  }
}
