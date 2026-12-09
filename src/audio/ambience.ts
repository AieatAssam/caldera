import { noiseBuffer } from './synth';

// A continuous bed: a synthesised fallback runs from the start, and a CC0 loop fades in over it once decoded.
export class Bed {
  readonly level: GainNode;
  private readonly fallback: GainNode;

  constructor(ctx: BaseAudioContext, out: AudioNode, synth: (ctx: BaseAudioContext, out: AudioNode) => void) {
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.level.connect(out);
    this.fallback = ctx.createGain();
    this.fallback.connect(this.level);
    synth(ctx, this.fallback);
  }

  attach(ctx: BaseAudioContext, clip: AudioBuffer, t: number): void {
    const src = ctx.createBufferSource();
    src.buffer = clip;
    src.loop = true;
    const fade = ctx.createGain();
    fade.gain.setValueAtTime(0, t);
    fade.gain.linearRampToValueAtTime(1, t + 0.3);
    src.connect(fade);
    fade.connect(this.level);
    src.start(t);
    this.fallback.gain.setTargetAtTime(0, t, 0.3);
  }

  setLevel(v: number, now: number): void {
    this.level.gain.setTargetAtTime(v, now, 0.6);
  }
}

// Shared noise-driven continuous source with an LFO on its gain (swell, gust or crackle).
export function lfoNoise(ctx: BaseAudioContext, out: AudioNode, filter: BiquadFilterType, fq: number, q: number, lfoHz: number, depth: number, base: number): void {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.value = fq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.value = base;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = lfoHz;
  const d = ctx.createGain();
  d.gain.value = depth;
  lfo.connect(d);
  d.connect(g.gain);
  src.connect(f);
  f.connect(g);
  g.connect(out);
  src.start();
  lfo.start();
}

export function tone(ctx: BaseAudioContext, out: AudioNode, freq: number, gain: number): void {
  const o = ctx.createOscillator();
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = gain;
  o.connect(g);
  g.connect(out);
  o.start();
}
