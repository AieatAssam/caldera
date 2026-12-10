// The advisor's barks: one short line with a mood portrait at the moments that matter (survey start, preparation,
// eruption, a wall breached, a warning, the outcome). A bark stays a few seconds; a newer one replaces it.
import type { GameEvent } from '../game/events';
import type { Game, Phase } from '../game/game';
import { PORTRAITS, type Mood } from './assets';

const BARK_MS = 4200;

interface Bark {
  mood: Mood;
  text: string;
}

const PHASE_BARK: Partial<Record<Phase, Bark>> = {
  survey: { mood: 'calm', text: 'Take a look first. Lava runs downhill, and so will everything else.' },
  prepare: { mood: 'calm', text: 'The crew is yours. Order the earthworks before the mountain wakes.' },
  eruption: { mood: 'worried', text: 'It is going up. Watch the walls and call the evacuation if they fail.' },
};

const EVENT_BARK: Partial<Record<GameEvent['kind'], Bark>> = {
  'wall-breached': { mood: 'worried', text: 'The wall is breached. Lava is through.' },
  'pdc-warn': { mood: 'worried', text: 'The dome is sagging. Get the crew near a shelter.' },
  'blast-warn': { mood: 'worried', text: 'That flank is bulging. Keep people behind the ridge.' },
  'evac-blocked': { mood: 'worried', text: 'The road out is cut. They need another way.' },
};

export class Advisor {
  private readonly root: HTMLElement;
  private readonly face: HTMLImageElement;
  private readonly line: HTMLParagraphElement;
  private phase: Phase | null = null;
  private timer = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    root.setAttribute('role', 'status');
    root.hidden = true;
    this.face = document.createElement('img');
    this.face.className = 'portrait';
    this.face.alt = '';
    this.face.width = 48;
    this.face.height = 48;
    this.line = document.createElement('p');
    this.line.className = 'advisor-line';
    root.replaceChildren(this.face, this.line);
    root.addEventListener('click', () => {
      root.hidden = true;
    });
  }

  // Called every frame with the events drained this frame.
  observe(game: Game, events: readonly GameEvent[]): void {
    if (game.phase !== this.phase) {
      this.phase = game.phase;
      const bark = game.phase === 'over' ? outcome(game) : PHASE_BARK[game.phase];
      if (bark) this.say(bark);
    }
    for (const e of events) {
      const bark = EVENT_BARK[e.kind];
      if (bark && game.phase !== 'over') this.say(bark);
    }
  }

  private say(bark: Bark): void {
    this.face.src = PORTRAITS.advisor[bark.mood];
    this.line.textContent = bark.text;
    this.root.dataset.mood = bark.mood;
    this.root.hidden = false;
    this.root.classList.remove('enter');
    void this.root.offsetWidth;
    this.root.classList.add('enter');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.root.hidden = true;
    }, BARK_MS);
  }
}

function outcome(game: Game): Bark {
  if (game.saved && game.dead === 0) return { mood: 'cheering', text: 'Everyone made it. The village stands.' };
  if (game.saved) return { mood: 'cheering', text: 'The village stands. We lost some, but it stands.' };
  return { mood: 'worried', text: 'We lost the village. Let us see what went wrong.' };
}
