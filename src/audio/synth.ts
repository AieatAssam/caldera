// Synthesis primitives shared by cues, music and beds. Every source is an oscillator or a looped noise buffer,
// shaped by a linear envelope with ramped ends, so nothing clicks.

export interface Shape {
  noise?: boolean;
  type?: OscillatorType;
  freq?: number;
  freqEnd?: number;
  filter?: BiquadFilterType;
  fq?: number;
  fqEnd?: number;
  q?: number;
  peak: number;
  at?: number; // start offset in seconds
  dur: number;
  attack?: number;
  release: number;
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

// Deterministic white noise (xorshift), so renders and tests are reproducible.
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    const len = Math.round(ctx.sampleRate * 2);
    buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 0x2545f491;
    for (let i = 0; i < len; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      d[i] = ((s >>> 0) / 0xffffffff) * 2 - 1;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

// One shaped voice into `out`. Returns its end time.
export function voice(ctx: BaseAudioContext, out: AudioNode, t0: number, s: Shape): number {
  const start = t0 + (s.at ?? 0);
  const end = start + s.dur;
  const attack = Math.min(s.attack ?? 0.005, s.dur / 2);
  const release = Math.min(s.release, s.dur - attack);
  let src: AudioScheduledSourceNode;
  if (s.noise) {
    const b = ctx.createBufferSource();
    b.buffer = noiseBuffer(ctx);
    b.loop = true;
    src = b;
  } else {
    const o = ctx.createOscillator();
    o.type = s.type ?? 'sine';
    o.frequency.setValueAtTime(s.freq ?? 220, start);
    if (s.freqEnd !== undefined) o.frequency.linearRampToValueAtTime(s.freqEnd, end);
    src = o;
  }
  let tail: AudioNode = src;
  if (s.filter) {
    const f = ctx.createBiquadFilter();
    f.type = s.filter;
    f.Q.value = s.q ?? 1;
    f.frequency.setValueAtTime(s.fq ?? 1000, start);
    if (s.fqEnd !== undefined) f.frequency.linearRampToValueAtTime(s.fqEnd, end);
    src.connect(f);
    tail = f;
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(s.peak, start + attack);
  g.gain.setValueAtTime(s.peak, end - release);
  g.gain.linearRampToValueAtTime(0, end);
  tail.connect(g);
  g.connect(out);
  src.start(start);
  src.stop(end + 0.05);
  return end;
}

// Layers a list of shapes at `gain`. Returns the duration (0 for an empty list, i.e. a silent cue).
export function layer(ctx: BaseAudioContext, out: AudioNode, t0: number, gain: number, shapes: readonly Shape[]): number {
  let end = t0;
  for (const s of shapes) end = Math.max(end, voice(ctx, out, t0, { ...s, peak: s.peak * gain }));
  return end - t0;
}

export type MachineLoopKind = 'engine' | 'drill' | 'pump';

export interface Loop {
  stop(at: number): void;
}

interface LoopSpec {
  wave?: OscillatorType;
  noise?: boolean;
  freq?: number;
  fq?: number;
  q?: number;
  gain: number;
  lfo: number;
  depth: number;
}

const LOOPS: Record<MachineLoopKind, LoopSpec> = {
  engine: { wave: 'sawtooth', freq: 40, fq: 320, q: 3, gain: 0.1, lfo: 6, depth: 0.03 },
  drill: { noise: true, fq: 1100, q: 4, gain: 0.08, lfo: 16, depth: 0.04 },
  pump: { wave: 'sine', freq: 95, gain: 0.07, lfo: 2.2, depth: 0.05 },
};

// A sustained machine loop with a load (LFO) modulation. The gain fades in over 0.4 s and out on stop.
export function startMachineLoop(ctx: BaseAudioContext, out: AudioNode, kind: MachineLoopKind, t0: number): Loop {
  const spec = LOOPS[kind];
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(spec.gain, t0 + 0.4);
  g.connect(out);
  let src: AudioScheduledSourceNode;
  if (spec.noise) {
    const b = ctx.createBufferSource();
    b.buffer = noiseBuffer(ctx);
    b.loop = true;
    src = b;
  } else {
    const o = ctx.createOscillator();
    o.type = spec.wave ?? 'sine';
    o.frequency.value = spec.freq ?? 220;
    src = o;
  }
  let tail: AudioNode = src;
  if (spec.fq !== undefined) {
    const f = ctx.createBiquadFilter();
    f.type = spec.noise ? 'bandpass' : 'lowpass';
    f.frequency.value = spec.fq;
    f.Q.value = spec.q ?? 1;
    src.connect(f);
    tail = f;
  }
  tail.connect(g);
  const lfo = ctx.createOscillator();
  lfo.frequency.value = spec.lfo;
  const depth = ctx.createGain();
  depth.gain.value = spec.depth;
  lfo.connect(depth);
  depth.connect(g.gain);
  src.start(t0);
  lfo.start(t0);
  return {
    stop(at: number) {
      g.gain.setTargetAtTime(0, at, 0.08);
      src.stop(at + 0.6);
      lfo.stop(at + 0.6);
    },
  };
}
