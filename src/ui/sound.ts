// The page's sound wiring: the first gesture unlocks the audio context, the tab's visibility suspends it, and one
// delegated listener plays the button cues (a button marks its own cue with data-cue, else click, or toggle when it
// holds aria-pressed).
import type { Audio, UiKind } from '../audio/engine';

const UI_KINDS: readonly UiKind[] = ['click', 'hover', 'toggle', 'confirm', 'reject', 'buy', 'medal'];

function buttonOf(target: EventTarget | null): HTMLButtonElement | null {
  return target instanceof Element ? target.closest('button') : null;
}

function cueOf(b: HTMLButtonElement): UiKind {
  const named = UI_KINDS.find((k) => k === b.dataset.cue);
  if (named !== undefined) return named;
  return b.hasAttribute('aria-pressed') ? 'toggle' : 'click';
}

export function bindSound(audio: Audio): void {
  // Unlocking runs inside the gesture itself: the context is created and resumed before any await.
  const unlock = (): void => {
    void audio.unlock();
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  document.addEventListener(
    'click',
    (e) => {
      const b = buttonOf(e.target);
      if (b && !b.disabled) audio.ui(cueOf(b));
    },
    true,
  );
  let hovered: HTMLButtonElement | null = null;
  document.addEventListener('pointerover', (e) => {
    const b = buttonOf(e.target);
    if (b === hovered) return;
    hovered = b;
    if (b && !b.disabled) audio.ui('hover');
  });
}
