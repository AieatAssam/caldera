// The pause menu (Esc or P over a run): resume, retry, retry with plan, settings and the menu. The run's seed lives
// here, out of the top bar. Settings are the shared panel (sound, mute, motion, render scale, credits).
import type { Volumes } from '../audio/math';
import { type Settings } from './settings';
import { SettingsPanel } from './settings-panel';

export interface PauseActions {
  resume(): void;
  retry(withPlan: boolean): void;
  menu(): void;
  settings(next: Settings): void;
  volumes(next: Volumes): void;
}

const MARKUP = `
<section class="pause-panel" aria-labelledby="pause-h">
  <h1 id="pause-h">Paused</h1>
  <p class="pause-seed"><span class="lbl">Seed</span> <span class="num" id="seed"></span></p>
  <div class="pause-actions">
    <button type="button" data-act="resume">Resume</button>
    <button type="button" data-act="retry">Retry</button>
    <button type="button" data-act="plan">Retry with my plan</button>
    <button type="button" data-act="settings" aria-expanded="false">Settings</button>
    <button type="button" data-act="menu">Menu</button>
  </div>
  <div class="pause-settings" hidden></div>
  <p class="note">Esc or P resumes.</p>
</section>`;

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing pause element ${selector}`);
  return found;
}

export class PauseMenu {
  private readonly root: HTMLElement;
  private readonly panel: SettingsPanel;
  private isShown = false;

  constructor(root: HTMLElement, actions: PauseActions, settings: Settings, volumes: Volumes) {
    this.root = root;
    root.innerHTML = MARKUP;
    el(root, '[data-act="resume"]').addEventListener('click', () => actions.resume());
    el(root, '[data-act="retry"]').addEventListener('click', () => actions.retry(false));
    el(root, '[data-act="plan"]').addEventListener('click', () => actions.retry(true));
    el(root, '[data-act="menu"]').addEventListener('click', () => actions.menu());
    el(root, '[data-act="settings"]').addEventListener('click', () => {
      const box = el(root, '.pause-settings');
      box.hidden = !box.hidden;
      el(root, '[data-act="settings"]').setAttribute('aria-expanded', String(!box.hidden));
    });
    this.panel = new SettingsPanel(el(root, '.pause-settings'), settings, volumes, {
      settings: (s) => actions.settings(s),
      volumes: (v) => actions.volumes(v),
    });
  }

  get isOpen(): boolean {
    return this.isShown;
  }

  // Mirrors a setting changed elsewhere (the top-bar mute button).
  setSettings(s: Settings): void {
    this.panel.setSettings(s);
  }

  // The seed of the run on screen, shown in the panel.
  setSeed(seed: number): void {
    el(this.root, '#seed').textContent = String(seed);
  }

  // Opens over a run. planCount is how many orders retry-with-plan would restore (0 disables that button).
  show(planCount: number): void {
    this.isShown = true;
    this.root.hidden = false;
    const plan = el<HTMLButtonElement>(this.root, '[data-act="plan"]');
    plan.disabled = planCount === 0;
    plan.title = planCount === 0 ? 'No Survey or Prepare orders to restore' : `Restores ${planCount} orders`;
    el<HTMLButtonElement>(this.root, '[data-act="resume"]').focus();
  }

  close(): void {
    this.isShown = false;
    this.root.hidden = true;
  }
}
