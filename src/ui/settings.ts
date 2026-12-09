// Display and sound settings kept in localStorage under their own keys (the profile has no settings record). Read values
// are validated: anything unexpected falls back to the default.
import { parseVolumes, serializeVolumes, type Volumes } from '../audio/math';

export type MotionSetting = 'system' | 'reduced' | 'full';
// The share of the drawing buffer the scene is rendered at; the canvas upscales it (see createRenderer).
export type RenderScale = 0.5 | 0.75 | 1;

export interface Settings {
  motion: MotionSetting;
  renderScale: RenderScale;
  mute: boolean;
}

export const SETTINGS_KEY = 'caldera.settings.v1';
export const VOLUMES_KEY = 'caldera.volumes.v1';
export const DEFAULT_SETTINGS: Settings = { motion: 'system', renderScale: 1, mute: false };

const MOTION: readonly MotionSetting[] = ['system', 'reduced', 'full'];
const SCALES: readonly RenderScale[] = [1, 0.75, 0.5];

function pick<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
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
  return {
    motion: pick(rec.motion, MOTION, 'system'),
    renderScale: pick(rec.renderScale, SCALES, 1),
    mute: rec.mute === true,
  };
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

export function loadVolumes(storage: Pick<Storage, 'getItem'> | null): Volumes {
  if (!storage) return parseVolumes(null);
  try {
    return parseVolumes(storage.getItem(VOLUMES_KEY));
  } catch {
    return parseVolumes(null);
  }
}

export function saveVolumes(storage: Pick<Storage, 'setItem'> | null, v: Volumes): boolean {
  if (!storage) return false;
  try {
    storage.setItem(VOLUMES_KEY, serializeVolumes(v));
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

// Canvas pixels per CSS pixel: the device ratio capped at 2. The render scale is applied inside the renderer.
export function renderRatio(devicePixelRatio: number): number {
  return Math.min(devicePixelRatio || 1, 2);
}
