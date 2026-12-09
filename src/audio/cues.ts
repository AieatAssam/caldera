import type { GameEventKind } from './events';
import { layer, type Shape } from './synth';

// A cue writes its sound into `out` starting at t0 and returns its duration in seconds (0 = silent).
export interface CueArgs {
  gain: number;
  n: number;
  cause?: string;
  buffer: (name: string) => AudioBuffer | null;
}
export type Cue = (ctx: BaseAudioContext, out: AudioNode, t0: number, a: CueArgs) => number;

export type UiKind = 'click' | 'hover' | 'toggle' | 'confirm' | 'reject' | 'buy' | 'medal';
export type VoiceGroup = 'ui' | 'dig' | 'alert' | 'world';

const silent: Cue = () => 0;

const pencil: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'highpass', fq: 4000, peak: 0.1, dur: 0.03, release: 0.02 },
    { type: 'sine', freq: 1800, peak: 0.05, dur: 0.03, release: 0.02 },
  ]);

const reject: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'lowpass', fq: 900, peak: 0.25, dur: 0.12, release: 0.1 },
    { type: 'sine', freq: 180, freqEnd: 120, peak: 0.2, dur: 0.1, release: 0.08 },
  ]);

const done: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 880, peak: 0.12, dur: 0.6, attack: 0.01, release: 0.5 },
    { type: 'sine', freq: 1320, at: 0.05, peak: 0.05, dur: 0.5, attack: 0.01, release: 0.45 },
  ]);

const cancelled: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'bandpass', fq: 3000, fqEnd: 1200, q: 1, peak: 0.14, dur: 0.2, attack: 0.02, release: 0.15 },
  ]);

const click: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ type: 'sine', freq: 2200, peak: 0.16, dur: 0.03, release: 0.02 }]);

const hover: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ type: 'sine', freq: 1500, peak: 0.05, dur: 0.02, release: 0.015 }]);

const toggle: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ type: 'triangle', freq: 700, freqEnd: 900, peak: 0.14, dur: 0.07, release: 0.05 }]);

const confirm: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 660, peak: 0.14, dur: 0.12, release: 0.1 },
    { type: 'sine', freq: 990, at: 0.08, peak: 0.12, dur: 0.16, release: 0.14 },
  ]);

const buy: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 1319, peak: 0.12, dur: 0.12, release: 0.1 },
    { type: 'sine', freq: 1976, at: 0.07, peak: 0.1, dur: 0.25, release: 0.2 },
  ]);

const medal: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    ...[523, 659, 784, 1047].map((f, i): Shape => ({ type: 'sine', freq: f, at: i * 0.11, peak: 0.12, dur: 0.5, release: 0.4 })),
    { type: 'triangle', freq: 262, peak: 0.08, dur: 1.0, release: 0.8 },
  ]);

export const UI_CUES: Record<UiKind, Cue> = { click, hover, toggle, confirm, reject, buy, medal };

// Dig and place: cause is the actor ('villager' or 'machine'). A machine scrapes lower and heavier than a shovel.
const dig: Cue = (c, o, t, a) => {
  const heavy = a.cause === 'machine';
  return layer(c, o, t, a.gain, [
    { noise: true, filter: 'bandpass', fq: heavy ? 500 : 700, fqEnd: heavy ? 260 : 350, q: 1.2, peak: heavy ? 0.26 : 0.2, dur: 0.35, attack: 0.04, release: 0.25 },
    { type: 'sine', freq: heavy ? 80 : 100, freqEnd: 60, at: 0.28, peak: heavy ? 0.16 : 0.12, dur: 0.15, release: 0.12 },
  ]);
};

const place: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: a.cause === 'machine' ? 100 : 120, freqEnd: 55, peak: 0.4, dur: 0.24, release: 0.18 },
    { noise: true, filter: 'lowpass', fq: 400, peak: 0.15, dur: 0.12, release: 0.1 },
  ]);

const DEBRIS = [0.15, 0.33, 0.5, 0.72, 0.9, 1.05];

const blast: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 70, freqEnd: 30, peak: 0.6, dur: 1.2, attack: 0.005, release: 1.0 },
    { noise: true, filter: 'lowpass', fq: 900, fqEnd: 200, peak: 0.45, dur: 0.9, attack: 0.005, release: 0.8 },
    ...DEBRIS.map((at): Shape => ({ noise: true, filter: 'bandpass', fq: 3500, at, peak: 0.1, dur: 0.03, release: 0.02 })),
  ]);

const fuse: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'highpass', fq: 3000, peak: 0.12, dur: 1.2, attack: 1.0, release: 0.15 },
    { type: 'sine', freq: 2000, at: 1.15, peak: 0.05, dur: 0.05, release: 0.04 },
  ]);

