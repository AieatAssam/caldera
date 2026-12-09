import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudio } from '../src/audio/engine';
import { EVENT_CUES } from '../src/audio/cues';
import { GAME_EVENT_KINDS, type GameEvent, type GameEventKind } from '../src/audio/events';
import { MANIFEST } from '../src/audio/manifest';
import { dangerOf, type DangerView } from '../src/audio/danger';
import { bakeLoopSeam, duckCurve, equalPowerCurves, groupEvents, layerTargets, musicTrackFor, parseVolumes, serializeVolumes, smoothDanger, spatial, defaultVolumes, type Listener, type Phase } from '../src/audio/math';
import { Mat } from '../src/sim/materials';
import { Camera, project } from '../src/render/camera';
import { World } from '../src/sim/world';
import { Terrain } from '../src/game/terrain';
import type { Game } from '../src/game/game';

// A minimal AudioContext: every node is recorded, every AudioParam accepts the calls the engine makes.
// `decodes` says whether decodeAudioData succeeds. `curves` records every value curve scheduled on any AudioParam.
function fakeContext(initial: 'running' | 'suspended' = 'running', decodes = false) {
  const env = { state: initial as string };
  const created: Record<string, number> = {};
  const starts: string[] = [];
  const curves: { length: number; duration: number }[] = [];
  const decoded = { count: 0 };
  const param = () => {
    const p = {
      value: 0,
      setValueAtTime: () => p,
      linearRampToValueAtTime: () => p,
      setTargetAtTime: () => p,
      cancelScheduledValues: () => p,
      setValueCurveAtTime: (values: Float32Array, _t: number, duration: number) => {
        curves.push({ length: values.length, duration });
        return p;
      },
    };
    return p;
  };
  const node = (kind: string) => ({
    kind,
    gain: param(),
    frequency: param(),
    Q: param(),
    pan: param(),
    threshold: param(),
    ratio: param(),
    type: 'sine',
    buffer: null as null | object,
    loop: false,
    connect: <T>(n: T): T => n,
    start: () => {
      starts.push(kind);
    },
    stop: () => undefined,
  });
  const make = (kind: string) => () => {
    created[kind] = (created[kind] ?? 0) + 1;
    return node(kind);
  };
  const ctx = {
    get state() {
      return env.state;
    },
    currentTime: 1,
    sampleRate: 8000,
    destination: node('destination'),
    createGain: make('gain'),
    createOscillator: make('osc'),
    createBiquadFilter: make('filter'),
    createBufferSource: make('buffer'),
    createStereoPanner: make('panner'),
    createDynamicsCompressor: make('compressor'),
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    resume: async () => {
      env.state = 'running';
    },
    suspend: async () => {
      env.state = 'suspended';
    },
    close: async () => undefined,
    decodeAudioData: async (): Promise<AudioBuffer> => {
      if (!decodes) throw new Error('no decoder in tests');
      decoded.count++;
      return { duration: 1, length: 1, numberOfChannels: 1, sampleRate: 8000, getChannelData: () => new Float32Array(1) } as unknown as AudioBuffer;
    },
  };
  return { ctx: ctx as unknown as AudioContext, created, starts, env, curves, decoded };
}

// Same pattern as perf.test.ts: no @types/node in this project, so only the two Node calls used here are declared.
declare const process: {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { statSync(path: string): { size: number }; readdirSync(path: string): string[] };
};

const LISTENER: Listener = { x: 50, z: 50, zoom: 96, yaw: Math.PI / 4 };

function ev(kind: GameEventKind, x: number, z: number, extra: Partial<GameEvent> = {}): GameEvent {
  return { tick: 1, kind, x, z, ...extra };
}

async function unlocked(factory: () => AudioContext | null = () => fakeContext().ctx) {
  const audio = createAudio({ makeContext: factory });
  await audio.unlock();
  return audio;
}

