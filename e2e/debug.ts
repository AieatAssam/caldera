// The debug hook src/main.ts exposes as window.__caldera. Specs import this type; in-page code reads window.__caldera
// directly, so no casts are needed there.
export interface Debug {
  tick: number;
  frames: number;
  hash: string;
  renderer: string;
}

declare global {
  interface Window {
    __caldera: Debug;
  }
}
