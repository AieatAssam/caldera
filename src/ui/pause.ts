// The pause menu (Esc or P over a run): resume, retry, retry with plan, settings and the menu. The run's seed lives
// here, out of the top bar. Settings hold only what the game does today: the motion override and the render resolution.
import { type MotionSetting, type ResolutionSetting, type Settings } from './settings';

export interface PauseActions {
  resume(): void;
  retry(withPlan: boolean): void;
  menu(): void;
  settings(next: Settings): void;
}

const MOTION_ORDER: readonly MotionSetting[] = ['system', 'reduced', 'full'];
const MOTION_LABEL: Record<MotionSetting, string> = { system: 'System', reduced: 'Reduced', full: 'Full' };
const RESOLUTION_ORDER: readonly ResolutionSetting[] = ['auto', 'low'];
const RESOLUTION_LABEL: Record<ResolutionSetting, string> = { auto: 'Auto', low: 'Low (1x)' };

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
  <div class="pause-settings" hidden>
    <button type="button" data-set="motion"></button>
    <button type="button" data-set="resolution"></button>
    <p class="note">Reduced motion shortens camera moves and skips the quake shake.</p>
  </div>
  <p class="note">Esc or P resumes.</p>
</section>`;

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing pause element ${selector}`);
  return found;
}

export class PauseMenu {
  private readonly root: HTMLElement;
  private readonly actions: PauseActions;
  private settings: Settings;
  private isShown = false;

  constructor(root: HTMLElement, actions: PauseActions, settings: Settings) {
    this.root = root;
    this.actions = actions;
    this.settings = settings;
    root.innerHTML = MARKUP;
    el(root, '[data-act="resume"]').addEventListener('click', () => this.actions.resume());
    el(root, '[data-act="retry"]').addEventListener('click', () => this.actions.retry(false));
    el(root, '[data-act="plan"]').addEventListener('click', () => this.actions.retry(true));
    el(root, '[data-act="menu"]').addEventListener('click', () => this.actions.menu());
    el(root, '[data-act="settings"]').addEventListener('click', () => {
      const box = el(root, '.pause-settings');
      box.hidden = !box.hidden;
      el(root, '[data-act="settings"]').setAttribute('aria-expanded', String(!box.hidden));
    });
    el(root, '[data-set="motion"]').addEventListener('click', () => {
      this.update({ ...this.settings, motion: next(MOTION_ORDER, this.settings.motion) });
    });
    el(root, '[data-set="resolution"]').addEventListener('click', () => {
      this.update({ ...this.settings, resolution: next(RESOLUTION_ORDER, this.settings.resolution) });
    });
    this.paint();
  }

  get isOpen(): boolean {
    return this.isShown;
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

  private update(s: Settings): void {
    this.settings = s;
    this.paint();
    this.actions.settings(s);
  }

  private paint(): void {
    el(this.root, '[data-set="motion"]').textContent = `Motion: ${MOTION_LABEL[this.settings.motion]}`;
    el(this.root, '[data-set="resolution"]').textContent = `Render resolution: ${RESOLUTION_LABEL[this.settings.resolution]}`;
  }
}

// The value after `current` in `order`, wrapping round.
function next<T>(order: readonly T[], current: T): T {
  const i = order.indexOf(current);
  return order[(i + 1) % order.length];
}