describe('event grouping and voice limits', () => {
  it('starts at most 6 dig voices for 100 dig events in one tick', async () => {
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    const events: GameEvent[] = [];
    for (let i = 0; i < 100; i++) events.push(ev('dig', 10 + 8 * (i % 10), 10 + 8 * Math.floor(i / 10)));
    audio.events(events, LISTENER);
    expect(f.created.panner).toBeLessThanOrEqual(6);
    expect(f.created.panner).toBeGreaterThan(0);
  });

  it('merges repeats of one kind in one 8-cell bucket into one burst', () => {
    const bursts = groupEvents(Array.from({ length: 100 }, (_, i) => ev('dig', 10.1 + i * 0.01, 10.2)));
    expect(bursts).toHaveLength(1);
    expect(bursts[0].n).toBe(100);
    expect(bursts[0].x).toBeCloseTo(10.595, 2);
  });

  it('keeps different kinds apart and different buckets apart', () => {
    const bursts = groupEvents([ev('dig', 1, 1), ev('place', 1, 1), ev('dig', 9, 1)]);
    expect(bursts).toHaveLength(3);
  });

  it('ignores event kinds it does not know', async () => {
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    audio.events([ev('not-a-kind' as GameEventKind, 50, 50)], LISTENER);
    expect(f.created.panner ?? 0).toBe(0);
    expect(groupEvents([ev('not-a-kind' as GameEventKind, 50, 50)])).toHaveLength(0);
  });

  it('drops sounds too far from the listener to hear', async () => {
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    audio.events([ev('dig', 500, 500)], LISTENER);
    expect(f.created.panner ?? 0).toBe(0);
  });

  it('every known event kind has a cue that returns a finite duration', () => {
    const f = fakeContext();
    const args = { gain: 1, n: 1, buffer: () => null };
    for (const kind of GAME_EVENT_KINDS) {
      for (const cause of [undefined, 'sand', 'rock', 'eruption', 'lost', 'saved']) {
        const d = EVENT_CUES[kind].cue(f.ctx, f.ctx.destination, 0, { ...args, cause });
        expect(Number.isFinite(d)).toBe(true);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe('machine loops', () => {
  it('starts a loop for a bore or pump job and not for pipe laying, once per machine', async () => {
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    const work = (cause: string, id: number): GameEvent => ev('machine-work', 50, 50, { cause, id });
    audio.events([work('bore', 1), work('bore', 1), work('pump', 2), work('pipe', 3)], LISTENER);
    expect(f.created.panner).toBe(2);
    audio.events([work('bore', 1)], LISTENER);
    expect(f.created.panner).toBe(2);
    audio.events([ev('machine-fuel-out', 50, 50, { cause: 'drill', id: 1 })], LISTENER);
    // Panners so far: 2 loops, the fuel-out sputter (a sound), then the dig scrape (a sound) and an engine loop.
    audio.events([ev('dig', 50, 50, { cause: 'machine', id: 4 })], LISTENER);
    expect(f.created.panner).toBe(5);
    audio.dispose();
  });
});

describe('spatial mixing', () => {
  it('pans to screen-right and left of the listener', () => {
    // Yaw 45 degrees: screen right on the ground is (cos, -sin), i.e. +x -z.
    const right = spatial(60, 40, LISTENER);
    const left = spatial(40, 60, LISTENER);
    expect(right.pan).toBeGreaterThan(0.2);
    expect(left.pan).toBeLessThan(-0.2);
    expect(spatial(50, 50, LISTENER).pan).toBeCloseTo(0, 9);
  });

  it('attenuates with distance and reaches silence at the far edge', () => {
    const near = spatial(50, 52, LISTENER).gain;
    const mid = spatial(50, 90, LISTENER).gain;
    const far = spatial(50, 200, LISTENER).gain;
    expect(near).toBe(1);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(near);
    expect(far).toBe(0);
  });

  it('reaches further when zoomed out', () => {
    const close = spatial(50, 90, { ...LISTENER, zoom: 30 }).gain;
    const overview = spatial(50, 90, { ...LISTENER, zoom: 200 }).gain;
    expect(overview).toBeGreaterThan(close);
  });
});

describe('pan against the real camera', () => {
  it('agrees in sign with the projected screen x for every quarter turn', () => {
    const points: [number, number][] = [[62, 50], [50, 62], [38, 50], [50, 38], [62, 38], [38, 62]];
    for (let quarter = 0; quarter < 4; quarter++) {
      const cam = new Camera();
      cam.target = [50, 0, 50];
      cam.quarter = quarter;
      const m = cam.viewProj(1);
      const listener: Listener = { x: 50, z: 50, zoom: cam.zoom, yaw: Math.PI / 4 + quarter * (Math.PI / 2) };
      for (const [x, z] of points) {
        const ndcX = project(m, [x, 0, z])[0];
        const pan = spatial(x, z, listener).pan;
        if (Math.abs(pan) < 0.05) continue; // on the centre line the sign is meaningless
        expect(Math.sign(pan), `quarter ${quarter} at ${x},${z}`).toBe(Math.sign(ndcX));
      }
    }
  });
});

describe('danger smoothing and layer targets', () => {
  it('rises with a 1 s attack and falls with a 2 s release', () => {
    const up = smoothDanger(0, 1, 1);
    expect(up).toBeCloseTo(1 - Math.exp(-1), 6);
    const down = smoothDanger(1, 0, 2);
    expect(down).toBeCloseTo(Math.exp(-1), 6);
    expect(smoothDanger(0.5, 0.5, 3)).toBe(0.5);
  });

  it('maps each phase to its stems and carries danger only into tension', () => {
    const survey = layerTargets('survey', 0);
    expect(survey.pad).toBeGreaterThan(0);
    expect(survey.pulse).toBe(0);
    expect(survey.rhythm).toBe(0);
    expect(layerTargets('prepare', 0).pulse).toBeGreaterThan(survey.pulse);
    const erupt = layerTargets('eruption', 0.7);
    expect(erupt.rhythm).toBe(1);
    expect(erupt.tension).toBeCloseTo(0.7, 9);
    const over = layerTargets('over', 1);
    expect(over.pulse).toBe(0);
    expect(over.rhythm).toBe(0);
    expect(over.tension).toBe(0);
  });
});

describe('volume settings', () => {
  it('round-trips valid settings', () => {
    const v = { master: 0.25, music: 0.5, ambience: 0.75, effects: 1 };
    expect(parseVolumes(serializeVolumes(v))).toEqual(v);
  });

  it('falls back to defaults for junk and clamps out-of-range numbers', () => {
    expect(parseVolumes(null)).toEqual(defaultVolumes);
    expect(parseVolumes('{not json')).toEqual(defaultVolumes);
    expect(parseVolumes('[1,2]')).toEqual(defaultVolumes);
    expect(parseVolumes('{"master":"loud"}')).toEqual(defaultVolumes);
    const v = parseVolumes('{"master":2,"music":-1,"effects":0.5}');
    expect(v.master).toBe(1);
    expect(v.music).toBe(0);
    expect(v.effects).toBe(0.5);
    expect(v.ambience).toBe(defaultVolumes.ambience);
  });
});

describe('no audio context', () => {
  it('is a silent no-op when AudioContext is unavailable', async () => {
    const audio = createAudio({ makeContext: () => null });
    await expect(audio.unlock()).resolves.toBeUndefined();
    expect(audio.state).toBe('locked');
    audio.setVolumes({ master: 0.1 });
    audio.setMuted(true);
    audio.frame({ phase: 'eruption', danger: 1, paused: false, rain: true, night: true, biome: 'jungle' });
    audio.events([ev('blast', 1, 1)], LISTENER);
    audio.ui('click');
    audio.dispose();
    audio.dispose();
  });

  it('constructs without a browser', () => {
    expect(() => createAudio()).not.toThrow();
  });

  it('resumes a suspended context on unlock, then plays', async () => {
    const f = fakeContext('suspended');
    const audio = await unlocked(() => f.ctx);
    expect(audio.state).toBe('running');
    audio.ui('click');
    expect(f.created.panner).toBe(1);
    audio.dispose();
  });
});

describe('manifest', () => {
  const fs = () => process.getBuiltinModule('node:fs');
  const sizeOf = (file: string) => fs().statSync(`${process.cwd()}/public/audio/${file}`).size;

  it('lists every recorded asset with its page, licence, changes and an existing file', () => {
    expect(MANIFEST.length).toBeGreaterThan(0);
    for (const a of MANIFEST) {
      expect(['music', 'ambience', 'sfx']).toContain(a.kind);
      expect(a.url).toMatch(/^https:\/\//);
      expect(a.page).toMatch(/^https:\/\//);
      expect(a.title.length).toBeGreaterThan(0);
      expect(a.author.length).toBeGreaterThan(0);
      // Only CC0 1.0 or CC BY 3.0 / 4.0 (checked per track on its own page); never NC, ND or SA.
      expect(a.licence).toMatch(/^(CC0 1\.0|CC BY (3\.0|4\.0))/);
      expect(a.licenceUrl).toMatch(/^https:\/\/creativecommons\.org\//);
      expect(a.edits.length).toBeGreaterThan(0);
      expect(sizeOf(a.file)).toBeGreaterThan(0);
      if (a.altFile !== undefined) expect(sizeOf(a.altFile)).toBeGreaterThan(0);
    }
  });

  it('lists every audio file in public/audio, so none ships unlisted', () => {
    const onDisk = fs().readdirSync(`${process.cwd()}/public/audio`).filter((f) => f.endsWith('.ogg') || f.endsWith('.m4a'));
    const listed = MANIFEST.flatMap((a) => (a.altFile === undefined ? [a.file] : [a.file, a.altFile]));
    expect([...onDisk].sort()).toEqual([...listed].sort());
  });

  it('gives each music track an Ogg file and an AAC copy, one track per mood', () => {
    const music = MANIFEST.filter((a) => a.kind === 'music');
    expect(music.map((a) => a.id).sort()).toEqual(['eruption', 'prepare', 'survey']);
    for (const a of music) expect(a.altFile).toMatch(/\.m4a$/);
  });

  it('keeps public/audio within the 6 MB budget', () => {
    let total = 0;
    for (const f of fs().readdirSync(`${process.cwd()}/public/audio`)) total += sizeOf(f);
    expect(total).toBeLessThanOrEqual(6 * 1024 * 1024);
  });
});

describe('danger', () => {
  // 64 x 64 columns of flat soil, topped at height 1; one hut at (10, 10). World cells are indexed x + z * W + y * W * W.
  const W = 64;
  const col = (x: number, z: number): number => x + z * W;
  function view(opts: { wet?: boolean; burning?: boolean; tick?: number; hazards?: string[] } = {}): DangerView {
    const cells = new Uint8Array(W * W * 4);
    const hut = new Int32Array([col(10, 10), col(11, 10)]);
    if (opts.burning) cells[hut[0]] = Mat.FIRE;
    return {
      level: { hazards: opts.hazards ?? ['lava'] },
      terrain: { topMat: new Uint8Array(W * W).fill(Mat.SOIL), top: new Int16Array(W * W).fill(1) },
      world: { w: W, h: 4, tick: opts.tick ?? 0, cells, meta: new Uint8Array(W * W * 4), idx: (x, y, z) => x + z * W + y * W * W },
      buildings: [{ def: { x: 10, z: 10 }, cells: hut, wet: opts.wet ? 3 : 0, destroyed: false }],
      villagers: [],
    };
  }

  it('is 0 with no front, 1 within 3 cells, linear out to 0 at 30 cells', () => {
    expect(dangerOf(view())).toBe(0);
    const near = view({ tick: 100 });
    near.terrain.topMat[col(13, 10)] = Mat.LAVA;
    expect(dangerOf(near)).toBe(1);
    const mid = view({ tick: 200 });
    mid.terrain.topMat[col(26, 10)] = Mat.LAVA; // 16 cells away
    expect(dangerOf(mid)).toBeCloseTo((30 - 16) / 27, 9);
    const far = view({ tick: 300 });
    far.terrain.topMat[col(45, 10)] = Mat.LAVA; // 35 cells away
    expect(dangerOf(far)).toBe(0);
  });

  it('is 1 while a building is burning or flooded', () => {
    expect(dangerOf(view({ burning: true, tick: 400 }))).toBe(1);
    expect(dangerOf(view({ wet: true, tick: 500 }))).toBe(1);
  });

  it('counts flood water only on flood levels, and only water that appeared after the first sample', () => {
    const sea = view({ tick: 600, hazards: ['flood'] });
    sea.terrain.topMat[col(13, 10)] = Mat.WATER;
    expect(dangerOf(sea)).toBe(0);
    const flood = view({ tick: 700, hazards: ['flood'] });
    expect(dangerOf(flood)).toBe(0);
    flood.terrain.topMat[col(13, 10)] = Mat.WATER;
    flood.world.tick = 720;
    expect(dangerOf(flood)).toBe(1);
    const rain = view({ tick: 800, hazards: ['rain'] });
    expect(dangerOf(rain)).toBe(0);
    rain.terrain.topMat[col(13, 10)] = Mat.WATER;
    rain.world.tick = 820;
    expect(dangerOf(rain)).toBe(0);
  });

  it('reuses the cached value for 10 ticks, rescans after that, and rescans when the tick rewinds', () => {
    const v = view({ tick: 800 });
    v.terrain.topMat[col(13, 10)] = Mat.MUD;
    expect(dangerOf(v)).toBe(1);
    v.terrain.topMat[col(13, 10)] = Mat.SOIL;
    v.world.tick = 805;
    expect(dangerOf(v)).toBe(1);
    v.world.tick = 810;
    expect(dangerOf(v)).toBe(0);
    v.terrain.topMat[col(13, 10)] = Mat.MUD;
    v.world.tick = 3;
    expect(dangerOf(v)).toBe(1);
  });

  it('sees fumes above the ground on a real World and Terrain', () => {
    const world = new World(16, 6, 16, 1);
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) world.set(x, 0, z, Mat.SOIL);
    world.set(5, 1, 5, Mat.WOOD);
    world.set(8, 1, 5, Mat.FUMES);
    const terrain = new Terrain(world);
    const game = {
      level: { hazards: ['gas'] },
      terrain,
      world,
      buildings: [{ def: { x: 5, z: 5 }, cells: new Int32Array([world.idx(5, 1, 5)]), wet: 0, destroyed: false }],
      villagers: [],
    };
    expect(dangerOf(game)).toBe(1);
  });

  it('a real Game satisfies the danger view', () => {
    const asView = (g: Game): DangerView => g;
    expect(typeof asView).toBe('function');
  });
});

describe('recorded music', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps each phase to its track, and game over returns to the survey track', () => {
    const phases: Phase[] = ['survey', 'prepare', 'eruption', 'over'];
    expect(phases.map(musicTrackFor)).toEqual(['survey', 'prepare', 'eruption', 'survey']);
  });

  it('crossfades on equal power: out squared plus in squared stays 1 through the fade', () => {
    const { out, in: fadeIn } = equalPowerCurves(250);
    expect(out[0]).toBe(1);
    expect(fadeIn[0]).toBe(0);
    expect(out[249]).toBeCloseTo(0, 6);
    expect(fadeIn[249]).toBeCloseTo(1, 6);
    for (let i = 0; i < 250; i++) {
      expect(out[i] ** 2 + fadeIn[i] ** 2).toBeCloseTo(1, 5);
      if (i > 0) {
        expect(out[i]).toBeLessThanOrEqual(out[i - 1]);
        expect(fadeIn[i]).toBeGreaterThanOrEqual(fadeIn[i - 1]);
      }
    }
  });

  it('bakes the loop seam: the loop is N minus the fade, opens on the tail and closes on the head', () => {
    const n = 1000;
    const fade = 100;
    const x = Float32Array.from({ length: n }, (_, i) => Math.sin(i / 7));
    const orig = Float32Array.from(x);
    expect(bakeLoopSeam([x], fade)).toBe(n - fade);
    expect(x[0]).toBeCloseTo(orig[n - fade], 6);
    expect(x[fade - 1]).toBeCloseTo(orig[fade - 1], 6);
    for (let i = fade; i < n; i++) expect(x[i]).toBe(orig[i]);
  });

  it('leaves a clip shorter than twice the fade untouched', () => {
    const x = Float32Array.from([0.5, -0.5, 0.25]);
    expect(bakeLoopSeam([x], 2)).toBe(3);
    expect(Array.from(x)).toEqual([0.5, -0.5, 0.25]);
  });

  it('ducks 4 dB for 1.5 s with a short attack and release, and returns to unity', () => {
    const { values, duration } = duckCurve(4, 1.5, 100);
    const depth = 10 ** (-4 / 20);
    expect(duration).toBeCloseTo(0.05 + 1.5 + 0.25, 9);
    expect(values[0]).toBe(1);
    expect(values[values.length - 1]).toBeCloseTo(1, 9);
    expect(Math.min(...values)).toBeCloseTo(depth, 3);
    // Held at the depth through the middle of the hold.
    expect(values[Math.round(0.8 * 100)]).toBeCloseTo(depth, 6);
  });

  it('ducks the music when an alert arrives and when eruption begins, and not again while eruption continues', async () => {
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    const frame = (phase: Phase) => audio.frame({ phase, danger: 0, paused: false, rain: false, night: false, biome: 'jungle' });
    const before = f.curves.length;
    frame('eruption');
    expect(f.curves.length).toBe(before + 1);
    expect(f.curves[f.curves.length - 1].duration).toBeCloseTo(1.8, 9);
    frame('eruption');
    expect(f.curves.length).toBe(before + 1);
    audio.events([ev('wall-breached', 50, 50)], LISTENER);
    expect(f.curves.length).toBe(before + 2);
    audio.dispose();
  });

  it('falls back to the synthesised stems when the track cannot be fetched or decoded', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, arrayBuffer: async () => new ArrayBuffer(0) }));
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    audio.frame({ phase: 'survey', danger: 0, paused: false, rain: false, night: false, biome: 'jungle' });
    await new Promise((r) => setTimeout(r, 0));
    expect(f.decoded.count).toBe(0);
    audio.dispose();
  });

  it('keeps the synthesised stems when the fetched track does not decode', async () => {
    vi.stubGlobal('fetch', async (url: string) => ({ ok: url.includes('music-'), arrayBuffer: async () => new ArrayBuffer(8) }));
    const f = fakeContext('running', false);
    const audio = await unlocked(() => f.ctx);
    audio.frame({ phase: 'survey', danger: 0, paused: false, rain: false, night: false, biome: 'jungle' });
    await new Promise((r) => setTimeout(r, 0));
    expect(f.decoded.count).toBe(0);
    audio.dispose();
  });

  it('starts the recorded track once it decodes, and picks the AAC copy when Ogg Opus is not playable', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return { ok: url.includes('music-'), arrayBuffer: async () => new ArrayBuffer(8) };
    });
    const f = fakeContext('running', true);
    const audio = createAudio({ makeContext: () => f.ctx, canPlay: () => '' });
    await audio.unlock();
    audio.frame({ phase: 'eruption', danger: 0, paused: false, rain: false, night: false, biome: 'jungle' });
    await new Promise((r) => setTimeout(r, 0));
    expect(urls.filter((u) => u.includes('music-'))).toEqual(['./audio/music-eruption.m4a']);
    expect(f.decoded.count).toBe(1);
    audio.dispose();
  });

  it('prefers the Ogg Opus file where the browser plays it', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) };
    });
    const f = fakeContext();
    const audio = createAudio({ makeContext: () => f.ctx, canPlay: () => 'probably' });
    await audio.unlock();
    audio.frame({ phase: 'prepare', danger: 0, paused: false, rain: false, night: false, biome: 'jungle' });
    await new Promise((r) => setTimeout(r, 0));
    expect(urls).toContain('./audio/music-prepare.ogg');
    audio.dispose();
  });

  it('suspends while the page is hidden and resumes when it is visible again', async () => {
    const f = fakeContext();
    const audio = await unlocked(() => f.ctx);
    audio.setHidden(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(f.env.state).toBe('suspended');
    audio.setHidden(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(f.env.state).toBe('running');
    audio.dispose();
  });
});
