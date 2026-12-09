// The settings block shared by the title menu and the pause menu: volume sliders, mute, motion, render scale, and the
// Credits list of every audio asset. The owner keeps the values and persists them; this only shows and edits them.
import { MANIFEST } from '../audio/manifest';
import type { Volumes } from '../audio/math';
import { type MotionSetting, type RenderScale, type Settings } from './settings';

export interface SettingsActions {
  settings(next: Settings): void;
  volumes(next: Volumes): void;
}

const MOTION_ORDER: readonly MotionSetting[] = ['system', 'reduced', 'full'];
const MOTION_LABEL: Record<MotionSetting, string> = { system: 'System', reduced: 'Reduced', full: 'Full' };
const SCALE_ORDER: readonly RenderScale[] = [1, 0.75, 0.5];
const SCALE_LABEL: Record<RenderScale, string> = { 1: '100 %', 0.75: '75 %', 0.5: '50 %' };
const BUSES: readonly { key: keyof Volumes; label: string }[] = [
  { key: 'master', label: 'Master' },
  { key: 'music', label: 'Music' },
  { key: 'ambience', label: 'Ambience' },
  { key: 'effects', label: 'Effects' },
];

const MARKUP = `
<div class="settings-panel">
  <h2 class="lbl">Sound</h2>
  ${BUSES.map(
    (b) =>
      `<label class="slider-row"><span>${b.label}</span>` +
      `<input type="range" min="0" max="1" step="0.05" data-vol="${b.key}" aria-label="${b.label} volume">` +
      `<output class="num" data-out="${b.key}"></output></label>`,
  ).join('')}
  <button type="button" data-act="mute" aria-pressed="false"></button>
  <h2 class="lbl">Display</h2>
  <button type="button" data-set="motion"></button>
  <button type="button" data-set="scale"></button>
  <p class="note">Reduced motion shortens camera moves and skips the quake shake. Render scale draws fewer pixels: faster on slow machines, softer image.</p>
  <button type="button" data-act="credits" aria-expanded="false">Credits</button>
  <section class="credits" hidden aria-label="Credits">
    <ul class="credit-list">${MANIFEST.map(
      (a) =>
        `<li><strong>${a.title}</strong> by ${a.author}. ${a.licence}. ` +
        `<a href="${a.page}" target="_blank" rel="noopener">Source</a> · <a href="${a.licenceUrl}" target="_blank" rel="noopener">Licence</a></li>`,
    ).join('')}</ul>
  </section>
</div>`;

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing settings element ${selector}`);
  return found;
}

export class SettingsPanel {
  private readonly root: HTMLElement;
  private readonly actions: SettingsActions;
  private settings: Settings;
  private volumes: Volumes;

  constructor(root: HTMLElement, settings: Settings, volumes: Volumes, actions: SettingsActions) {
    this.root = root;
    this.settings = settings;
    this.volumes = volumes;
    this.actions = actions;
    root.innerHTML = MARKUP;
    for (const b of BUSES) {
      el<HTMLInputElement>(root, `input[data-vol="${b.key}"]`).addEventListener('input', (e) => {
        const value = Number((e.target as HTMLInputElement).value);
        this.volumes = { ...this.volumes, [b.key]: value };
        this.paint();
        this.actions.volumes(this.volumes);
      });
    }
    el(root, '[data-act="mute"]').addEventListener('click', () => this.update({ ...this.settings, mute: !this.settings.mute }));
    el(root, '[data-set="motion"]').addEventListener('click', () => {
      this.update({ ...this.settings, motion: next(MOTION_ORDER, this.settings.motion) });
    });
    el(root, '[data-set="scale"]').addEventListener('click', () => {
      this.update({ ...this.settings, renderScale: next(SCALE_ORDER, this.settings.renderScale) });
    });
    el(root, '[data-act="credits"]').addEventListener('click', () => {
      const box = el(root, '.credits');
      box.hidden = !box.hidden;
      el(root, '[data-act="credits"]').setAttribute('aria-expanded', String(!box.hidden));
    });
    this.paint();
  }

  // Shows the values another control changed (the top-bar mute button).
  setSettings(s: Settings): void {
    this.settings = s;
    this.paint();
  }

  private update(s: Settings): void {
    this.settings = s;
    this.paint();
    this.actions.settings(s);
  }

  private paint(): void {
    for (const b of BUSES) {
      const value = this.volumes[b.key];
      el<HTMLInputElement>(this.root, `input[data-vol="${b.key}"]`).value = String(value);
      el(this.root, `output[data-out="${b.key}"]`).textContent = `${Math.round(value * 100)} %`;
    }
    const mute = el(this.root, '[data-act="mute"]');
    mute.textContent = this.settings.mute ? 'Unmute' : 'Mute';
    mute.setAttribute('aria-pressed', String(this.settings.mute));
    el(this.root, '[data-set="motion"]').textContent = `Motion: ${MOTION_LABEL[this.settings.motion]}`;
    el(this.root, '[data-set="scale"]').textContent = `Render scale: ${SCALE_LABEL[this.settings.renderScale]}`;
  }
}

// The value after `current` in `order`, wrapping round.
function next<T>(order: readonly T[], current: T): T {
  const i = order.indexOf(current);
  return order[(i + 1) % order.length];
}
