import { bakeLoopSeam, equalPowerCurves, type TrackId } from './math';

// Recorded music: one looped source per track, all running once decoded. Only the selected track is audible,
// and a change between tracks is an equal-power crossfade. The synthesised stems stand in until a track is ready.
export const CROSSFADE = 2.5; // seconds
// Equal-power blend at each track's loop point (see bakeLoopSeam): long enough to hide the seam, short enough to keep the beat.
export const LOOP_FADE = 0.06; // seconds
const TRACKS: readonly TrackId[] = ['survey', 'prepare', 'eruption'];
const CURVE_POINTS = 250; // 100 points per second over the crossfade

export class Score {
  private readonly ctx: BaseAudioContext;
  private readonly gains: Record<TrackId, GainNode>;
  private readonly level: Record<TrackId, number> = { survey: 0, prepare: 0, eruption: 0 };
  private readonly ready = new Set<TrackId>();
  private readonly curves = equalPowerCurves(CURVE_POINTS);
  private active: TrackId | null = null;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx;
    const mk = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(out);
      return g;
    };
    this.gains = { survey: mk(), prepare: mk(), eruption: mk() };
  }

  // True when the selected track is decoded and audible; the synthesised stems for the phase then step aside.
  recorded(): boolean {
    return this.active !== null && this.ready.has(this.active);
  }

  select(track: TrackId, now: number): void {
    if (track === this.active) return;
    this.active = track;
    this.fade(now);
  }

  attach(track: TrackId, clip: AudioBuffer, now: number): void {
    const channels = Array.from({ length: clip.numberOfChannels }, (_, c) => clip.getChannelData(c));
    const loop = bakeLoopSeam(channels, Math.round(LOOP_FADE * clip.sampleRate));
    const src = this.ctx.createBufferSource();
    src.buffer = clip;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = loop / clip.sampleRate;
    src.connect(this.gains[track]);
    src.start(now);
    this.ready.add(track);
    this.fade(now);
  }

  // Only tracks whose level changes get a curve; each curve starts at the level the track is at now.
  private fade(now: number): void {
    for (const t of TRACKS) {
      const want = t === this.active && this.ready.has(t) ? 1 : 0;
      if (want === this.level[t]) continue;
      this.level[t] = want;
      const gain = this.gains[t].gain;
      gain.cancelScheduledValues(now);
      gain.setValueCurveAtTime(want === 1 ? this.curves.in : this.curves.out, now, CROSSFADE);
    }
  }
}