const eruption: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 45, freqEnd: 28, peak: 0.5, dur: 2.6, attack: 0.05, release: 1.8 },
    { noise: true, filter: 'lowpass', fq: 500, peak: 0.3, dur: 2.8, attack: 0.6, release: 1.5 },
  ]);

const ventOpen: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 60, freqEnd: 35, peak: 0.35, dur: 1.4, release: 1.0 },
    { noise: true, filter: 'bandpass', fq: 600, q: 1, peak: 0.2, dur: 1.6, attack: 0.2, release: 0.9 },
  ]);

const gasSeep: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ noise: true, filter: 'bandpass', fq: 900, fqEnd: 1400, q: 2, peak: 0.16, dur: 2.2, attack: 0.6, release: 0.8 }]);

const bomb: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 1100, freqEnd: 380, peak: 0.1, dur: 1.3, attack: 0.05, release: 0.4 },
    { noise: true, filter: 'lowpass', fq: 500, at: 1.3, peak: 0.45, dur: 0.7, attack: 0.01, release: 0.6 },
    { type: 'sine', freq: 80, freqEnd: 40, at: 1.3, peak: 0.35, dur: 0.7, release: 0.6 },
  ]);

const lahar: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'lowpass', fq: 400, fqEnd: 200, peak: 0.35, dur: 3, attack: 0.8, release: 1.2 },
    { type: 'sawtooth', freq: 55, filter: 'lowpass', fq: 180, peak: 0.12, dur: 3, attack: 0.8, release: 1.2 },
  ]);

const damBurst: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'bandpass', fq: 900, q: 0.7, peak: 0.45, dur: 3.5, attack: 0.3, release: 1.5 },
    { noise: true, filter: 'highpass', fq: 3000, peak: 0.07, dur: 3.5, attack: 0.5, release: 1.5 },
  ]);

const quake: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 42, freqEnd: 30, peak: 0.4, dur: 2.5, attack: 0.2, release: 1.2 },
    { noise: true, filter: 'lowpass', fq: 160, peak: 0.3, dur: 2.5, attack: 0.3, release: 1.2 },
    { noise: true, filter: 'highpass', fq: 1500, peak: 0.35, dur: 0.08, release: 0.06 },
  ]);

// Fire crackle: the CC0 fire clip when it decoded, otherwise a short synthesised crackle.
const ignite: Cue = (c, o, t, a) => {
  const clip = a.buffer('fire');
  if (!clip) {
    return layer(c, o, t, a.gain, [
      { noise: true, filter: 'bandpass', fq: 2500, peak: 0.12, dur: 0.06, release: 0.05 },
      { noise: true, filter: 'highpass', fq: 4000, at: 0.04, peak: 0.08, dur: 0.04, release: 0.03 },
    ]);
  }
  const src = c.createBufferSource();
  src.buffer = clip;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.5 * a.gain, t + 0.01);
  g.gain.setValueAtTime(0.5 * a.gain, t + 0.9);
  g.gain.linearRampToValueAtTime(0, t + 1.2);
  src.connect(g);
  g.connect(o);
  src.start(t);
  src.stop(t + 1.25);
  return 1.2;
};

const quench: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ noise: true, filter: 'bandpass', fq: 4000, q: 0.8, peak: 0.18, dur: 0.8, attack: 0.05, release: 0.5 }]);

const chunk: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'bandpass', fq: 1800, peak: 0.24, dur: 0.08, release: 0.06 },
    { type: 'sine', freq: 240, freqEnd: 160, peak: 0.14, dur: 0.08, release: 0.06 },
  ]);

const bell: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 660, peak: 0.15, dur: 2.5, attack: 0.003, release: 2.2 },
    { type: 'sine', freq: 990, peak: 0.08, dur: 2.5, attack: 0.003, release: 2.2 },
    { type: 'sine', freq: 1320, peak: 0.04, dur: 2.5, attack: 0.003, release: 2.2 },
  ]);

const blocked: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'triangle', freq: 660, peak: 0.16, dur: 0.25, release: 0.2 },
    { type: 'triangle', freq: 520, at: 0.3, peak: 0.16, dur: 0.35, release: 0.3 },
  ]);

const arrival: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ type: 'sine', freq: 1320, peak: 0.08, dur: 0.08, release: 0.06 }]);

const casualty: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ type: 'sine', freq: 330, freqEnd: 260, peak: 0.12, dur: 0.7, release: 0.5 }]);

const damaged: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'bandpass', fq: 900, q: 4, peak: 0.3, dur: 0.12, release: 0.1 },
    { type: 'sine', freq: 180, freqEnd: 120, peak: 0.18, dur: 0.12, release: 0.1 },
  ]);

