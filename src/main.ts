import { Mat } from './sim/materials';
import { generateLevel } from './game/procgen';
import { Game, type GameOptions, type Phase } from './game/game';
import type { GameEvent } from './game/events';
import { scoreOf } from './game/economy';
import { LEVELS, LEVEL_COUNT, validatedLevel } from './game/levels';
import { ASH_RADIUS, RAIN_RADIUS } from './game/hazards';
import { dailyIndex, STORAGE_KEY } from './game/meta';
import { applyPlan, DIVERSION, solve, type Plan } from './game/solver';
import type { Level } from './game/level';
import type { OrderSpec } from './game/orders';
import { describeObjective, newSeries, objectiveFor, SERIES_LENGTH, seriesDone } from './game/records';
import { Camera, project, type Vec3 } from './render/camera';
import { meshChunks, WorldMesher } from './render/mesh';
import {
  beaconCubes,
  concatBytes,
  cubeBytes,
  cursorCubes,
  elevationCubes,
  flowCubes,
  ghostCubes,
  machineBytes,
  markerCubes,
  pickColumn,
  pipeCubes,
  previewCubes,
  roadCubes,
  type Cube,
} from './render/overlay';
import { villagerBytes } from './render/people';
import { Fall, pointInstances, Smoke } from './render/particles';
import { createRenderer, FreshCanvasRequired, type Renderer, type RendererOptions } from './render/renderer';
import { createAudio, type Audio, type Listener } from './audio/engine';
import { dangerOf } from './audio/danger';
import { Hud, SPEEDS, type DebriefView, type FocusTarget, type RescuePip, type Session, type Speed } from './ui/hud';
import { Tools, type Column } from './ui/tools';
import { Menu } from './ui/menu';
import { ForecastView } from './ui/forecast-view';
import { capsOf, gameOptionsOf, OPEN_CAPS, type Caps } from './ui/caps';
import { browserStorage, levelIndexOf, levelKeyOf, ProfileStore, settle, type Settlement } from './ui/progress';
import { localIsoDate, parseRoute, routeSearch, type RunConfig } from './ui/route';
import { Coach } from './ui/coach';
import { Advisor } from './ui/advisor';
import { FrameClock } from './ui/clock';
import { PauseMenu } from './ui/pause';
import { findingsOf, timelineOf } from './ui/debrief';
import { bindSound } from './ui/sound';
import {
  loadSettings,
  loadVolumes,
  reducedMotion,
  renderRatio,
  saveSettings,
  saveVolumes,
  type Settings,
} from './ui/settings';
import type { Volumes } from './audio/math';

const TICK_MS = 1000 / 30;
const MAX_TICKS_PER_FRAME = 8;
// A frame longer than this (a stalled or hidden tab) drops its backlog instead of replaying it. Slow software-rendered
// frames stay well under it, so they still catch up with up to MAX_TICKS_PER_FRAME ticks.
const STALL_MS = 1000;
// A quake shakes the camera target for SHAKE_MS, by up to SHAKE_AMP world units (none with reduced motion).
const SHAKE_MS = 700;
const SHAKE_AMP = 0.35;
// Camera moves ease over FOCUS_MS (none with reduced motion).
const FOCUS_MS = 600;
// The island fills this share of the free area (the viewport minus HUD panels): a 6 % margin each side.
const FIT_SPAN = 0.88;
// Focus framing fills less of the free area than the whole island does, so the context stays in view.
const FOCUS_SPAN = 0.72;
const NO_BYTES: Uint8Array = new Uint8Array(0);
// Title-screen turn: one full revolution in about 100 s.
const ATTRACT_RAD_PER_MS = (2 * Math.PI) / 100_000;
// The tutorial plays the first validated level.
const TUTORIAL_LEVEL = 0;
// The title screen's attract view: the first validated level.
const BACKDROP_LEVEL = 0;
// Achievement and rescue toasts stay this long.
const TOAST_MS = 4000;

interface Point {
  readonly x: number;
  readonly z: number;
}

interface View {
  target: Vec3;
  zoom: number;
}

