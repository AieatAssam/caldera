// Display settings kept in localStorage under their own key (the profile has no settings record). Read values are
// validated: anything unexpected falls back to the default.
export type MotionSetting = 'system' | 'reduced' | 'full';
export type ResolutionSetting = 'auto' | 'low';

export interface Settings {
  motion: MotionSetting;
  resolution: ResolutionSetting;
}

export const SETTINGS_KEY = 'caldera.settings.v1';
export const DEFAULT_SETTINGS: Settings = { motion: 'system', resolution: 'auto' };

const MOTION: readonly MotionSetting[] = ['system', 'reduced', 'full'];
const RESOLUTION: readonly ResolutionSetting[] = ['auto', 'low'];

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((a) => a === value) ?? fallback;
}

export function parseSettings(text: string | null): Settings {
  if (text === null) return DEFAULT_SETTINGS;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return DEFAULT_SETTINGS;
  }
  if (typeof data !== 'object' || data === null) return DEFAULT_SETTINGS;
  const rec = data as Record<string, unknown>;
  return { motion: pick(rec.motion, MOTION, 'system'), resolution: pick(rec.resolution, RESOLUTION, 'auto') };
}

export function loadSettings(storage: Pick<Storage, 'getItem'> | null): Settings {
  if (!storage) return DEFAULT_SETTINGS;
  try {
    return parseSettings(storage.getItem(SETTINGS_KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// Returns false when the browser refuses the write; the settings still apply for this page.
export function saveSettings(storage: Pick<Storage, 'setItem'> | null, s: Settings): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

// Whether camera moves and shakes are cut short. The system preference applies unless the player overrides it.
export function reducedMotion(s: Settings, systemPrefers: boolean): boolean {
  if (s.motion === 'system') return systemPrefers;
  return s.motion === 'reduced';
}

// Canvas pixels per CSS pixel: the device ratio capped at 2, or 1 when the player asks for low resolution.
export function renderRatio(s: Settings, devicePixelRatio: number): number {
  if (s.resolution === 'low') return 1;
  return Math.min(devicePixelRatio || 1, 2);
}