const houseLost: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 110, freqEnd: 55, peak: 0.38, dur: 1.4, attack: 0.01, release: 1.0 },
    { noise: true, filter: 'lowpass', fq: 500, peak: 0.22, dur: 1.2, release: 0.9 },
    { type: 'sine', freq: 294, at: 0.2, peak: 0.06, dur: 0.9, release: 0.7 },
  ]);

const wallBreach: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { noise: true, filter: 'lowpass', fq: 700, peak: 0.35, dur: 1.2, attack: 0.05, release: 0.9 },
    { noise: true, filter: 'highpass', fq: 2000, peak: 0.3, dur: 0.08, release: 0.06 },
  ]);

const starter: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [{ type: 'sawtooth', freq: 60, freqEnd: 120, filter: 'lowpass', fq: 500, peak: 0.12, dur: 1.0, attack: 0.1, release: 0.5 }]);

const sputter: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [0, 0.12, 0.2, 0.33].map((at): Shape => ({ type: 'triangle', freq: 90, at, peak: 0.12, dur: 0.05, release: 0.04 })));

const machineLost: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 60, freqEnd: 30, peak: 0.45, dur: 0.9, release: 0.8 },
    { noise: true, filter: 'lowpass', fq: 700, peak: 0.3, dur: 0.9, release: 0.7 },
  ]);

const prepareChime: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [
    { type: 'sine', freq: 392, peak: 0.08, dur: 1.2, release: 1.0 },
    { type: 'sine', freq: 494, at: 0.15, peak: 0.06, dur: 1.1, release: 0.9 },
  ]);

const savedCadence: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [523, 659, 784, 1047].map((f, i): Shape => ({ type: 'sine', freq: f, at: i * 0.14, peak: 0.12, dur: 0.5, release: 0.4 })));

const lostCadence: Cue = (c, o, t, a) =>
  layer(c, o, t, a.gain, [392, 330, 262].map((f, i): Shape => ({ type: 'triangle', freq: f, at: i * 0.3, peak: 0.12, dur: 0.6, release: 0.5 })));

const phase: Cue = (c, o, t, a) => {
  if (a.cause === 'eruption') return eruption(c, o, t, a);
  if (a.cause === 'prepare') return prepareChime(c, o, t, a);
  return 0;
};

export const OUTCOME_CUES = { saved: savedCadence, lost: lostCadence } as const;

// Each game event kind maps to one voice group and one cue. Loops (machine-work) are handled by the engine.
export const EVENT_CUES: Record<GameEventKind, { group: VoiceGroup; cue: Cue }> = {
  'order-added': { group: 'ui', cue: pencil },
  'order-rejected': { group: 'ui', cue: reject },
  'order-done': { group: 'ui', cue: done },
  'order-cancelled': { group: 'ui', cue: cancelled },
  dig: { group: 'dig', cue: dig },
  place: { group: 'dig', cue: place },
  'machine-hire': { group: 'world', cue: starter },
  'machine-work': { group: 'world', cue: silent },
  'machine-fuel-out': { group: 'world', cue: sputter },
  'machine-lost': { group: 'world', cue: machineLost },
  'charge-placed': { group: 'world', cue: fuse },
  blast: { group: 'world', cue: blast },
  phase: { group: 'alert', cue: phase },
  'vent-open': { group: 'alert', cue: ventOpen },
  'gas-seep': { group: 'world', cue: gasSeep },
  bomb: { group: 'alert', cue: bomb },
  lahar: { group: 'alert', cue: lahar },
  'dam-burst': { group: 'alert', cue: damBurst },
  quake: { group: 'alert', cue: quake },
  // Pyroclastic currents and the blast reuse the synthesised cues: warnings rumble like a quake swarm, the collapse
  // rumbles like a lahar, a surge rushes like a dam burst, the blast is the blast cue.
  'pdc-warn': { group: 'alert', cue: quake },
  'pdc-start': { group: 'alert', cue: lahar },
  surge: { group: 'alert', cue: damBurst },
  'blast-warn': { group: 'alert', cue: quake },
  'lateral-blast': { group: 'alert', cue: blast },
  'shelter-enter': { group: 'world', cue: arrival },
  ignite: { group: 'world', cue: ignite },
  quench: { group: 'world', cue: quench },
  'chunk-land': { group: 'world', cue: chunk },
  evacuate: { group: 'alert', cue: bell },
  'evac-blocked': { group: 'alert', cue: blocked },
  'villager-safe': { group: 'world', cue: arrival },
  'villager-dead': { group: 'world', cue: casualty },
  'building-damaged': { group: 'world', cue: damaged },
  'building-lost': { group: 'alert', cue: houseLost },
  'wall-breached': { group: 'alert', cue: wallBreach },
  // The contract's 'over' carries no outcome, so the saved or lost cadence comes from Audio.outcome().
  over: { group: 'alert', cue: silent },
};