function copy3(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

interface MapLabel {
  readonly x: number;
  readonly z: number;
  readonly text: string;
  readonly el: HTMLElement;
}

// One playthrough (or the title's attract backdrop, when config is null). Everything here is rebuilt per run; the
// renderer, camera, profile store and input listeners outlive it.
interface Run {
  readonly config: RunConfig | null;
  readonly index: number | null; // campaign or daily level index
  readonly level: Level;
  readonly game: Game;
  readonly mesher: WorldMesher;
  readonly forecast: ForecastView;
  readonly smoke: Smoke;
  readonly rain: Fall | null;
  readonly ash: Fall | null;
  readonly plan: Plan | null;
  readonly village: Point;
  readonly night: boolean;
  readonly committed: { id: number; spec: OrderSpec }[]; // orders placed in Survey or Preparation, for retry with plan
  readonly mapLabels: MapLabel[];
  readonly events: GameEvent[]; // every event of the run, drained once a frame, for the debrief
  hud: Hud | null;
  tools: Tools | null;
  coach: Coach | null;
  advisor: Advisor | null;
  shakeUntil: number;
  shaken: boolean;
  settled: boolean;
  chainOver: boolean; // a rescue run whose chain ended with this island
}

interface CalderaDebug {
  readonly screen: 'menu' | 'campaign' | 'workshop' | 'achievements' | 'settings' | 'game';
  readonly bank: number;
  readonly unlocked: readonly string[];
  readonly level: number | null; // campaign or daily level index
  readonly isDaily: boolean;
  readonly forecastCount: number; // columns the Forecast overlay marks; 0 while off
  readonly tick: number;
  readonly frames: number;
  readonly hash: string;
  readonly renderer: 'webgl2' | 'webgpu';
  readonly rendererLost: boolean; // the GPU context is gone and the game is paused until it is restored
  readonly audioState: 'locked' | 'running' | 'suspended';
  readonly fx: boolean;
  smoke: boolean; // draw smoke, flames, sparks and steam
  readonly phase: Phase;
  readonly alive: number;
  readonly dead: number;
  readonly evacuated: number;
  readonly saved: boolean;
  readonly orders: number; // non-cancelled orders
  readonly ordersDone: number;
  readonly speed: Speed;
  readonly paused: boolean;
  readonly droppedTicks: number; // ticks of backlog the frame clock discarded (stalls and frame caps)
  readonly budget: number; // 0 = unlimited
  readonly spent: number;
  readonly machines: number; // hired machines still alive
  readonly score: number; // total score; only meaningful once the phase is over
  readonly village: { readonly x: number; readonly z: number };
  readonly quarter: number; // 0-3: which way the view is turned
  readonly zoom: number; // visible height in world units; a smaller number is closer
  readonly vents: readonly Point[];
  // Every campaign entry's options and counter (the plan that beats it, '' for a plain wall).
  readonly campaign: readonly { readonly index: number; readonly hazards: readonly string[]; readonly modifiers: readonly string[]; readonly counter: string }[];
  readonly labels: readonly string[]; // text of the survey labels currently shown
  readonly shaking: boolean; // the camera is shaking from a quake
  readonly machineCells: () => Point[]; // columns of the living machines
  // The four land columns furthest in -x, +x, -z, +z: the extremes of the framed island.
  landExtremes(): Point[];
  screenOf(x: number, z: number): [number, number]; // CSS pixels, top face centre of the column
  topAt(x: number, z: number): number;
  isWalkable(x: number, z: number): boolean;
}

declare global {
  interface Window {
    __caldera: CalderaDebug;
  }
}

function toSpeed(n: number): Speed {
  return SPEEDS.find((s) => s === n) ?? 1;
}

// The level a run plays, from its config.
function levelFor(config: RunConfig): Level {
  switch (config.kind) {
    case 'campaign':
      return validatedLevel(config.level ?? 0);
    case 'daily':
      return validatedLevel(dailyIndex(config.date ?? '', LEVEL_COUNT));
    case 'tutorial':
      return validatedLevel(TUTORIAL_LEVEL);
    case 'practice':
      return generateLevel(config.seed ?? 1, config.options ?? {});
    case 'series':
      return validatedLevel(levelIndexOf(config) ?? 0);
  }
}

function modeOf(config: RunConfig, index: number | null): string {
  switch (config.kind) {
    case 'daily':
      return 'DAILY';
    case 'campaign':
      return `LEVEL ${(index ?? 0) + 1}`;
    case 'tutorial':
      return 'TUTORIAL';
    case 'practice':
      return 'PRACTICE';
    case 'series':
      return `RESCUE ${(config.series?.index ?? 0) + 1} OF ${SERIES_LENGTH}`;
  }
}

// A fresh rescue chain for a key (a date or a seed): the same key always gives the same three islands.
function seriesConfig(key: string, autoplan: boolean): RunConfig {
  return { kind: 'series', seriesKey: key, series: newSeries(key, LEVEL_COUNT), seriesTotal: 0, autoplan };
}

// The bonus objective a run asks for, in words, for the HUD. Null on routes without a campaign level.
function objectiveText(config: RunConfig, index: number | null, level: Level): string | null {
  if (index === null || config.kind === 'tutorial' || config.kind === 'practice') return null;
  return describeObjective(objectiveFor(index, level));
}

async function main(): Promise<void> {
  // UI art that fails to load is hidden rather than shown as a broken image; a later successful load shows it again.
  document.addEventListener('error', (e) => {
    if (e.target instanceof HTMLImageElement) e.target.hidden = true;
  }, true);
  document.addEventListener('load', (e) => {
    if (e.target instanceof HTMLImageElement) e.target.hidden = false;
  }, true);
  const params = new URLSearchParams(location.search);
  const rendererParam = params.get('renderer');
  const prefer = rendererParam === 'webgl2' || rendererParam === 'webgpu' ? rendererParam : undefined;
  const fx = params.get('fx') !== '0';
  let showSmoke = true; // dev: the browser tests switch smoke, flames, sparks and steam off to see what they add
  // ?stopAt=N freezes the sim at tick N while still rendering, so screenshots compare the same world.
  const stopAtParam = Number(params.get('stopAt') ?? 'Infinity');
  const stopAt = Number.isNaN(stopAtParam) ? Infinity : stopAtParam;
  // ?phase=eruption starts a practice run already in eruption (a test hook).
  const devEruption = params.get('phase') === 'eruption';

  const canvasEl = document.getElementById('game');
  if (!(canvasEl instanceof HTMLCanvasElement)) throw new Error('caldera: missing #game canvas element in index.html');
  let canvas: HTMLCanvasElement = canvasEl;
  const uiRoot = document.getElementById('ui');
  if (!(uiRoot instanceof HTMLElement)) throw new Error('caldera: missing #ui element in index.html');
  const screenRoot = document.getElementById('screen');
  if (!(screenRoot instanceof HTMLElement)) throw new Error('caldera: missing #screen element in index.html');
  const pauseRoot = document.getElementById('pause');
  if (!(pauseRoot instanceof HTMLElement)) throw new Error('caldera: missing #pause element in index.html');
  const saveNotice = document.getElementById('save-notice');
  if (!(saveNotice instanceof HTMLElement)) throw new Error('caldera: missing #save-notice element in index.html');
  const gpuNotice = document.getElementById('gpu-notice');
  if (!(gpuNotice instanceof HTMLElement)) throw new Error('caldera: missing #gpu-notice element in index.html');
  const toastEl = document.getElementById('toast');
  if (!(toastEl instanceof HTMLElement)) throw new Error('caldera: missing #toast element in index.html');

  const storage = browserStorage();
  const store = new ProfileStore(storage, globalThis.navigator?.locks ?? null);
  let settings = loadSettings(storage);
  let volumes = loadVolumes(storage);
  // The one place the clock is read: today's local date, for the Daily button.
  const today = localIsoDate(new Date());
  const audio: Audio = createAudio({ basePath: './audio/' });
  audio.setVolumes(volumes);
  audio.setMuted(settings.mute);
  bindSound(audio);

  let renderer: Renderer;
  let rendererLost = false;
  const camera = new Camera();
  const motionReduced = (): boolean => reducedMotion(settings, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // The in-app Motion setting reaches the stylesheet's reduced-motion rules through this attribute.
  const markMotion = (): void => {
    document.documentElement.toggleAttribute('data-reduced-motion', motionReduced());
  };
  markMotion();
  const session: Session = {
    speed: toSpeed(Number(params.get('speed') ?? (Object.values(store.current.best).some((v) => v > 0) ? '2' : '1'))),
    paused: false,
    elevation: false,
    flow: false,
  };
  const clock = new FrameClock({ tickMs: TICK_MS, maxTicks: MAX_TICKS_PER_FRAME, stallMs: STALL_MS });
  let droppedTicks = 0;
  let tween: { from: View; to: View; t0: number } | null = null;
  let panFrom: { id: number; x: number; y: number } | null = null;
  let frames = 0;
  let last = performance.now();
  let lastViewProj = camera.viewProj(1);
  let run: Run;
  let started = false; // the first run exists and the canvas is bound
  let toastTimer = 0;

  const aspect = (): number => canvas.width / canvas.height;
  const clientToNdc = (clientX: number, clientY: number): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2];
  };
  const pick = (clientX: number, clientY: number): Column | null => {
    const [nx, ny] = clientToNdc(clientX, clientY);
    const hit = pickColumn(run.game.world, camera.ray(nx, ny, aspect()));
    return hit ? { x: hit.x, z: hit.z } : null;
  };
  const screenOf = (x: number, z: number): [number, number] => {
    const { terrain, world } = run.game;
    const [nx, ny] = project(lastViewProj, [x + 0.5, terrain.top[x + z * world.w], z + 0.5]);
    return [((nx + 1) / 2) * canvas.clientWidth, ((1 - ny) / 2) * canvas.clientHeight];
  };

  // The player moved the camera themselves: the tutorial's first step asks for exactly this.
  const looked = (): void => {
    if (run.coach) run.coach.signals.looked = true;
  };

  // Every pointer and wheel handler of the game canvas. A replaced canvas gets them again. One pointer drives the
  // active tool (or pans with Pan); a second touch turns the gesture into a camera move: the two fingers' midpoint
  // pans and their spread zooms, and any half-drawn order is dropped.
  const touches = new Map<number, { x: number; y: number }>();
  const pinchOf = (): { x: number; y: number; d: number; a: number } | null => {
    const [a, b] = [...touches.values()];
    if (!a || !b) return null;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  let pinch: { x: number; y: number; d: number; a: number } | null = null;
  let twist = 0; // radians turned by the two fingers since the last quarter turn
  const TWIST = Math.PI / 6; // the view turns in quarter steps: 30 degrees of twist is one step
  const bindCanvas = (c: HTMLCanvasElement): void => {
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      if (!run.config || pause.isOpen) return;
      c.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size >= 2) {
          run.tools?.cancel();
          panFrom = null;
          pinch = pinchOf();
          twist = 0;
          return;
        }
      }
      if (run.tools?.pointerDown(e)) return;
      panFrom = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    c.addEventListener('pointermove', (e) => {
      if (!run.config) return;
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        const now = pinchOf();
        if (!now) return;
        camera.pan((now.x - pinch.x) / window.innerWidth, (now.y - pinch.y) / window.innerHeight);
        if (pinch.d > 0 && now.d > 0) {
          const [nx, ny] = clientToNdc(now.x, now.y);
          camera.zoomAt(pinch.d / now.d, nx, ny);
        }
        twist += Math.atan2(Math.sin(now.a - pinch.a), Math.cos(now.a - pinch.a));
        if (Math.abs(twist) >= TWIST) {
          camera.rotate(twist > 0 ? -1 : 1);
          twist = 0;
        }
        pinch = now;
        tween = null;
        looked();
        return;
      }
      run.tools?.pointerMove(e);
      if (!panFrom || panFrom.id !== e.pointerId) return;
      camera.pan((e.clientX - panFrom.x) / window.innerWidth, (e.clientY - panFrom.y) / window.innerHeight);
      if (e.clientX !== panFrom.x || e.clientY !== panFrom.y) looked();
      panFrom = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    const release = (e: PointerEvent): void => {
      touches.delete(e.pointerId);
      if (touches.size < 2) pinch = null;
      if (panFrom?.id === e.pointerId) panFrom = null;
    };
    c.addEventListener('pointerup', (e) => {
      if (!run.config) return;
      // The second finger of a camera move never commits an order.
      if (!pinch) run.tools?.pointerUp(e);
      release(e);
    });
    // pointercancel and lost capture abort the gesture: nothing is ordered.
    const abortPointer = (e: PointerEvent): void => {
      run.tools?.pointerCancel(e);
      release(e);
    };
    c.addEventListener('pointercancel', abortPointer);
    c.addEventListener('lostpointercapture', abortPointer);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!run.config) return;
        const [nx, ny] = clientToNdc(e.clientX, e.clientY);
        camera.zoomAt(Math.exp(e.deltaY * 0.001), nx, ny);
        tween = null;
        looked();
      },
      { passive: false },
    );
  };

  // Puts a fresh canvas in the page's place: a canvas that holds a WebGPU context cannot be reused for WebGL2.
  const replaceCanvas = (): void => {
    const fresh = document.createElement('canvas');
    fresh.id = 'game';
    canvas.replaceWith(fresh);
    canvas = fresh;
    if (started) bindCanvas(fresh); // at startup the canvas is bound once the first run exists
  };

  const rendererOptions = (): RendererOptions => ({ renderScale: settings.renderScale });
  // Creates the renderer. A canvas that cannot take WebGL2 is replaced once, and WebGL2 is asked for on the new one.
  const buildRenderer = async (): Promise<Renderer> => {
    try {
      return await createRenderer(canvas, prefer, rendererOptions());
    } catch (err) {
      if (!(err instanceof FreshCanvasRequired)) throw err;
      replaceCanvas();
      return createRenderer(canvas, 'webgl2', rendererOptions());
    }
  };

  const showGpuNotice = (text: string | null): void => {
    gpuNotice.hidden = text === null;
    gpuNotice.textContent = text ?? '';
  };
  const reuploadMeshes = (): void => {
    if (!run) return;
    run.mesher.meshes.forEach((mesh, i) => renderer.uploadRegion(i, mesh));
  };
  // Builds a renderer on a fresh canvas and gives it the current world again.
  const rebuildRenderer = async (): Promise<void> => {
    replaceCanvas();
    renderer = await buildRenderer();
    bindRenderer(renderer);
    reuploadMeshes();
    rendererLost = false;
    showGpuNotice(null);
    resize();
  };
  // The renderer is lost: the game pauses, the GPU is rebuilt once in place, and a fresh canvas is the fallback.
  const onRendererLost = (reason: string): void => {
    if (rendererLost) return;
    rendererLost = true;
    showGpuNotice(`Graphics were lost (${reason}). Restoring; the game is paused.`);
    void restoreRenderer();
  };
  const restoreRenderer = async (): Promise<void> => {
    let ok = false;
    try {
      ok = await renderer.recreate();
    } catch (err) {
      console.error('caldera: renderer recreate failed', err);
    }
    if (ok) {
      rendererLost = false;
      showGpuNotice(null);
      resize();
      return;
    }
    try {
      await rebuildRenderer();
    } catch (err) {
      console.error('caldera: renderer rebuild failed', err);
      showGpuNotice('Graphics could not be restored. Reload the page to continue.');
    }
  };
  const bindRenderer = (r: Renderer): void => r.onLost(onRendererLost);

  renderer = await buildRenderer();
  bindRenderer(renderer);

  // Records an order the game accepted, so retry with plan can restore it. Only Survey and Preparation count.
  const placeOrder = (r: Run, spec: OrderSpec): boolean => {
    const order = r.game.orders.add(spec);
    if (!order) {
      audio.ui('reject');
      r.hud?.flash(r.game.orders.lastRejection ?? 'Order rejected');
      return false;
    }
    audio.ui('confirm');
    r.hud?.record(order.id, spec);
    if (spec.kind !== 'evacuate') r.hud?.offerUndo(order.id);
    if (spec.kind !== 'evacuate' && (r.game.phase === 'survey' || r.game.phase === 'prepare')) r.committed.push({ id: order.id, spec });
    return true;
  };

  const liveCommitted = (r: Run): { id: number; spec: OrderSpec }[] =>
    r.committed.filter((c) => r.game.orders.orders[c.id]?.status !== 'cancelled');

  // The part of the viewport the HUD leaves open, as the NDC centre and size the camera fits points into.
  const freeNdc = (): { centre: [number, number]; span: [number, number] } => {
    const a = freeArea();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ndcX = (px: number): number => (px / vw) * 2 - 1;
    const ndcY = (py: number): number => 1 - (py / vh) * 2;
    return {
      centre: [(ndcX(a.left) + ndcX(a.right)) / 2, (ndcY(a.top) + ndcY(a.bottom)) / 2],
      span: [ndcX(a.right) - ndcX(a.left), ndcY(a.top) - ndcY(a.bottom)],
    };
  };

  // The view that frames the points inside `share` of the free area. updateLimits also takes the fit's zoom limits
  // (the island's); otherwise the current limits stay, so a focus never shrinks how far the player can zoom out.
  const fitView = (points: readonly Vec3[], share: number, updateLimits: boolean): View => {
    const saved = { target: camera.target, zoom: camera.zoom, maxZoom: camera.maxZoom, offset: camera.offset };
    const f = freeNdc();
    camera.fitPoints(points, f.centre, [f.span[0] * share, f.span[1] * share], aspect());
    const view: View = { target: copy3(camera.target), zoom: camera.zoom };
    camera.target = saved.target;
    camera.zoom = saved.zoom;
    if (!updateLimits) {
      camera.maxZoom = saved.maxZoom;
      camera.offset = saved.offset;
    }
    return view;
  };

  // Moves the camera to a view: eased, or at once with reduced motion.
  const moveTo = (view: View, animate: boolean): void => {
    if (!animate || motionReduced()) {
      camera.target = copy3(view.target);
      camera.zoom = view.zoom;
      tween = null;
      return;
    }
    tween = { from: { target: copy3(camera.target), zoom: camera.zoom }, to: view, t0: performance.now() };
  };

  const focusView = (r: Run, target: FocusTarget): View => {
    if (target === 'island') return fitView(framePoints(r.game), FIT_SPAN, true);
    if (target === 'village') return fitView(boxPoints(r.game, r.village), FOCUS_SPAN, false);
    const vent = r.level.vents[0];
    const points: Vec3[] = [...columnPoints(r.game, vent.x, vent.z)];
    // Threat: the vent, and the lava front nearest the village once lava stands.
    const front = nearestLava(r.game, r.village);
    if (front !== null) points.push(...columnPoints(r.game, front % r.game.world.w, Math.floor(front / r.game.world.w)));
    return fitView(points, FOCUS_SPAN, false);
  };

  const focus = (target: FocusTarget): void => {
    if (!run.config) return;
    looked();
    moveTo(focusView(run, target), true);
  };

  // The retry rebuilds the same config; the fresh run keeps the orders the previous attempt committed when asked.
  // A rescue chain that has ended starts again from its first island.
  const retry = (withPlan: boolean): void => {
    const r = run;
    if (!r.config) return;
    if (r.chainOver && r.config.kind === 'series') {
      startRun(seriesConfig(r.config.seriesKey ?? '', r.config.autoplan ?? false));
      return;
    }
    const blueprint = withPlan ? liveCommitted(r).map((c) => c.spec) : undefined;
    startRun({ ...r.config, blueprint });
  };

  const hudActions = {
    focus,
    rotate: (dir: 1 | -1) => {
      camera.rotate(dir);
      looked();
    },
    look: (x: number, z: number): void => {
      if (run.config) moveTo(fitView(columnPoints(run.game, x, z), FOCUS_SPAN, false), true);
    },
    retry,
    start: (config: RunConfig): void => startRun(config),
    menu: (): void => endRun(),
    mute: (): void => applySettings({ ...settings, mute: !settings.mute }),
    pause: (): void => openPause(),
  };

  // Builds one run. The HUD and labels are made only for an interactive run; the backdrop only draws the world.
  const createRun = (config: RunConfig | null, dev: boolean): Run => {
    const level = config ? levelFor(config) : validatedLevel(BACKDROP_LEVEL);
    const autoplan = config !== null && (config.kind === 'campaign' || config.kind === 'tutorial' || config.kind === 'series') && config.autoplan === true;
    const plan = autoplan ? autoplanFor(level) : null;
    // Campaign, daily and rescue runs are played with the profile's loadout; the raw seed path and the title view get everything.
    const campaignLike = config !== null && config.kind !== 'practice';
    const caps: Caps = campaignLike ? capsOf(store.current) : OPEN_CAPS;
    const options: GameOptions | undefined = campaignLike ? gameOptionsOf(caps) : undefined;
    // The solver's plan is computed from the untouched level, before the live game takes that world.
    const game = new Game(level, options);
    if (plan) {
      applyPlan(game, plan);
      game.startPrepare();
    }
    if (dev && config?.kind === 'practice') {
      game.startPrepare();
      game.startEruption();
    }
    const village = villageOf(game);
    const r: Run = {
      config,
      index: config ? levelIndexOf(config) : null,
      level,
      game,
      mesher: new WorldMesher(game.world, game.buildings),
      forecast: new ForecastView(game),
      smoke: new Smoke(),
      rain: level.modifiers?.includes('rain') ? rainOf(village) : null,
      ash: level.hazards?.includes('ashfall') ? ashOf(level, game.world) : null,
      plan,
      village,
      night: level.modifiers?.includes('night') ?? false,
      committed: [],
      mapLabels: [],
      events: [],
      hud: null,
      tools: null,
      coach: null,
      advisor: null,
      shakeUntil: 0,
      shaken: false,
      settled: false,
      chainOver: false,
    };
    if (!config) return r;
    r.tools = new Tools({
      game,
      caps,
      pick,
      submit: (spec) => {
        placeOrder(r, spec);
      },
      reject: (message) => {
        audio.ui('reject');
        r.hud?.flash(message);
      },
      now: () => performance.now(),
    });
    const counter = config.kind === 'campaign' && r.index !== null ? LEVELS[r.index] : null;
    // A diversion level's first attempt opens with the Downhill route on: the flow running past the levee is the lesson.
    if (counter?.counter === DIVERSION && (store.current.levels[levelKeyOf(level)]?.attempts ?? 0) === 0) session.flow = true;
    const bestDaily = config.kind === 'daily' ? (store.current.dailies[config.date ?? '']?.bestScore ?? 0) : 0;
    const chain = config.kind === 'series' ? config.series : undefined;
    const rescue =
      chain !== undefined
        ? {
            pips: Array.from({ length: SERIES_LENGTH }, (_, i): RescuePip => (i < chain.index ? 'done' : i === chain.index ? 'current' : 'todo')),
            runningTotal: config.seriesTotal ?? 0,
          }
        : null;
    r.hud = new Hud(uiRoot, {
      game,
      tools: r.tools,
      session,
      caps,
      forecast: r.forecast,
      actions: hudActions,
      mode: modeOf(config, r.index),
      counter,
      objective: objectiveText(config, r.index, level),
      beat: bestDaily > 0 ? bestDaily : null,
      rescue,
      muted: settings.mute,
    });
    // The tutorial's coach panel is added after the HUD, which rebuilds the root's markup.
    // The tutorial's coach is the advisor's voice there; other runs get the advisor's barks instead.
    if (config.kind === 'tutorial') r.coach = new Coach(appendElement(uiRoot, 'coach'), game, r.tools, () => endRun());
    else r.advisor = new Advisor(appendElement(uiRoot, 'advisor'));
    // Survey labels for the vents and the fumarole, placed over their columns each frame.
    const labelRoot = appendElement(uiRoot, 'map-labels');
    for (const m of mapLabelsOf(level)) {
      const el = document.createElement('div');
      el.className = 'map-label';
      el.textContent = m.text;
      labelRoot.append(el);
      r.mapLabels.push({ ...m, el });
    }
    if (config.blueprint) {
      let rejected = 0;
      for (const spec of config.blueprint) if (!placeOrder(r, spec)) rejected++;
      const restored = config.blueprint.length - rejected;
      r.hud.flash(rejected === 0 ? `Restored ${restored} orders` : `Restored ${restored} orders; ${rejected} could not be placed`);
    }
    return r;
  };

  // Makes a run the page's run: the UI root or the title shows, and the URL names the run.
  const install = (r: Run, updateUrl: boolean): void => {
    run = r;
    const interactive = r.config !== null;
    uiRoot.hidden = !interactive;
    screenRoot.hidden = interactive;
    if (!interactive) menu.show('menu');
    if (updateUrl) history.replaceState(null, '', `${location.pathname}${routeSearch(location.search, r.config)}`);
    // The island's zoom limits come from the whole land; the opening view then frames the vent, village and escape route.
    fitCameraToIsland();
    if (interactive) {
      pause.setSeed(r.game.level.seed);
      camera.quarter = visibleQuarter(r.game);
      moveTo(fitView(openingPoints(r), FOCUS_SPAN, false), false);
    }
    lastViewProj = camera.viewProj(aspect());
  };

  // Sets the island's zoom limits and framing: at start, and again when the end panel changes the free area.
  const fitCameraToIsland = (): void => {
    const f = freeNdc();
    camera.fitPoints(framePoints(run.game), f.centre, [f.span[0] * FIT_SPAN, f.span[1] * FIT_SPAN], aspect());
  };

  const startRun = (config: RunConfig, dev = false): void => {
    teardown();
    clock.reset();
    session.paused = false;
    pause.close();
    install(createRun(config, dev), true);
  };

  const endRun = (): void => {
    teardown();
    pause.close();
    session.paused = false;
    install(createRun(null, false), true);
  };

  // Drops the current run's DOM and GPU-side helpers. The renderer, camera and store stay.
  const teardown = (): void => {
    if (!run.config) return;
    run.forecast.dispose();
    uiRoot.replaceChildren();
  };

  const openPause = (): void => {
    if (!run.config || run.game.phase === 'over') return;
    pause.show(liveCommitted(run).length);
  };

  const quickRetry = (): void => {
    if (!run.config) return;
    const inProgress = run.game.phase === 'prepare' || run.game.phase === 'eruption';
    if (inProgress && !session.paused && !window.confirm('Restart this level? The run in progress is lost.')) return;
    retry(false);
  };

  // Settings change in place: the sound, the top-bar mute, both menus and, for a new render scale, the renderer.
  const applySettings = (next: Settings): void => {
    const scaleChanged = next.renderScale !== settings.renderScale;
    settings = next;
    saveSettings(storage, next);
    audio.setMuted(next.mute);
    run.hud?.setMuted(next.mute);
    pause.setSettings(next);
    menu.setSettings(next);
    markMotion();
    if (scaleChanged) rebuildRenderer().catch((err: unknown) => console.error('caldera: render scale change failed', err));
    else resize();
  };
  const applyVolumes = (next: Volumes): void => {
    volumes = next;
    saveVolumes(storage, next);
    audio.setVolumes(next);
  };

  const pause = new PauseMenu(
    pauseRoot,
    {
      resume: () => {
        pause.close();
      },
      retry: (withPlan) => {
        pause.close();
        retry(withPlan);
      },
      menu: () => endRun(),
      settings: applySettings,
      volumes: applyVolumes,
    },
    settings,
    volumes,
  );

  const menu = new Menu(
    screenRoot,
    store,
    today,
    { start: (config) => startRun(config), settings: { settings: applySettings, volumes: applyVolumes } },
    settings,
    volumes,
  );
  store.subscribe(() => {
    menu.refresh();
    saveNotice.hidden = !store.saveFailed;
  });
  saveNotice.hidden = !store.saveFailed;
  document.getElementById('copy-save')?.addEventListener('click', () => {
    navigator.clipboard.writeText(store.copyText()).catch((err: unknown) => console.error('caldera: copy save failed', err));
  });
  document.getElementById('retry-save')?.addEventListener('click', () => store.retry());
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY || e.key === null) store.refresh();
  });

  // Reads the level the page is opened on (a deep link) or the title.
  const initial = parseRoute(location.search);
  run = createRun(initial, devEruption);
  bindCanvas(canvas); // only once a run exists: pointer events during renderer creation would find none
  started = true;
  install(run, false);
  if (!initial) menu.show('menu');

  // Survey labels and the quake's shake use the live view; the tween and labels update every frame.
  const resize = (): void => {
    const dpr = renderRatio(window.devicePixelRatio);
    renderer.resize(Math.round(window.innerWidth * dpr), Math.round(window.innerHeight * dpr));
  };
  window.addEventListener('resize', resize);
  resize();
  // ?zoom=N sets the visible height in world units. ?look=village or ?look=x,y,z sets the camera target, for close-up checks.
  const zoomParam = Number(params.get('zoom'));
  if (params.has('zoom') && Number.isFinite(zoomParam)) camera.zoom = zoomParam;
  const look = params.get('look') ?? '';
  if (look === 'village') camera.target = [run.village.x + 0.5, run.game.terrain.top[run.village.x + run.village.z * run.game.world.w] + 0.5, run.village.z + 0.5];
  else {
    const xyz = look.split(',').map(Number);
    if (xyz.length === 3 && xyz.every(Number.isFinite)) camera.target = [xyz[0], xyz[1], xyz[2]];
  }
  lastViewProj = camera.viewProj(aspect());

  // Survey overlays depend only on the terrain and the forecast, which do not change in survey: built once per change.
  let overlayKey = '';
  let overlayBytes: Uint8Array = NO_BYTES;
  const surveyBytes = (r: Run): Uint8Array => {
    const key = `${session.elevation}${session.flow}${r.forecast.revision}`;
    if (key !== overlayKey) {
      overlayKey = key;
      const cubes: Cube[] = [...markerCubes(r.level, r.game.terrain)];
      if (session.elevation) cubes.push(...elevationCubes(r.game.terrain));
      if (session.flow) cubes.push(...flowCubes(r.level, r.game.terrain));
      cubes.push(...r.forecast.cubes());
      overlayBytes = cubeBytes(cubes);
    }
    return overlayBytes;
  };

  document.addEventListener('visibilitychange', () => {
    clock.reset();
    audio.setHidden(document.hidden);
  });
  window.addEventListener('keydown', (e) => {
    // A held Enter or Space would click a focused button again and again: the first press still works.
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && !typing) e.preventDefault();
    if (!run.config) return;
    if (pause.isOpen) {
      if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) pause.close();
      return;
    }
    // The debrief's Enter: the primary action, unless a focused button already takes the key.
    if (run.settled && e.key === 'Enter' && !e.repeat && !(document.activeElement instanceof HTMLButtonElement)) {
      if (run.hud?.activatePrimary()) e.preventDefault();
      return;
    }
    if (e.code === 'Escape') {
      if (run.tools?.cancel()) return;
      if (!e.repeat) openPause();
      return;
    }
    if (e.code === 'KeyP') {
      if (!e.repeat) openPause();
    } else if (e.code === 'KeyR') {
      if (!e.repeat) quickRetry();
    } else if (e.code === 'KeyQ') {
      camera.rotate(-1);
      looked();
    } else if (e.code === 'KeyE') {
      camera.rotate(1);
      looked();
    }
    else if (e.code === 'KeyF') focus('island');
    else if (e.code === 'KeyV') focus('village');
    else if (e.code === 'KeyT') focus('threat');
    else if (e.code === 'Space') {
      // Space belongs to a focused control; elsewhere it pauses the preparation or eruption clock.
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement || active instanceof HTMLInputElement || active instanceof HTMLSelectElement) return;
      e.preventDefault();
      if (!e.repeat && (run.game.phase === 'prepare' || run.game.phase === 'eruption')) session.paused = !session.paused;
    } else run.tools?.key(e);
  });

  // The audio listener is the camera: its target on the ground, its zoom and its yaw.
  const listener = (): Listener => ({
    x: camera.target[0],
    z: camera.target[2],
    zoom: camera.zoom,
    yaw: Math.PI / 4 + camera.quarter * (Math.PI / 2) + camera.spin,
  });

  const showToast = (text: string): void => {
    toastEl.textContent = text;
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, TOAST_MS);
  };

  const frame = (now: number): void => {
    const dt = now - last;
    last = now;
    const r = run;
    const g = r.game;
    if (!r.config) camera.spin += dt * ATTRACT_RAD_PER_MS;
    const paused = session.paused || pause.isOpen;
    const rate = (): number => {
      if (!r.config || paused || rendererLost || g.world.tick >= stopAt) return 0;
      if (g.phase === 'prepare') return session.speed;
      // Eruption is always 1x; the speed multiplier applies to preparation only.
      return g.phase === 'eruption' ? 1 : 0;
    };
    const stepped = clock.advance(dt, rate, () => {
      // Autoplan places the solver's orders exactly as runPlan does: before the step of the tick they are due on.
      if (r.plan) applyPlan(g, r.plan);
      g.step();
      r.smoke.reducedMotion = motionReduced() || !fx; // effects off: no sparks, flames hold still
      r.smoke.update(g.world);
      return true;
    });
    droppedTicks += stepped.dropped;
    // The events since the last frame: drained once, kept for the debrief, and played.
    const events = g.drainEvents();
    if (events.length > 0) {
      for (const e of events) {
        r.events.push(e);
        // A villager lost to fire or lava goes up in a burst of flames, sparks and smoke where they stood.
        if (e.kind === 'villager-dead' && (e.cause === 'fire' || e.cause === 'lava')) {
          const x = Math.floor(e.x);
          const z = Math.floor(e.z);
          r.smoke.burst(g.world, x, g.terrain.top[x + z * g.world.w], z);
        }
      }
      if (r.config) audio.events(events, listener());
    }
    r.advisor?.observe(g, events);
    const level = r.level;
    if (level.quakeTick !== undefined && !r.shaken && g.phase === 'eruption' && g.phaseTick >= level.quakeTick) {
      r.shaken = true;
      if (!motionReduced()) r.shakeUntil = now + SHAKE_MS;
    }
    if (r.config && !r.settled && g.phase === 'over') {
      r.settled = true;
      const result = settle(r.config, g, level, store, r.events, today);
      r.chainOver = result.series !== null && seriesDone(result.series);
      audio.outcome(g.saved);
      if (g.saved && result.medal > 0) audio.ui('medal');
      if (result.newAchievements.length > 0) showToast(`Achievement: ${result.newAchievements.map((a) => a.title).join(', ')}`);
      r.hud?.showEnd(debriefOf(r, result));
      fitCameraToIsland();
    }
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / FOCUS_MS);
      const e = 1 - (1 - k) ** 3;
      const { from, to } = tween;
      camera.target = [0, 1, 2].map((i) => from.target[i] + (to.target[i] - from.target[i]) * e) as Vec3;
      camera.zoom = from.zoom * (to.zoom / from.zoom) ** e;
      if (k >= 1) tween = null;
    }

    const weatherOn = g.phase === 'prepare' || g.phase === 'eruption';
    const frameSec = Math.min(dt, 100) / 1000;
    audio.frame({
      phase: r.config ? g.phase : 'survey',
      danger: r.config ? dangerOf(g) : 0,
      paused,
      rain: r.rain !== null && weatherOn,
      night: r.night,
      biome: level.biome ?? 'jungle',
    });
    if (r.rain && weatherOn) r.rain.update(frameSec);
    if (r.ash && g.phase === 'eruption') r.ash.update(frameSec);
    for (const m of r.mapLabels) {
      m.el.hidden = !r.config || g.phase !== 'survey';
      if (m.el.hidden) continue;
      const [px, py] = screenOf(m.x, m.z);
      m.el.style.left = `${px}px`;
      m.el.style.top = `${py}px`;
    }

    for (const reg of r.mesher.update()) renderer.uploadRegion(reg, r.mesher.meshes[reg]);
    r.tools?.sync();
    r.coach?.update();
    renderer.setLighting({ fx, night: r.night, rain: r.rain !== null && weatherOn, windowsLit: r.night || g.phase === 'eruption' });
    const opaque: Cube[] = [...beaconCubes(level, g.terrain), ...pipeCubes(g)];
    renderer.uploadChunks(concatBytes([meshChunks(g.world), cubeBytes(opaque), machineBytes(g), villagerBytes(g, now / 1000, motionReduced())]));

    const translucent: Cube[] = [...ghostCubes(g, now / 1000), ...roadCubes(g)];
    const kind = r.tools?.previewKind() ?? null;
    if (kind && r.tools) {
      translucent.push(...previewCubes(g.terrain, kind, r.tools.previewColumns()));
      if (r.tools.hover) translucent.push(...cursorCubes(g.terrain, r.tools.hover.x + r.tools.hover.z * g.world.w));
    }
    const overlays = r.config && g.phase === 'survey' ? surveyBytes(r) : NO_BYTES;
    // Smoke, rain and ash go out as camera-facing billboards (one instance per point). Overlays and the translucent
    // cubes stay cube meshes.
    const falling: Uint8Array[] = [];
    if (r.rain && weatherOn) falling.push(r.rain.instances(motionReduced()));
    if (r.ash && g.phase === 'eruption') falling.push(r.ash.instances(motionReduced()));
    renderer.uploadParticles(concatBytes([overlays, cubeBytes(translucent)]));
    renderer.uploadBillboards(concatBytes([...(showSmoke ? [pointInstances(r.smoke.vertices(true))] : []), ...falling]));

    // The quake's shake offsets the target for this draw only, so panning and the labels keep the true view.
    const rest = camera.target;
    if (now < r.shakeUntil) {
      const k = ((r.shakeUntil - now) / SHAKE_MS) * SHAKE_AMP;
      camera.target = [rest[0] + k * Math.sin(now * 0.08), rest[1] + k * Math.cos(now * 0.11), rest[2] + k * Math.sin(now * 0.13)];
    }
    lastViewProj = camera.viewProj(aspect());
    camera.target = rest;
    if (!rendererLost) renderer.draw(lastViewProj, now / 1000);
    r.hud?.update();
    frames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // What the debrief shows for a settled run: the findings, the timeline, the buttons and the rescue line.
  function debriefOf(r: Run, result: Settlement): DebriefView {
    const c = r.config;
    const series = result.series;
    const runningTotal = (c?.seriesTotal ?? 0) + (r.game.saved ? result.score : 0);
    let seriesLine: string | null = null;
    if (c?.kind === 'series' && series) {
      const best = store.current.seriesBest;
      seriesLine = seriesDone(series)
        ? `Rescue over: ${series.savedCount} of ${SERIES_LENGTH} islands saved, best chain ${best}, total ${runningTotal}`
        : `Rescue: ${series.savedCount} of ${SERIES_LENGTH} islands saved, running total ${runningTotal}`;
    }
    return {
      settlement: result,
      findings: findingsOf(r.events, r.village),
      marks: timelineOf(r.events),
      next: nextRun(r, result),
      planCount: liveCommitted(r).length,
      retryLabel: retryLabelOf(r, result),
      seriesLine,
    };
  }

  // The button that replays the run: the seed for practice, the chain for a finished rescue, the island otherwise.
  function retryLabelOf(r: Run, result: Settlement): string {
    if (result.mode === 'practice') return 'Retry seed';
    if (r.chainOver) return 'Rescue again';
    if (result.mode === 'series') return 'Retry island';
    return 'Retry';
  }

  // What follows a finished run: the next campaign level, the next rescue island, or the next practice seed. Only a
  // saved village moves on.
  function nextRun(r: Run, result: Settlement): { label: string; config: RunConfig } | null {
    const c = r.config;
    if (!c) return null;
    if (c.kind === 'campaign' && result.nextLevel !== null)
      return { label: 'Next level', config: { kind: 'campaign', level: result.nextLevel, autoplan: c.autoplan ?? false } };
    if (c.kind === 'series' && result.series !== null && !seriesDone(result.series))
      return {
        label: 'Next island',
        config: { ...c, series: result.series, seriesTotal: (c.seriesTotal ?? 0) + result.score, blueprint: undefined },
      };
    if (c.kind === 'practice')
      return { label: 'Next seed', config: { kind: 'practice', seed: (c.seed ?? 1) + 1, options: c.options } };
    return null;
  }

  window.__caldera = {
    get screen() {
      return run.config ? 'game' : menu.screen;
    },
    get bank() {
      return store.current.bank;
    },
    get unlocked() {
      return [...store.current.unlocked];
    },
    get level() {
      return run.index;
    },
    campaign: LEVELS.map((e, index) => ({ index, hazards: [...e.hazards], modifiers: [...e.modifiers], counter: e.counter })),
    get labels() {
      return run.mapLabels.filter((m) => !m.el.hidden).map((m) => m.text);
    },
    get shaking() {
      return performance.now() < run.shakeUntil;
    },
    get isDaily() {
      return run.config?.kind === 'daily';
    },
    get forecastCount() {
      return run.forecast.count;
    },
    get tick() {
      return run.game.world.tick;
    },
    get frames() {
      return frames;
    },
    get hash() {
      return run.game.hash();
    },
    get renderer() {
      return renderer.kind;
    },
    get rendererLost() {
      return rendererLost;
    },
    get audioState() {
      return audio.state;
    },
    fx,
    get smoke() {
      return showSmoke;
    },
    set smoke(on: boolean) {
      showSmoke = on;
    },
    get phase() {
      return run.game.phase;
    },
    get alive() {
      return run.game.alive;
    },
    get dead() {
      return run.game.dead;
    },
    get evacuated() {
      return run.game.evacuated;
    },
    get saved() {
      return run.game.saved;
    },
    get orders() {
      return run.game.orders.orders.filter((o) => o.status !== 'cancelled').length;
    },
    get ordersDone() {
      return run.game.orders.orders.filter((o) => o.status === 'done').length;
    },
    get speed() {
      return session.speed;
    },
    get paused() {
      return session.paused || pause.isOpen;
    },
    get droppedTicks() {
      return droppedTicks;
    },
    get budget() {
      return run.game.budget;
    },
    get spent() {
      return run.game.spent;
    },
    get machines() {
      return run.game.fleet.machines.filter((m) => m.alive).length;
    },
    get score() {
      return scoreOf(run.game).total;
    },
    get village() {
      return run.village;
    },
    get quarter() {
      return camera.quarter;
    },
    get zoom() {
      return camera.zoom;
    },
    get vents() {
      return run.level.vents.map((v) => ({ x: v.x, z: v.z }));
    },
    machineCells: () => run.game.fleet.machines.filter((m) => m.alive).map((m) => ({ x: m.x, z: m.z })),
    landExtremes: () => landExtremes(run.game),
    screenOf,
    topAt: (x, z) => run.game.terrain.top[x + z * run.game.world.w],
    isWalkable: (x, z) => run.game.terrain.walkable(x, z),
  };
}

