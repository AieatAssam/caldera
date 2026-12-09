// The debug hook src/main.ts exposes as window.__caldera. Specs import this type; in-page code reads window.__caldera
// directly, so no casts are needed there.
export interface Debug {
  tick: number;
  frames: number;
  hash: string;
  renderer: string;
  screen: 'menu' | 'campaign' | 'workshop' | 'game';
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
  zoom: number;
  vents: { x: number; z: number }[];
  alive: number;
  evacuated: number;
  dead: number;
  ordersDone: number;
  machines: number;
  hash: string;
}

declare global {
  interface Window {
    __caldera: Debug;
  }
}
