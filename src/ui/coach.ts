// The tutorial's coach: the advisor's one-line instruction, a ring on the real control that step asks for, and a skip
// button. The card sits in the half of the screen away from that control, so it never covers what it points at.
// Steps follow the game state and the player's camera moves through currentStep, so the coach advances on its own.
import type { Game } from '../game/game';
import { currentStep, tutorialSteps, type TutorialSignals } from '../game/tutorial';
import { PORTRAITS } from './assets';
import type { Tools } from './tools';

// The controls each step points at, by step index. Step 0 teaches the map itself and rings nothing.
const TARGETS: readonly string[] = [
  '',
  '#begin',
  'button[data-tool="berm"]',
  'button.speed[data-speed="4"]',
  '#trigger',
  '',
];

export class Coach {
  private readonly game: Game;
  private readonly tools: Tools;
  private readonly root: HTMLElement;
  private readonly face: HTMLImageElement;
  private readonly text: HTMLParagraphElement;
  private readonly count: HTMLSpanElement;
  private index = -1;
  private highlighted: Element[] = [];
  readonly signals: TutorialSignals = { looked: false };

  constructor(root: HTMLElement, game: Game, tools: Tools, onSkip: () => void) {
    this.game = game;
    this.tools = tools;
    this.root = root;
    root.setAttribute('role', 'status');
    this.face = document.createElement('img');
    this.face.className = 'portrait';
    this.face.alt = '';
    this.face.width = 56;
    this.face.height = 56;
    const body = document.createElement('div');
    body.className = 'coach-body';
    const head = document.createElement('div');
    head.className = 'coach-head';
    this.count = document.createElement('span');
    this.count.className = 'coach-count num';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'coach-skip';
    skip.textContent = 'Skip tutorial';
    skip.addEventListener('click', onSkip);
    head.append(this.count, skip);
    this.text = document.createElement('p');
    this.text.className = 'coach-text';
    body.append(head, this.text);
    root.replaceChildren(this.face, body);
    this.update();
  }

  update(): void {
    const next = currentStep(this.game, this.signals, Math.max(0, this.index));
    const done = next >= tutorialSteps.length;
    this.tools.taught = done ? null : tutorialSteps[next].tools;
    if (next !== this.index) {
      this.index = next;
      this.count.textContent = done ? 'TUTORIAL COMPLETE' : `STEP ${next + 1} OF ${tutorialSteps.length}`;
      this.text.textContent = done ? 'The village is saved. Return to the menu for the campaign.' : tutorialSteps[next].text;
      this.face.src = PORTRAITS.advisor[done ? 'cheering' : 'calm'];
      this.root.classList.remove('enter');
      void this.root.offsetWidth;
      this.root.classList.add('enter');
    }
    for (const el of this.highlighted) el.classList.remove('coach-focus');
    const selector = done ? '' : TARGETS[next];
    this.highlighted = selector ? [...this.root.ownerDocument.querySelectorAll(selector)].filter((e) => e instanceof HTMLElement && !e.hidden) : [];
    for (const el of this.highlighted) el.classList.add('coach-focus');
    // The card goes to the half of the screen away from the ringed control; with nothing ringed it stays on top,
    // clear of the bottom dock the next step will use.
    const box = this.highlighted[0]?.getBoundingClientRect();
    const below = box !== undefined && box.height > 0 && box.top + box.height / 2 < window.innerHeight / 2;
    this.root.classList.toggle('at-bottom', below);
  }
}