// An element appended to the HUD root, after the markup the HUD built.
function appendElement(root: HTMLElement, className: string): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  root.append(el);
  return el;
}

// Survey labels: the main vent, the second vent and the fumarole.
function mapLabelsOf(level: Level): { x: number; z: number; text: string }[] {
  const out = level.vents.map((v, i) => ({ x: v.x, z: v.z, text: i === 0 ? 'vent' : 'second vent' }));
  if (level.fumarole) out.push({ x: level.fumarole.x, z: level.fumarole.z, text: 'fumarole' });
  return out;
}

// The solver's wall plan for a campaign level, applied by ?autoplan=1 (a test and demo hook, not a player feature).
function autoplanFor(level: Level): Plan {
  const solution = solve(level);
  if (!solution) throw new Error(`autoplan: the solver found no saving plan for seed ${level.seed}`);
  return solution.plan;
}

// The part of the viewport no HUD panel covers, in CSS pixels. Elements without a layout box (hidden ones) do not
// shrink it. Each panel trims the free area from the screen edge it sits nearest to.
function freeArea(): { left: number; top: number; right: number; bottom: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const area = { left: 0, top: 0, right: vw, bottom: vh };
  for (const selector of ['#ui .top', '#ui .left', '#ui .orders', '#ui .end', '#ui .phase-bar', '#screen .title-panel']) {
    const r = document.querySelector(selector)?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) continue;
    const gap = { left: r.left, right: vw - r.right, top: r.top, bottom: vh - r.bottom };
    // A bar spanning the screen's width can only trim the top or bottom (its left and right gaps are both zero).
    const edges: (keyof typeof gap)[] = r.width >= vw * 0.9 ? ['top', 'bottom'] : ['left', 'right', 'top', 'bottom'];
    const edge = edges.reduce((m, k) => (gap[k] < gap[m] ? k : m));
    if (edge === 'left') area.left = Math.max(area.left, r.right);
    else if (edge === 'right') area.right = Math.min(area.right, r.left);
    else if (edge === 'top') area.top = Math.max(area.top, r.bottom);
    else area.bottom = Math.min(area.bottom, r.top);
  }
  return area;
}

