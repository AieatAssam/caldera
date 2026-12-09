// The tutorial's coach panel: the current step, the control that step asks for (highlighted), and a skip button.
// The step follows the game state through currentStep, so the panel advances on its own.
import type { Game } from '../game/game';
import { currentStep, tutorialSteps } from '../game/tutorial';

// The controls each step points at, by step index. The last entry is for the finished tutorial and points at nothing.
const TARGETS: readonly string[] = [
  '#begin',
  'button[data-tool="berm"]',
  '#order-list',
  '#trigger, button[data-tool="evacuate"]',
  '',
];

export class Coach {
  private readonly game: Game;
  private readonly root: HTMLElement;
  private readonly text: HTMLParagraphElement;
  private readonly count: HTMLParagraphElement;
  private index = 0;
  private highlighted: Element[] = [];

  constructor(root: HTMLElement, game: Game, onSkip: () => void) {
    this.game = game;
    this.root = root;
    this.count = document.createElement('p');
    this.count.className = 'coach-count num';
    this.text = document.createElement('p');
    this.text.className = 'coach-text';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'coach-skip';
    skip.textContent = 'Skip tutorial';
    skip.addEventListener('click', onSkip);
    root.replaceChildren(this.count, this.text, skip);
    this.update();
  }

  update(): void {
    this.index = currentStep(this.game, this.index);
    const done = this.index >= tutorialSteps.length;
    this.count.textContent = done ? 'TUTORIAL COMPLETE' : `STEP ${this.index + 1} OF ${tutorialSteps.length}`;
    this.text.textContent = done ? 'The village is saved. Return to the menu for the campaign.' : tutorialSteps[this.index].text;
    for (const el of this.highlighted) el.classList.remove('coach-focus');
    const selector = done ? '' : TARGETS[this.index];
    this.highlighted = selector ? [...this.root.ownerDocument.querySelectorAll(selector)] : [];
    for (const el of this.highlighted) el.classList.add('coach-focus');
  }
}
