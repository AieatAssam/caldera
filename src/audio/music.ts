import { layer, voice } from './synth';
import type { LayerGains } from './math';

// Four synthesised stems at one fixed tempo, scheduled a bar ahead from frame(). The pattern repeats every
// four bars, so the loop is seamless by construction. Stem gains change only on bar lines (crossfaded by time constant).
const BPM = 92;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const LOOKAHEAD = 0.5;
const CHORDS: readonly (readonly number[])[] = [
  [110, 130.81, 164.81], // Am
  [87.31, 110, 130.81], // F
  [130.81, 164.81, 196], // C
  [98, 123.47, 146.83], // G
];

type Stem = 'pad' | 'pulse' | 'rhythm';

export class Music {
  private readonly ctx: BaseAudioContext;
  private readonly stems: Record<Stem | 'tension', GainNode>;
  private targets: LayerGains = { pad: 0, pulse: 0, rhythm: 0, tension: 0 };
  private nextBar = -1;
  private bar = 0;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx;
    const mk = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(out);
      return g;
    };
    this.stems = { pad: mk(), pulse: mk(), rhythm: mk(), tension: mk() };
    this.drone(this.stems.tension);
  }

  // Applied on the next bar line, so a phase change crossfades on the beat grid.
  setTargets(t: LayerGains): void {
    this.targets = t;
  }

  setTension(v: number, now: number): void {
    this.stems.tension.gain.setTargetAtTime(v * 0.8, now, 0.05);
  }

  // Schedules bars that start before now + LOOKAHEAD. Call from the animation frame.
  update(now: number): void {
    if (this.nextBar < now) this.nextBar = now + 0.05;
    while (this.nextBar < now + LOOKAHEAD) {
      this.scheduleBar(this.nextBar);
      this.nextBar += BAR;
    }
  }

  private scheduleBar(t: number): void {
    const { ctx } = this;
    const { pad, pulse, rhythm } = this.stems;
    for (const [k, g] of [['pad', pad], ['pulse', pulse], ['rhythm', rhythm]] as const) {
      g.gain.setTargetAtTime(this.targets[k], t, 0.35);
    }
    const chord = CHORDS[this.bar % CHORDS.length];
    this.bar++;
    for (const f of chord) {
      voice(ctx, pad, t, { type: 'triangle', freq: f, filter: 'lowpass', fq: 900, peak: 0.05, dur: BAR * 1.02, attack: 0.5, release: 0.8 });
    }
    for (let beat = 0; beat < 4; beat++) {
      const bt = t + beat * BEAT;
      voice(ctx, pulse, bt, { type: 'sine', freq: chord[0] / 2, peak: 0.08, dur: 0.2, release: 0.15 });
      voice(ctx, pulse, bt + BEAT / 2, { noise: true, filter: 'highpass', fq: 6000, peak: 0.05, dur: 0.03, release: 0.02 });
    }
    for (const beat of [0, 2]) {
      layer(ctx, rhythm, t + beat * BEAT, 1, [{ type: 'sine', freq: 90, freqEnd: 45, peak: 0.45, dur: 0.3, release: 0.25 }]);
    }
    layer(ctx, rhythm, t + BEAT, 1, [{ noise: true, filter: 'bandpass', fq: 1800, peak: 0.12, dur: 0.15, release: 0.12 }]);
    layer(ctx, rhythm, t + 3 * BEAT, 1, [{ noise: true, filter: 'bandpass', fq: 1800, peak: 0.12, dur: 0.15, release: 0.12 }]);
    layer(ctx, rhythm, t + 3.5 * BEAT, 1, [{ type: 'sine', freq: 70, peak: 0.2, dur: 0.2, release: 0.18 }]);
  }

  // Continuous low drone that the tension stem carries; its level is driven by setTension.
  private drone(out: GainNode): void {
    for (const f of [55, 58.3]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 240;
      o.connect(lp);
      lp.connect(out);
      o.start();
    }
  }
}