// Grid indices of the land columns (the sea is left out).
function landColumns(game: Game): number[] {
  const out: number[] = [];
  for (let c = 0; c < game.terrain.top.length; c++) if (game.terrain.topMat[c] !== Mat.WATER) out.push(c);
  return out;
}

// The camera quarter from which the most villagers stand between the camera and their house, not behind it. Villagers
// wait on the side of their house facing the first row of the grid, so the other sides hide them.
function visibleQuarter(game: Game): number {
  let best = 0;
  let bestCount = -1;
  for (let q = 0; q < 4; q++) {
    // Same yaw as Camera: the eye sits along (sin yaw, cos yaw) from the target.
    const yaw = Math.PI / 4 + (q * Math.PI) / 2;
    let count = 0;
    for (const v of game.villagers) {
      if (!v.alive) continue;
      const def = game.level.buildings[v.home];
      const dot = (v.x + 0.5 - (def.x + def.w / 2)) * Math.sin(yaw) + (v.z + 0.5 - (def.z + def.d / 2)) * Math.cos(yaw);
      if (dot > 0) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = q;
    }
  }
  return best;
}

// Corners of every land column's top face: the island with its volcano, without the sea around it.
function framePoints(game: Game): Vec3[] {
  const { terrain, world } = game;
  const W = world.w;
  const out: Vec3[] = [];
  for (const c of landColumns(game)) {
    const x = c % W;
    const z = Math.floor(c / W);
    for (const dx of [0, 1]) for (const dz of [0, 1]) out.push([x + dx, terrain.top[c], z + dz]);
  }
  return out;
}

