// Title menu, campaign list, achievements, settings and the Workshop, all in one overlay root. Starting a run is a
// callback to the app, which swaps the page's run in place; nothing here loads a URL.
import type { Volumes } from '../audio/math';
import { LEVELS, LEVEL_COUNT } from '../game/levels';
import { isCleared, campaignKeys } from '../game/meta';
import { ACHIEVEMENTS, MEDAL_NAMES, dailyStreak, newSeries, objectiveLabel, type Medal } from '../game/records';
import { ICONS, PORTRAITS } from './assets';
import { Workshop } from './shop';
import { campaignKey, type ProfileStore } from './progress';
import type { RunConfig } from './route';
import type { Settings } from './settings';
import { SettingsPanel, type SettingsActions } from './settings-panel';

type MenuView = 'menu' | 'campaign' | 'workshop' | 'achievements' | 'settings';

export interface MenuActions {
  start(config: RunConfig): void;
  settings: SettingsActions;
}

const MARKUP = `
<section class="panel-screen title-panel" data-view="menu" aria-labelledby="title-h">
  <div class="title-row">
    <img class="emblem" src="${ICONS.eruption}" alt="" width="64" height="64">
    <h1 id="title-h" class="title">CALDERA</h1>
  </div>
  <figure class="cast">
    <img class="portrait" src="${PORTRAITS.advisor.calm}" alt="" width="52" height="52">
    <figcaption class="premise">A volcano wakes above a village. Dig, wall and evacuate before the lava arrives.</figcaption>
  </figure>
  <nav class="menu-actions" aria-label="Modes">
    <button type="button" data-go="primary" class="primary"></button>
    <button type="button" data-go="campaign">Campaign</button>
    <button type="button" data-go="daily">Daily challenge</button>
    <button type="button" data-go="series">Rescue run</button>
    <button type="button" data-go="workshop">Workshop</button>
    <button type="button" data-go="achievements"></button>
    <button type="button" data-go="settings">Settings</button>
    <button type="button" data-go="tutorial">Tutorial</button>
  </nav>
  <p class="daily-line" data-daily></p>
  <p class="bank-line"><span class="lbl">Bank</span> <span class="num" data-bank></span></p>
  <p class="save-note" data-save-note hidden>progress cannot be saved in this browser</p>
</section>
<section class="panel-screen campaign-panel" data-view="campaign" hidden aria-labelledby="campaign-h">
  <header class="screen-head">
    <h2 id="campaign-h">Campaign</h2>
    <span class="bank-line"><span class="lbl">Bank</span> <span class="num" data-bank></span></span>
    <span class="medal-total" data-medals></span>
    <button type="button" data-back>Back</button>
  </header>
  <table class="levels">
    <thead><tr><th>Level</th><th>Medal</th><th>Bonus objective</th><th class="num">Best</th><th class="num">Attempts</th><th class="num">Budget</th><th class="num">Par</th><th>Status</th></tr></thead>
    <tbody data-rows></tbody>
  </table>
  <p class="save-note" data-save-note hidden>progress cannot be saved in this browser</p>
</section>
<section class="panel-screen achievements-panel" data-view="achievements" hidden aria-labelledby="ach-h">
  <header class="screen-head">
    <h2 id="ach-h" data-ach-title></h2>
    <button type="button" data-back>Back</button>
  </header>
  <ul class="achievement-list" data-ach-rows></ul>
</section>
<section class="panel-screen settings-panel-screen" data-view="settings" hidden aria-labelledby="set-h">
  <header class="screen-head">
    <h2 id="set-h">Settings</h2>
    <button type="button" data-back>Back</button>
  </header>
  <div class="settings-slot"></div>
</section>
<section class="panel-screen workshop-panel" data-view="workshop" hidden></section>
<p class="menu-foot">Mouse: drag to pan, wheel to zoom, click a tool then the island. Keys: Q / E turn, F fit, 1-9 and 0 tools, Space pause, Esc back.</p>`;

const MEDAL_GLYPH: Record<Medal, string> = { 0: '-', 1: 'Bronze', 2: 'Silver', 3: 'Gold' };

