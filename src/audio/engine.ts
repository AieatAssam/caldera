import { Bed, lfoNoise, tone } from './ambience';
import { EVENT_CUES, OUTCOME_CUES, UI_CUES, type Cue, type UiKind, type VoiceGroup } from './cues';
import type { GameEvent, GameEventKind } from './events';
import { duckCurve, groupEvents, layerTargets, clamp, musicTrackFor, smoothDanger, spatial, defaultVolumes, type Burst, type Listener, type Phase, type TrackId, type Volumes } from './math';
import { MANIFEST, isClipId, type ClipId } from './manifest';
import { Music } from './music';
import { Score } from './score';
import { startMachineLoop, type Loop, type MachineLoopKind } from './synth';

export { defaultVolumes, parseVolumes, serializeVolumes, type Listener, type Phase, type Volumes } from './math';
export type { GameEvent, GameEventKind } from './events';
export type { UiKind } from './cues';

export type AudioState = 'locked' | 'running' | 'suspended';

export interface AudioOptions {
  basePath?: string; // where public/audio is served from; relative so GitHub Pages subpaths work
  makeContext?: () => AudioContext | null; // injected by tests; the default is the browser's AudioContext
  canPlay?: (mime: string) => string; // injected by tests; the default is an HTMLAudioElement's canPlayType
}

export interface FrameInput {
  phase: Phase;
  danger: number; // 0..1, from danger.ts
  paused: boolean;
  rain: boolean;
  night: boolean;
  biome: string;
}

export interface Audio {
  readonly state: AudioState;
  unlock(): Promise<void>;
  setVolumes(v: Partial<Volumes>): void;
  setMuted(muted: boolean): void;
  frame(f: FrameInput): void;
  events(events: readonly GameEvent[], listener: Listener): void;
  ui(kind: UiKind): void;
  outcome(saved: boolean): void; // the saved or lost cadence, once, when the run settles
  setHidden(hidden: boolean): void; // suspends the context while the page is hidden, resumes it after
  dispose(): void;
}

// Upper bounds on simultaneous voices per group. Dig and place share one small pool; alerts keep their own slots.
const GROUP_MAX: Record<VoiceGroup, number> = { ui: 4, dig: 6, alert: 4, world: 16 };
const WIND_BY_BIOME: Readonly<Record<string, number>> = { jungle: 0.5, glacier: 1, desert: 0.8, farmland: 0.4 };
const LOOP_KINDS: readonly MachineLoopKind[] = ['engine', 'drill', 'pump'];
// A loop stops on machine-fuel-out or machine-lost; without any refresh for this long it fades out as a safety net.
const LOOP_TIMEOUT = 1.5;
// machine-work's cause names the job: bore is the drill, pump is the pump. Pipe laying has no loop.
const LOOP_BY_JOB: Readonly<Record<string, MachineLoopKind>> = { bore: 'drill', pump: 'pump' };
const DUCKED = 0.35; // bus level while paused
// Music steps down for a moment under these alerts, and at eruption onset (see frame()).
const DUCK_KINDS: ReadonlySet<GameEventKind> = new Set<GameEventKind>(['wall-breached', 'building-lost', 'evac-blocked']);
const DUCK_DB = 4;
const DUCK_HOLD = 1.5; // seconds
const OGG_TYPE = 'audio/ogg; codecs="opus"';

function defaultCanPlay(mime: string): string {
  return typeof Audio === 'function' ? new Audio().canPlayType(mime) : '';
}