// Corners of one column's top face.
function columnPoints(game: Game, x: number, z: number): Vec3[] {
  const y = game.terrain.top[x + z * game.world.w];
  const out: Vec3[] = [];
  for (const dx of [0, 1]) for (const dz of [0, 1]) out.push([x + dx, y, z + dz]);
  return out;
}

// Corners of the village's bounding box, at the top of its ground.
function boxPoints(game: Game, village: Point): Vec3[] {
  const { buildings } = game.level;
  const x0 = Math.min(...buildings.map((b) => b.x));
  const x1 = Math.max(...buildings.map((b) => b.x + b.w));
  const z0 = Math.min(...buildings.map((b) => b.z));
  const z1 = Math.max(...buildings.map((b) => b.z + b.d));
  const y = game.terrain.top[village.x + village.z * game.world.w];
  return [
    [x0, y, z0],
    [x1, y, z0],
    [x0, y, z1],
    [x1, y, z1],
  ];
}

// The opening view: the vent, the village and the escape route, all in the free area.
function openingPoints(r: Run): Vec3[] {
  const vent = r.level.vents[0];
  const safe = r.level.safe;
  return [...columnPoints(r.game, vent.x, vent.z), ...columnPoints(r.game, safe.x, safe.z), ...boxPoints(r.game, r.village)];
}

