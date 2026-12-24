import type { Page } from '@playwright/test';

// The debug hook src/main.ts exposes as window.__caldera. Specs import this type; in-page code reads window.__caldera
// directly, so no casts are needed there.
export interface Debug {
  tick: number;
  frames: number;
  smoke: boolean; // draw smoke, flames, sparks and steam; tests switch it off to see what they add
  hash: string;
  renderer: string;
  screen: 'menu' | 'campaign' | 'workshop' | 'achievements' | 'settings' | 'game';
  bank: number;
  unlocked: string[];
  level: number | null; // campaign or daily level index
  isDaily: boolean;
  forecastCount: number; // columns the Forecast overlay marks; 0 while off
  // Every campaign entry: the options it is generated with and its counter ('' for a plain wall).
  campaign: { index: number; hazards: string[]; modifiers: string[]; counter: string }[];
  labels: string[]; // text of the survey labels shown now
  shaking: boolean; // the camera is shaking from a quake
  paused: boolean; // the sim is paused by the player or by the pause menu
  droppedTicks: number; // ticks of backlog the frame clock discarded
  phase: 'survey' | 'prepare' | 'eruption' | 'over';
  tick: number;
  saved: boolean;
  orders: number; // non-cancelled orders
  budget: number; // 0 = unlimited
  spent: number;
  score: number;
  speed: 1 | 2 | 4;
  village: { x: number; z: number };
  quarter: number;
  zoom: number;
  vents: { x: number; z: number }[];
  alive: number;
  evacuated: number;
  dead: number;
  ordersDone: number;
  machines: number;
  hash: string;
  rendererLost: boolean; // the GPU context is gone; the game is paused until it is restored
  audioState: 'locked' | 'running' | 'suspended';
}

declare global {
  interface Window {
    __caldera: Debug;
  }
}

export interface Point {
  x: number;
  z: number;
  sx: number;
  sy: number;
}

// Two flat columns six apart near the village, both on screen and over the canvas (where a drag can start).
export async function flatPair(page: Page): Promise<[Point, Point]> {
  const pair = await page.evaluate(() => {
    const c = window.__caldera;
    const canvas = document.getElementById('game');
    const flat = (x: number, z: number): boolean => {
      const h = c.topAt(x, z);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) if (!c.isWalkable(x + dx, z + dz) || c.topAt(x + dx, z + dz) !== h) return false;
      return true;
    };
    const point = (x: number, z: number): { x: number; z: number; sx: number; sy: number } | null => {
      if (!flat(x, z)) return null;
      const [sx, sy] = c.screenOf(x, z);
      if (document.elementFromPoint(sx, sy) !== canvas) return null;
      return { x, z, sx, sy };
    };
    for (let r = 2; r <= 18; r++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const a = point(c.village.x + dx, c.village.z + dz);
          const b = a && point(c.village.x + dx + 6, c.village.z + dz);
          if (a && b) return [a, b];
        }
    return null;
  });
  if (!pair) throw new Error('no flat pair of columns near the village');
  return pair;
}
