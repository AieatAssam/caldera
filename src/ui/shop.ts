// Workshop: the unlock shop. Bank at the top, unlocks grouped by kind, buy buttons, and a two-step progress reset.
import { UNLOCKS, buy, freshProfile, type Unlock } from '../game/meta';
import type { ProfileStore } from './progress';

const GROUPS: readonly { kind: Unlock['kind']; title: string }[] = [
  { kind: 'machine', title: 'Machines' },
  { kind: 'crew', title: 'Crew' },
  { kind: 'explosive', title: 'Explosives' },
  { kind: 'overlay', title: 'Survey' },
  { kind: 'biome', title: 'Biomes' },
];

const MARKUP = `
<header class="screen-head">
  <h2>Workshop</h2>
  <span class="bank-line"><span class="lbl">Bank</span> <span class="num" data-bank></span></span>
  <button type="button" data-back>Back</button>
</header>
<div class="ws-groups" data-groups tabindex="-1"></div>
<footer class="ws-foot">
  <button type="button" data-reset>Reset progress</button>
  <p class="ws-warn" data-warn hidden>This erases the bank and every unlock.</p>
  <span class="ws-confirm" data-confirm hidden>
    <button type="button" data-erase>Erase progress</button>
    <button type="button" data-keep>Keep progress</button>
  </span>
  <p class="save-note" data-save-note hidden>progress cannot be saved in this browser</p>
</footer>`;

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`missing workshop element ${selector}`);
  return found;
}

export class Workshop {
  private readonly root: HTMLElement;
  private readonly store: ProfileStore;

  constructor(root: HTMLElement, store: ProfileStore) {
    this.root = root;
    this.store = store;
    root.innerHTML = MARKUP;
    el(root, '[data-reset]').addEventListener('click', () => this.setConfirm(true));
    el(root, '[data-keep]').addEventListener('click', () => this.setConfirm(false));
    el(root, '[data-erase]').addEventListener('click', () => {
      this.store.commit(freshProfile());
      this.setConfirm(false);
      this.render();
    });
  }

  private setConfirm(on: boolean): void {
    el(this.root, '[data-reset]').hidden = on;
    el(this.root, '[data-warn]').hidden = !on;
    el(this.root, '[data-confirm]').hidden = !on;
    if (!on) el<HTMLButtonElement>(this.root, '[data-reset]').focus();
    else el<HTMLButtonElement>(this.root, '[data-keep]').focus();
  }

  render(): void {
    const p = this.store.current;
    el(this.root, '[data-bank]').textContent = String(p.bank);
    el(this.root, '[data-save-note]').hidden = !this.store.saveFailed;
    const groups = el(this.root, '[data-groups]');
    groups.replaceChildren(
      ...GROUPS.map((g) => {
        const section = document.createElement('section');
        section.className = 'ws-group';
        const heading = document.createElement('h3');
        heading.className = 'lbl';
        heading.textContent = g.title;
        section.append(heading, ...UNLOCKS.filter((u) => u.kind === g.kind).map((u) => this.row(u)));
        return section;
      }),
    );
  }

  // Owned beats cannot-afford beats needs-X: a locked unlock reads as "needs" only once the bank could pay for it.
  private row(u: Unlock): HTMLElement {
    const p = this.store.current;
    const owned = p.unlocked.includes(u.id);
    const missing = u.requires !== undefined && !p.unlocked.includes(u.requires);
    let state: 'owned' | 'funds' | 'needs' | 'available';
    if (owned) state = 'owned';
    else if (p.bank < u.cost) state = 'funds';
    else if (missing) state = 'needs';
    else state = 'available';
    const stateText = {
      owned: 'owned',
      funds: 'cannot afford',
      needs: `needs ${u.requires ?? ''}`,
      available: 'available',
    }[state];
    const item = document.createElement('div');
    item.className = 'ws-row';
    item.dataset.state = state;
    const name = document.createElement('div');
    name.className = 'ws-name';
    const title = document.createElement('span');
    title.className = 'kind';
    title.textContent = u.name;
    const blurb = document.createElement('span');
    blurb.className = 'blurb';
    blurb.textContent = u.blurb;
    name.append(title, blurb);
    const cost = document.createElement('span');
    cost.className = 'num ws-cost';
    cost.textContent = String(u.cost);
    const st = document.createElement('span');
    st.className = 'ws-state';
    st.textContent = stateText;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Buy';
    btn.setAttribute('aria-label', `Buy ${u.name} for ${u.cost}`);
    btn.disabled = state !== 'available';
    btn.addEventListener('click', () => {
      const next = buy(this.store.current, u.id);
      if (!next) return;
      this.store.commit(next);
      this.render();
      el(this.root, '[data-groups]').focus({ preventScroll: true });
    });
    item.append(name, cost, st, btn);
    return item;
  }
}