// The land column of lava nearest the village, or null while no lava stands.
function nearestLava(game: Game, village: Point): number | null {
  const { terrain, world } = game;
  const W = world.w;
  let best: number | null = null;
  let bestD = Infinity;
  for (let c = 0; c < terrain.topMat.length; c++) {
    if (terrain.topMat[c] !== Mat.LAVA) continue;
    const dx = c % W - village.x;
    const dz = Math.floor(c / W) - village.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

// Where the village stands: the mean of its huts' centres.
function villageOf(game: Game): Point {
  return {
    x: Math.round(game.buildings.reduce((s, b) => s + b.def.x + b.def.w / 2, 0) / game.buildings.length),
    z: Math.round(game.buildings.reduce((s, b) => s + b.def.z + b.def.d / 2, 0) / game.buildings.length),
  };
}

// Rain falls around the village in preparation and eruption (drawn, not simulated).
function rainOf(village: Point): Fall {
  return new Fall({
    count: 700,
    x0: village.x - RAIN_RADIUS,
    z0: village.z - RAIN_RADIUS,
    x1: village.x + RAIN_RADIUS,
    z1: village.z + RAIN_RADIUS,
    top: 24,
    speed: 26,
    drift: 0.6,
    half: [0.07, 0.5, 0.07],
    rgba: [185, 205, 225, 210],
    seed: 0x7a1e,
  });
}

// Ash flecks fall around the vent in the eruption (drawn, not simulated).
function ashOf(level: Level, world: Game['world']): Fall {
  return new Fall({
    count: 260,
    x0: Math.max(0, level.vents[0].x - ASH_RADIUS),
    z0: Math.max(0, level.vents[0].z - ASH_RADIUS),
    x1: Math.min(world.w - 1, level.vents[0].x + ASH_RADIUS),
    z1: Math.min(world.d - 1, level.vents[0].z + ASH_RADIUS),
    top: 18,
    speed: 1.2,
    drift: 0.8,
    half: [0.05, 0.05, 0.05],
    rgba: [64, 62, 60, 230],
    seed: 0xa511,
  });
}

// The land columns furthest in -x, +x, -z and +z: the extremes of the framed island.
function landExtremes(game: Game): Point[] {
  const W = game.world.w;
  const cols = landColumns(game);
  const x = (c: number): number => c % W;
  const z = (c: number): number => Math.floor(c / W);
  const minBy = (key: (c: number) => number): number => cols.reduce((best, c) => (key(c) < key(best) ? c : best));
  const maxBy = (key: (c: number) => number): number => cols.reduce((best, c) => (key(c) > key(best) ? c : best));
  return [minBy(x), maxBy(x), minBy(z), maxBy(z)].map((c) => ({ x: x(c), z: z(c) }));
}

main().catch((err: unknown) => {
  const box = document.getElementById('screen');
  if (box instanceof HTMLElement) {
    box.hidden = false;
    box.textContent = `CALDERA could not start: ${err instanceof Error ? err.message : String(err)}`;
  }
  console.error(err);
});
