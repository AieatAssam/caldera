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
}

declare global {
  interface Window {
    __caldera: Debug;
  }
}