function defaultContext(): AudioContext | null {
  const Ctor = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

interface Buses {
  master: GainNode;
  music: GainNode;
  ambience: GainNode;
  world: GainNode;
  ui: GainNode;
}

type Beds = Record<ClipId, Bed>;

interface LoopEntry {
  loop: Loop;
  vg: GainNode;
  pn: StereoPannerNode;
  seen: number;
}

class Engine implements Audio {
  private ctx: AudioContext | null = null;
  private buses: Buses | null = null;
  private music: Music | null = null;
  private score: Score | null = null;
  private duck: GainNode | null = null;
  private beds: Beds | null = null;
  private loading = false;
  private disposed = false;
  private paused = false;
  private hiddenSuspended = false;
  private muted = false;
  private volumes: Volumes = { ...defaultVolumes };
  private danger = 0;
  private ignites = 0;
  private last = 0;
  private phase: Phase | null = null;
  private readonly requested = new Set<TrackId>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly ends: Record<VoiceGroup, number[]> = { ui: [], dig: [], alert: [], world: [] };
  private readonly loops = new Map<string, LoopEntry>();
  private readonly basePath: string;
  private readonly makeContext: () => AudioContext | null;
  private readonly canPlay: (mime: string) => string;

  constructor(opts: AudioOptions) {
    this.basePath = opts.basePath ?? './audio/';
    this.makeContext = opts.makeContext ?? defaultContext;
    this.canPlay = opts.canPlay ?? defaultCanPlay;
  }

  get state(): AudioState {
    if (!this.ctx) return 'locked';
    return this.ctx.state === 'running' ? 'running' : 'suspended';
  }

  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const c = this.makeContext();
      if (!c) return;
      this.ctx = c;
      this.build(c);
    }
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        // Still locked: the next user gesture calls unlock again.
      }
    }
    this.load(this.ctx);
  }

  setVolumes(v: Partial<Volumes>): void {
    const cur = this.volumes;
    this.volumes = {
      master: clamp(v.master ?? cur.master, 0, 1),
      music: clamp(v.music ?? cur.music, 0, 1),
      ambience: clamp(v.ambience ?? cur.ambience, 0, 1),
      effects: clamp(v.effects ?? cur.effects, 0, 1),
    };
    this.applyMix(this.ctx?.currentTime ?? 0);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMix(this.ctx?.currentTime ?? 0);
  }

  frame(f: FrameInput): void {
    const c = this.ctx;
    const beds = this.beds;
    const music = this.music;
    const score = this.score;
    if (!c || !beds || !music || !score || this.disposed || c.state !== 'running') return;
    const now = c.currentTime;
    const dt = clamp(now - this.last, 0, 0.25);
    this.last = now;
    this.paused = f.paused;
    this.danger = smoothDanger(this.danger, clamp(f.danger, 0, 1), dt);
    this.ignites *= Math.exp(-dt / 3);
    const track = musicTrackFor(f.phase);
    this.requestTrack(c, track);
    score.select(track, now);
    if (f.phase === 'eruption' && this.phase !== 'eruption') this.duckMusic(now);
    this.phase = f.phase;
    const targets = layerTargets(f.phase, this.danger);
    // The synthesised stems step aside while the recorded track for the phase is audible.
    music.setTargets(score.recorded() ? { ...targets, pad: 0, pulse: 0, rhythm: 0 } : targets);
    music.setTension(this.danger, now);
    music.update(now);
    beds.surf.setLevel(0.18, now);
    beds.wind.setLevel(0.12 * (WIND_BY_BIOME[f.biome] ?? 0.6) * (f.night ? 1.3 : 1), now);
    beds.rain.setLevel(f.rain ? 0.22 : 0, now);
    beds.rumble.setLevel((f.phase === 'eruption' ? 0.15 : 0) + 0.5 * this.danger, now);
    beds.fire.setLevel(clamp(this.ignites * 0.04, 0, 0.5), now);
    this.applyMix(now);
    for (const [key, e] of this.loops) {
      if (now - e.seen > LOOP_TIMEOUT) {
        e.loop.stop(now);
        this.loops.delete(key);
      }
    }
  }

  events(events: readonly GameEvent[], listener: Listener): void {
    const c = this.ctx;
    if (!c || !this.buses || this.disposed || c.state !== 'running') return;
    const now = c.currentTime;
    for (const burst of groupEvents(events)) {
      if (DUCK_KINDS.has(burst.kind)) this.duckMusic(now);
      this.play(c, burst, listener, now);
    }
  }

  ui(kind: UiKind): void {
    const c = this.ctx;
    if (!c || this.disposed || c.state !== 'running') return;
    this.sound(c, 'ui', UI_CUES[kind], 1, undefined, 0, 1, c.currentTime);
  }

  outcome(saved: boolean): void {
    const c = this.ctx;
    if (!c || this.disposed || c.state !== 'running') return;
    this.sound(c, 'alert', saved ? OUTCOME_CUES.saved : OUTCOME_CUES.lost, 1, undefined, 0, 1, c.currentTime);
  }

  setHidden(hidden: boolean): void {
    const c = this.ctx;
    if (!c || this.disposed) return;
    if (hidden && c.state === 'running') {
      this.hiddenSuspended = true;
      void c.suspend().catch(() => undefined);
    } else if (!hidden && this.hiddenSuspended) {
      this.hiddenSuspended = false;
      void c.resume().catch(() => undefined);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const e of this.loops.values()) e.loop.stop(this.ctx?.currentTime ?? 0);
    this.loops.clear();
    void this.ctx?.close().catch(() => undefined);
  }

  private build(c: AudioContext): void {
    const master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 3;
    master.connect(comp);
    comp.connect(c.destination);
    const bus = (): GainNode => {
      const g = c.createGain();
      g.connect(master);
      return g;
    };
    const music = bus();
    // Music passes through a duck gain (alerts and eruption onset) before its bus.
    const duck = c.createGain();
    duck.connect(music);
    this.duck = duck;
    this.buses = { master, music, ambience: bus(), world: bus(), ui: bus() };
    this.music = new Music(c, duck);
    this.score = new Score(c, duck);
    const amb = this.buses.ambience;
    this.beds = {
      surf: new Bed(c, amb, (x, o) => lfoNoise(x, o, 'lowpass', 500, 0.7, 0.12, 0.5, 0.5)),
      wind: new Bed(c, amb, (x, o) => lfoNoise(x, o, 'bandpass', 350, 0.8, 0.07, 0.3, 0.7)),
      rain: new Bed(c, amb, (x, o) => lfoNoise(x, o, 'highpass', 3000, 0.5, 0.5, 0.05, 0.3)),
      rumble: new Bed(c, amb, (x, o) => {
        tone(x, o, 38, 0.5);
        lfoNoise(x, o, 'lowpass', 120, 0.7, 0.2, 0.1, 0.4);
      }),
      fire: new Bed(c, amb, (x, o) => lfoNoise(x, o, 'bandpass', 2800, 2, 9, 0.2, 0.3)),
    };
    this.applyMix(c.currentTime);
  }

  // Decodes the CC0 clips once, after unlock. Music is not here: each track loads when its phase first plays.
  // A failed fetch or decode leaves the synthesised fallback running.
  private load(c: AudioContext): void {
    if (this.loading) return;
    this.loading = true;
    for (const a of MANIFEST) if (isClipId(a.id)) void this.fetchClip(c, a.id, this.basePath + a.file);
  }

  private requestTrack(c: AudioContext, track: TrackId): void {
    if (this.requested.has(track)) return;
    this.requested.add(track);
    const entry = MANIFEST.find((a) => a.id === track);
    if (!entry) return;
    // Ogg Opus where the browser plays it, otherwise the AAC copy (Safari).
    const file = this.canPlay(OGG_TYPE) !== '' || !entry.altFile ? entry.file : entry.altFile;
    void this.fetchTrack(c, track, this.basePath + file);
  }

  private async fetchTrack(c: AudioContext, track: TrackId, url: string): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const clip = await c.decodeAudioData(await res.arrayBuffer());
      if (this.disposed || !this.score) return;
      this.score.attach(track, clip, c.currentTime);
    } catch {
      // Keep the synthesised stems for this phase.
    }
  }

  // Linear gain curve on the music duck: 4 dB down for 1.5 s, with short attack and release.
  private duckMusic(now: number): void {
    const d = this.duck;
    if (!d) return;
    const { values, duration } = duckCurve(DUCK_DB, DUCK_HOLD);
    d.gain.cancelScheduledValues(now);
    d.gain.setValueCurveAtTime(values, now, duration);
  }

  private async fetchClip(c: AudioContext, id: ClipId, url: string): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const clip = await c.decodeAudioData(await res.arrayBuffer());
      if (this.disposed || !this.beds) return;
      this.buffers.set(id, clip);
      // Fire is not looped (its loop seam clicks after Opus coding), so the clip is only the ignite one-shot.
      if (id !== 'fire') this.beds[id].attach(c, clip, c.currentTime);
    } catch {
      // Keep the synthesised fallback.
    }
  }

  private applyMix(now: number): void {
    const b = this.buses;
    if (!b) return;
    const duck = this.paused ? DUCKED : 1;
    const v = this.volumes;
    b.master.gain.setTargetAtTime(this.muted ? 0 : v.master, now, 0.05);
    b.music.gain.setTargetAtTime(v.music * duck, now, 0.15);
    b.ambience.gain.setTargetAtTime(v.ambience * duck, now, 0.15);
    b.world.gain.setTargetAtTime(v.effects, now, 0.05);
    b.ui.gain.setTargetAtTime(v.effects, now, 0.05);
  }

  private play(c: AudioContext, b: Burst, l: Listener, now: number): void {
    if (!this.buses) return;
    if (b.kind === 'machine-work') {
      const job = b.cause === undefined ? undefined : LOOP_BY_JOB[b.cause];
      if (job) this.loopSeen(c, job, b, l, now);
      return;
    }
    // An excavator or bulldozer digging (cause 'machine') keeps its engine loop running.
    if (b.kind === 'dig' && b.cause === 'machine') this.loopSeen(c, 'engine', b, l, now);
    if (b.kind === 'machine-fuel-out' || b.kind === 'machine-lost') for (const k of LOOP_KINDS) this.stopLoop(k, b, now);
    if (b.kind === 'ignite') this.ignites += b.n;
    const spec = EVENT_CUES[b.kind];
    const pos = spatial(b.x, b.z, l);
    // Critical alerts are centred and never fall below audibility while on screen.
    const centred = spec.group === 'alert' || spec.group === 'ui';
    const gain = spec.group === 'alert' ? Math.max(pos.gain, 0.6) : pos.gain;
    if (gain < 0.02) return;
    this.sound(c, spec.group, spec.cue, b.n, b.cause, centred ? 0 : pos.pan, gain, now);
  }

  // Starts one voice in `group` if the pool has room. Counts repeats of one burst as a louder sound, not extra voices.
  private sound(c: AudioContext, group: VoiceGroup, cue: Cue, n: number, cause: string | undefined, pan: number, gain: number, now: number): void {
    const b = this.buses;
    if (!b) return;
    const live = this.ends[group].filter((e) => e > now);
    this.ends[group] = live;
    if (live.length >= GROUP_MAX[group]) return;
    const vg = c.createGain();
    vg.gain.value = gain;
    const pn = c.createStereoPanner();
    pn.pan.value = pan;
    vg.connect(pn);
    pn.connect(group === 'ui' ? b.ui : b.world);
    const dur = cue(c, vg, now + 0.01, {
      gain: Math.min(1.6, 1 + 0.25 * Math.log2(Math.max(1, n))),
      n,
      cause,
      buffer: (name) => this.buffers.get(name) ?? null,
    });
    if (dur > 0) this.ends[group].push(now + 0.01 + dur);
  }

  // A machine's loop starts on its first work event and follows its position while events keep arriving.
  private loopSeen(c: AudioContext, kind: MachineLoopKind, b: Burst, l: Listener, now: number): void {
    if (!this.buses) return;
    const key = `${kind}#${b.id ?? 0}`;
    const pos = spatial(b.x, b.z, l);
    let e = this.loops.get(key);
    if (!e) {
      const vg = c.createGain();
      vg.gain.value = 0;
      const pn = c.createStereoPanner();
      vg.connect(pn);
      pn.connect(this.buses.world);
      e = { loop: startMachineLoop(c, vg, kind, now), vg, pn, seen: now };
      this.loops.set(key, e);
    }
    e.seen = now;
    e.vg.gain.setTargetAtTime(pos.gain, now, 0.1);
    e.pn.pan.setTargetAtTime(pos.pan, now, 0.1);
  }

  private stopLoop(kind: MachineLoopKind, b: Burst, now: number): void {
    const key = `${kind}#${b.id ?? 0}`;
    const e = this.loops.get(key);
    if (!e) return;
    e.loop.stop(now);
    this.loops.delete(key);
  }
}

export function createAudio(opts: AudioOptions = {}): Audio {
  return new Engine(opts);
}