// The campaign level the player should play next: the first unlocked level not yet cleared, or null when all are.
export function nextUnbeaten(isCleared: (index: number) => boolean): number | null {
  for (let i = 0; i < LEVEL_COUNT; i++) {
    const unlocked = i === 0 || isCleared(i - 1);
    if (unlocked && !isCleared(i)) return i;
  }
  return null;
}

export class Menu {
  private view: MenuView = 'menu';
  private readonly root: HTMLElement;
  private readonly store: ProfileStore;
  private readonly today: string;
  private readonly actions: MenuActions;
  private readonly workshop: Workshop;
  private readonly settingsPanel: SettingsPanel;
  private opener: HTMLElement | null = null;

  // today is the local date the daily button plays. It is read once by the caller, not here.
  constructor(root: HTMLElement, store: ProfileStore, today: string, actions: MenuActions, settings: Settings, volumes: Volumes) {
    this.root = root;
    this.store = store;
    this.today = today;
    this.actions = actions;
    root.innerHTML = MARKUP;
    this.workshop = new Workshop(this.section('workshop'), store);
    const slot = this.section('settings').querySelector<HTMLElement>('.settings-slot');
    if (!slot) throw new Error('missing settings slot');
    this.settingsPanel = new SettingsPanel(slot, settings, volumes, actions.settings);
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-go]'))
      b.addEventListener('click', () => this.go(b.dataset.go ?? '', b));
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-back]')) b.addEventListener('click', () => this.show('menu'));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.view !== 'menu' && !root.hidden) this.show('menu');
    });
    this.renderBank();
    this.renderTitle();
  }

  get screen(): MenuView {
    return this.view;
  }

  // Mirrors a setting changed elsewhere (the top-bar mute button).
  setSettings(s: Settings): void {
    this.settingsPanel.setSettings(s);
  }

  // Redraws the visible view from the profile (after a save from another tab, or a finished run).
  refresh(): void {
    this.renderBank();
    this.renderTitle();
    if (this.view === 'campaign') this.renderCampaign();
    if (this.view === 'achievements') this.renderAchievements();
    if (this.view === 'workshop') this.workshop.render();
  }

  private section(view: MenuView): HTMLElement {
    const found = this.root.querySelector<HTMLElement>(`[data-view="${view}"]`);
    if (!found) throw new Error(`missing menu view ${view}`);
    return found;
  }

  private tutorialDone(): boolean {
    const p = this.store.current;
    return p.achievements.includes('tutorial') || Object.values(p.levels).some((r) => r.cleared);
  }

  private go(target: string, opener: HTMLElement): void {
    if (target === 'primary') {
      if (!this.tutorialDone()) this.actions.start({ kind: 'tutorial', autoplan: false });
      else {
        const next = nextUnbeaten((i) => isCleared(this.store.current, campaignKey(i)));
        if (next === null) this.show('campaign');
        else this.actions.start({ kind: 'campaign', level: next, autoplan: false });
      }
      return;
    }
    if (target === 'daily') {
      this.actions.start({ kind: 'daily', date: this.today });
      return;
    }
    if (target === 'series') {
      this.actions.start({ kind: 'series', seriesKey: this.today, series: newSeries(this.today, LEVEL_COUNT), seriesTotal: 0, autoplan: false });
      return;
    }
    if (target === 'tutorial') {
      this.actions.start({ kind: 'tutorial', autoplan: false });
      return;
    }
    this.opener = opener;
    if (target === 'campaign' || target === 'workshop' || target === 'achievements' || target === 'settings') this.show(target);
  }

  // Shows one view. Returning to the title restores focus to the button that opened the view.
  show(view: MenuView): void {
    this.view = view;
    for (const v of ['menu', 'campaign', 'workshop', 'achievements', 'settings'] as const) this.section(v).hidden = v !== view;
    if (view === 'menu') this.renderTitle();
    if (view === 'campaign') this.renderCampaign();
    if (view === 'achievements') this.renderAchievements();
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

  // The primary button (Tutorial first, then Continue), the achievement count and today's Daily line.
  private renderTitle(): void {
    const p = this.store.current;
    const primary = this.section('menu').querySelector<HTMLButtonElement>('button.primary');
    if (primary) {
      if (!this.tutorialDone()) primary.textContent = 'Tutorial';
      else {
        const next = nextUnbeaten((i) => isCleared(p, campaignKey(i)));
        primary.textContent = next === null ? 'Campaign complete' : `Continue: level ${next + 1}`;
      }
    }
    // Until the tutorial is done it is the primary button, so the nav entry for it is hidden (no duplicate name).
    const tutorialBtn = this.section('menu').querySelector<HTMLButtonElement>('[data-go="tutorial"]');
    if (tutorialBtn) tutorialBtn.hidden = !this.tutorialDone();
    const ach = this.section('menu').querySelector<HTMLButtonElement>('[data-go="achievements"]');
    if (ach) ach.textContent = `Achievements ${p.achievements.length}/${ACHIEVEMENTS.length}`;
    const daily = this.section('menu').querySelector<HTMLElement>('[data-daily]');
    if (daily) {
      const record = p.dailies[this.today];
      const streak = dailyStreak(p.dailies, this.today);
      const played = record
        ? `Today: best ${record.bestScore}, ${record.attempts} ${record.attempts === 1 ? 'attempt' : 'attempts'}`
        : 'Today: not played yet';
      daily.textContent = `${played} · streak ${streak} ${streak === 1 ? 'day' : 'days'}`;
    }
  }

  private renderAchievements(): void {
    const p = this.store.current;
    const title = this.section('achievements').querySelector<HTMLElement>('[data-ach-title]');
    if (title) title.textContent = `Achievements ${p.achievements.length}/${ACHIEVEMENTS.length}`;
    const list = this.section('achievements').querySelector<HTMLElement>('[data-ach-rows]');
    if (!list) throw new Error('missing achievement rows');
    list.replaceChildren(
      ...ACHIEVEMENTS.map((a) => {
        const li = document.createElement('li');
        const got = p.achievements.includes(a.id);
        li.className = got ? 'unlocked' : 'locked';
        const name = document.createElement('strong');
        name.textContent = a.title;
        const state = document.createElement('span');
        state.className = 'ach-state';
        state.textContent = got ? 'Unlocked' : 'Locked';
        const hint = document.createElement('p');
        hint.textContent = a.hint;
        li.append(name, state, hint);
        return li;
      }),
    );
  }

  private renderCampaign(): void {
    const body = this.section('campaign').querySelector<HTMLElement>('[data-rows]');
    if (!body) throw new Error('missing campaign rows');
    const p = this.store.current;
    const keys = campaignKeys();
    const medals = keys.map((k) => p.levels[k]?.bestMedal ?? 0);
    const total = medals.reduce<number>((sum, m) => sum + m, 0);
    const gold = medals.filter((m) => m === 3).length;
    const totals = this.section('campaign').querySelector<HTMLElement>('[data-medals]');
    if (totals) totals.textContent = `Medals ${total} · Gold ${gold}`;
    const next = nextUnbeaten((i) => isCleared(p, keys[i]));
    body.replaceChildren(
      ...LEVELS.map((entry, index) => {
        const rec = p.levels[keys[index]];
        const best = p.best[campaignKey(index)] ?? 0;
        const medal = rec?.bestMedal ?? 0;
        // Level N+1 opens once level N is beaten; level 1 is always open.
        const unlocked = index === 0 || isCleared(p, campaignKey(index - 1));
        const beaten = isCleared(p, campaignKey(index));
        const tr = document.createElement('tr');
        if (index === next) tr.className = 'next';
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
        const medalTd = cell(MEDAL_GLYPH[medal as Medal], `medal medal-${medal}`);
        medalTd.dataset.medal = MEDAL_NAMES[medal];
        const status = document.createElement('td');
        status.textContent = !unlocked ? `locked: clear level ${index} first` : beaten ? 'cleared' : index === next ? 'next' : 'open';
        status.className = !unlocked ? 'locked' : beaten ? 'cleared' : '';
        tr.append(
          levelTd,
          medalTd,
          cell(objectiveLabel(index, entry.seed, entry.hazards), 'bonus'),
          cell(best > 0 ? String(best) : '-'),
          cell(String(rec?.attempts ?? 0)),
          cell(String(entry.budget)),
          cell(String(entry.par)),
          status,
        );
        return tr;
      }),
    );
  }
}
