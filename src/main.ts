import { Mat } from './sim/materials';
import { generateLevel } from './game/procgen';
import { Game, type GameOptions, type Phase } from './game/game';
import { scoreOf } from './game/economy';
import { LEVELS, LEVEL_COUNT, validatedLevel } from './game/levels';
import { ASH_RADIUS, RAIN_RADIUS } from './game/hazards';
import { dailyIndex } from './game/meta';
import { applyPlan, solve, type Plan } from './game/solver';
import type { Level } from './game/level';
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
import { Fall, Smoke } from './render/particles';
import { createRenderer } from './render/renderer';
import { Hud, SPEEDS, type Session, type Speed } from './ui/hud';
import { Tools, type Column } from './ui/tools';
import { Menu } from './ui/menu';
import { ForecastView } from './ui/forecast-view';
import { capsOf, gameOptionsOf, OPEN_CAPS, type Caps } from './ui/caps';
import { browserStorage, ProfileStore, settle } from './ui/progress';
import { levelOptionsOf, localIsoDate, parseRoute, type GameRoute, type Route } from './ui/route';
import { Coach } from './ui/coach';

const TICK_MS = 1000 / 30;
const MAX_STEPS_PER_FRAME = 8;
// A quake shakes the camera target for SHAKE_MS, by up to SHAKE_AMP world units (none with reduced motion).
const SHAKE_MS = 700;
const SHAKE_AMP = 0.35;
// The island fills this share of the free area (the viewport minus HUD panels): a 6 % margin each side.
const FIT_SPAN = 0.88;
// World units visible vertically in the opening close view: at 720 px a villager (1.54 units tall) is about 41 px.
const FOCUS_ZOOM = 22;
const NO_BYTES: Uint8Array = new Uint8Array(0);
// Title-screen turn: one full revolution in about 100 s.
const ATTRACT_RAD_PER_MS = (2 * Math.PI) / 100_000;

interface Point {
  readonly x: number;
  readonly z: number;
}

interface CalderaDebug {
  readonly screen: 'menu' | 'campaign' | 'workshop' | 'game';
  readonly bank: number;
  readonly unlocked: readonly string[];
  readonly level: number | null; // campaign or daily level index
  readonly isDaily: boolean;
  readonly forecastCount: number; // columns the Forecast overlay marks; 0 while off
  readonly tick: number;
  readonly frames: number;
  readonly hash: string;
  readonly renderer: 'webgl2' | 'webgpu';
  readonly fx: boolean;
  readonly phase: Phase;
  readonly alive: number;
  readonly dead: number;
  readonly evacuated: number;
  readonly saved: boolean;
  readonly orders: number; // non-cancelled orders
  readonly ordersDone: number;
  readonly speed: Speed;
  readonly budget: number; // 0 = unlimited
  readonly spent: number;
  readonly machines: number; // hired machines still alive
  readonly score: number; // total score; only meaningful once the phase is over
  readonly village: { readonly x: number; readonly z: number };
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

function levelFor(route: Route): Level {
  switch (route.kind) {
    case 'menu':
      // The title screen's attract view: the first validated level, in survey.
      return validatedLevel(0);
    case 'campaign':
    case 'daily':
      return validatedLevel(route.index);
    case 'tutorial':
      return validatedLevel(TUTORIAL_LEVEL);
    case 'practice':
      return generateLevel(route.seed, levelOptionsOf(location.search));
  }
}

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const rendererParam = params.get('renderer');
  const prefer = rendererParam === 'webgl2' || rendererParam === 'webgpu' ? rendererParam : undefined;
  const fx = params.get('fx') !== '0';
  // ?stopAt=N freezes the sim at tick N while still rendering, so screenshots compare the same world.
  const stopAtParam = Number(params.get('stopAt') ?? 'Infinity');
  const stopAt = Number.isNaN(stopAtParam) ? Infinity : stopAtParam;

  const store = new ProfileStore(browserStorage());
  // The one place the clock is read: today's local date, for the Daily button.
  const today = localIsoDate(new Date());
  const route = parseRoute(location.search, (date) => dailyIndex(date, LEVEL_COUNT));
  const run: GameRoute | null = route.kind === 'menu' ? null : route;
  // Campaign and daily runs are played with the profile's loadout; the raw seed path and the title view get everything.
  const campaignLike = run !== null && run.kind !== 'practice';
  const caps: Caps = campaignLike ? capsOf(store.current) : OPEN_CAPS;
  const options: GameOptions | undefined = campaignLike ? gameOptionsOf(caps) : undefined;
  const level = levelFor(route);
  // The solver's plan is computed from the untouched level, before the live game takes that world.
  const plan: Plan | null = (run?.kind === 'campaign' || run?.kind === 'tutorial') && run.autoplan ? autoplanFor(level) : null;
  const game = new Game(level, options);
  if (plan) {
    applyPlan(game, plan);
    game.startPrepare();
  }
  if (run?.kind === 'practice' && params.get('phase') === 'eruption') {
    game.startPrepare();
    game.startEruption();
  }
  const session: Session = {
    speed: toSpeed(Number(params.get('speed') ?? '1')),
    paused: false,
    elevation: false,
    flow: false,
  };
  const { world, terrain } = game;
  const W = world.w;
  const forecast = new ForecastView(game);
  const playing = run !== null;
  let settled = false;

  const canvasEl = document.getElementById('game');
  if (!(canvasEl instanceof HTMLCanvasElement)) throw new Error('caldera: missing #game canvas element in index.html');
  const canvas = canvasEl;
  const renderer = await createRenderer(canvas, prefer);
  const mesher = new WorldMesher(world, game.buildings);
  const smoke = new Smoke();
  const camera = new Camera();

  const aspect = (): number => canvas.width / canvas.height;
  const clientToNdc = (clientX: number, clientY: number): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2];
  };
  const pick = (clientX: number, clientY: number): Column | null => {
    const [nx, ny] = clientToNdc(clientX, clientY);
    const hit = pickColumn(world, camera.ray(nx, ny, aspect()));
    return hit ? { x: hit.x, z: hit.z } : null;
  };

  const tools = new Tools({
    game,
    caps,
    pick,
    submit: (spec) => {
      const order = game.orders.add(spec);
      if (order) hud.record(order.id, spec);
      else hud.flash(hud.rejected());
    },
    reject: (message) => hud.flash(message),
    now: () => performance.now(),
  });
  const uiRoot = document.getElementById('ui');
  if (!(uiRoot instanceof HTMLElement)) throw new Error('caldera: missing #ui element in index.html');
  uiRoot.hidden = !playing;
  const mode =
    run?.kind === 'daily' ? 'DAILY' : run?.kind === 'campaign' ? `LEVEL ${run.index + 1}` : run?.kind === 'tutorial' ? 'TUTORIAL' : 'PRACTICE';
  const counter = run?.kind === 'campaign' ? LEVELS[run.index].counter : null;
  const hud = new Hud(uiRoot, { game, tools, session, caps, forecast, mode, counter });
  // The tutorial's coach panel is added after the HUD, which rebuilds the root's markup.
  const coach =
    run?.kind === 'tutorial' ? new Coach(appendElement(uiRoot, 'coach'), game, () => location.assign(location.pathname)) : null;
  const night = level.modifiers?.includes('night') ?? false;
  const screenRoot = document.getElementById('screen');
  if (!(screenRoot instanceof HTMLElement)) throw new Error('caldera: missing #screen element in index.html');
  screenRoot.hidden = playing;
  const menu = playing ? null : new Menu(screenRoot, store, today);

  const village = {
    x: Math.round(game.buildings.reduce((s, b) => s + b.def.x + b.def.w / 2, 0) / game.buildings.length),
    z: Math.round(game.buildings.reduce((s, b) => s + b.def.z + b.def.d / 2, 0) / game.buildings.length),
  };
  // Weather that is drawn, not simulated: rain streaks in preparation and eruption, ash flecks in the eruption.
  const rain = level.modifiers?.includes('rain')
    ? new Fall({
        count: 320,
        x0: village.x - RAIN_RADIUS,
        z0: village.z - RAIN_RADIUS,
        x1: village.x + RAIN_RADIUS,
        z1: village.z + RAIN_RADIUS,
        top: 24,
        speed: 26,
        drift: 0.6,
        half: [0.02, 0.4, 0.02],
        rgba: [170, 190, 210, 190],
        seed: 0x7a1e,
      })
    : null;
  const ash = level.hazards?.includes('ashfall')
    ? new Fall({
        count: 260,
        x0: Math.max(0, level.vents[0].x - ASH_RADIUS),
        z0: Math.max(0, level.vents[0].z - ASH_RADIUS),
        x1: Math.min(W - 1, level.vents[0].x + ASH_RADIUS),
        z1: Math.min(world.d - 1, level.vents[0].z + ASH_RADIUS),
        top: 18,
        speed: 1.6,
        drift: 0.8,
        half: [0.05, 0.05, 0.05],
        rgba: [190, 190, 186, 230],
        seed: 0xa511,
      })
    : null;
  const quakeTick = level.quakeTick;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shakeUntil = 0;
  let shaken = false;

  // Start facing the quarter from which the villagers stand in front of their houses rather than behind them.
  camera.quarter = visibleQuarter(game);
  // Fits the island into the part of the viewport the HUD leaves free. Re-run on F.
  const fitCamera = (): void => {
    const a = freeArea();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ndcX = (px: number): number => (px / vw) * 2 - 1;
    const ndcY = (py: number): number => 1 - (py / vh) * 2;
    camera.fitPoints(
      framePoints(game),
      [(ndcX(a.left) + ndcX(a.right)) / 2, (ndcY(a.top) + ndcY(a.bottom)) / 2],
      [(ndcX(a.right) - ndcX(a.left)) * FIT_SPAN, (ndcY(a.top) - ndcY(a.bottom)) * FIT_SPAN],
      vw / vh,
    );
  };

  // Centres the view between the village and the first vent at a zoom where houses and people read.
  const focusCamera = (): void => {
    const vent = level.vents[0];
    const cx = Math.round((village.x + vent.x) / 2);
    const cz = Math.round((village.z + vent.z) / 2);
    camera.target = [cx + 0.5, terrain.top[cx + cz * W] + 0.5, cz + 0.5];
    camera.zoom = FOCUS_ZOOM;
  };

  // Survey labels for the vents and the fumarole, placed over their columns each frame.
  const labelRoot = appendElement(uiRoot, 'map-labels');
  const mapLabels = mapLabelsOf(level).map((m) => {
    const el = document.createElement('div');
    el.className = 'map-label';
    el.textContent = m.text;
    labelRoot.append(el);
    return { ...m, el };
  });

  let frames = 0;
  let acc = 0;
  let last = performance.now();
  let lastViewProj = camera.viewProj(aspect());
  const screenOf = (x: number, z: number): [number, number] => {
    const [nx, ny] = project(lastViewProj, [x + 0.5, terrain.top[x + z * W], z + 0.5]);
    return [((nx + 1) / 2) * canvas.clientWidth, ((1 - ny) / 2) * canvas.clientHeight];
  };

  window.__caldera = {
    get screen() {
      return menu ? menu.screen : 'game';
    },
    get bank() {
      return store.current.bank;
    },
    get unlocked() {
      return [...store.current.unlocked];
    },
    level: run?.kind === 'campaign' || run?.kind === 'daily' ? run.index : null,
    campaign: LEVELS.map((e, index) => ({ index, hazards: [...e.hazards], modifiers: [...e.modifiers], counter: e.counter })),
    get labels() {
      return mapLabels.filter((m) => !m.el.hidden).map((m) => m.text);
    },
    get shaking() {
      return performance.now() < shakeUntil;
    },
    isDaily: run?.kind === 'daily',
    get forecastCount() {
      return forecast.count;
    },
    get tick() {
      return world.tick;
    },
    get frames() {
      return frames;
    },
    get hash() {
      return game.hash();
    },
    renderer: renderer.kind,
    fx,
    get phase() {
      return game.phase;
    },
    get alive() {
      return game.alive;
    },
    get dead() {
      return game.dead;
    },
    get evacuated() {
      return game.evacuated;
    },
    get saved() {
      return game.saved;
    },
    get orders() {
      return game.orders.orders.filter((o) => o.status !== 'cancelled').length;
    },
    get ordersDone() {
      return game.orders.orders.filter((o) => o.status === 'done').length;
    },
    get speed() {
      return session.speed;
    },
    get budget() {
      return game.budget;
    },
    get spent() {
      return game.spent;
    },
    get machines() {
      return game.fleet.machines.filter((m) => m.alive).length;
    },
    get score() {
      return scoreOf(game).total;
    },
    village,
    get zoom() {
      return camera.zoom;
    },
    vents: level.vents.map((v) => ({ x: v.x, z: v.z })),
    machineCells: () => game.fleet.machines.filter((m) => m.alive).map((m) => ({ x: m.x, z: m.z })),
    landExtremes: () => landExtremes(game),
    screenOf,
    topAt: (x, z) => terrain.top[x + z * W],
    isWalkable: (x, z) => terrain.walkable(x, z),
  };

  const resize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.resize(Math.round(window.innerWidth * dpr), Math.round(window.innerHeight * dpr));
  };
  window.addEventListener('resize', resize);
  resize();
  // The HUD and canvas are laid out now, so the free area can be read from the panels.
  fitCamera();
  // Games open on a close view between the village and the vent; F fits the whole island.
  if (playing) focusCamera();
  // ?zoom=N sets the visible height in world units. ?look=village or ?look=x,y,z sets the camera target, for close-up checks.
  const zoom = Number(params.get('zoom'));
  if (params.has('zoom') && Number.isFinite(zoom)) camera.zoom = zoom;
  const look = params.get('look') ?? '';
  if (look === 'village') camera.target = [village.x + 0.5, terrain.top[village.x + village.z * W] + 0.5, village.z + 0.5];
  else {
    const xyz = look.split(',').map(Number);
    if (xyz.length === 3 && xyz.every(Number.isFinite)) camera.target = [xyz[0], xyz[1], xyz[2]];
  }
  lastViewProj = camera.viewProj(aspect());

  // Survey overlays depend only on the terrain and the forecast, which do not change in survey: built once per change.
  let overlayKey = '';
  let overlayBytes: Uint8Array = NO_BYTES;
  const surveyBytes = (): Uint8Array => {
    const key = `${session.elevation}${session.flow}${forecast.revision}`;
    if (key !== overlayKey) {
      overlayKey = key;
      const cubes: Cube[] = [...markerCubes(level, terrain)];
      if (session.elevation) cubes.push(...elevationCubes(terrain));
      if (session.flow) cubes.push(...flowCubes(level, terrain));
      cubes.push(...forecast.cubes());
      overlayBytes = cubeBytes(cubes);
    }
    return overlayBytes;
  };

  let panFrom: { x: number; y: number } | null = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (!playing) return;
    if (tools.pointerDown(e)) return;
    panFrom = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!playing) return;
    tools.pointerMove(e);
    if (!panFrom) return;
    camera.pan((e.clientX - panFrom.x) / window.innerWidth, (e.clientY - panFrom.y) / window.innerHeight);
    panFrom = { x: e.clientX, y: e.clientY };
  });
  const endPointer = (e: PointerEvent): void => {
    if (playing) tools.pointerUp(e);
    panFrom = null;
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (!playing) return;
      const [nx, ny] = clientToNdc(e.clientX, e.clientY);
      camera.zoomAt(Math.exp(e.deltaY * 0.001), nx, ny);
    },
    { passive: false },
  );
  window.addEventListener('keydown', (e) => {
    if (!playing) return;
    if (e.code === 'KeyQ') camera.rotate(-1);
    else if (e.code === 'KeyE') camera.rotate(1);
    else if (e.code === 'KeyF') fitCamera();
    else if (e.code === 'Space') {
      // Space must not also press the focused rail or phase button.
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
      if (game.phase === 'prepare' || game.phase === 'eruption') session.paused = !session.paused;
    } else tools.key(e);
  });

  const frame = (now: number): void => {
    const dt = now - last;
    last = now;
    if (!playing) camera.spin += dt * ATTRACT_RAD_PER_MS;
    if (game.phase === 'survey') acc = 0;
    else if (game.phase !== 'over' && !session.paused) {
      // Eruption is always 1x; the speed multiplier applies to preparation only.
      acc += dt * (game.phase === 'prepare' ? session.speed : 1);
      for (let n = 0; n < MAX_STEPS_PER_FRAME && acc >= TICK_MS && world.tick < stopAt; n++) {
        // Autoplan places the solver's orders exactly as runPlan does: before the step of the tick they are due on.
        if (plan) applyPlan(game, plan);
        game.step();
        smoke.update(world);
        acc -= TICK_MS;
      }
      acc = Math.min(acc, 2 * TICK_MS); // drop backlog beyond two ticks instead of spiralling
    }
    if (quakeTick !== undefined && !shaken && game.phase === 'eruption' && game.phaseTick >= quakeTick) {
      shaken = true;
      if (!reducedMotion) shakeUntil = now + SHAKE_MS;
    }
    if (run && !settled && game.phase === 'over') {
      settled = true;
      hud.showEnd(settle(run, game, level, store));
      fitCamera();
    }

    const weatherOn = game.phase === 'prepare' || game.phase === 'eruption';
    const frameSec = Math.min(dt, 100) / 1000;
    if (rain && weatherOn) rain.update(frameSec);
    if (ash && game.phase === 'eruption') ash.update(frameSec);
    for (const m of mapLabels) {
      m.el.hidden = !playing || game.phase !== 'survey';
      if (m.el.hidden) continue;
      const [px, py] = screenOf(m.x, m.z);
      m.el.style.left = `${px}px`;
      m.el.style.top = `${py}px`;
    }

    for (const r of mesher.update()) renderer.uploadRegion(r, mesher.meshes[r]);
    tools.sync();
    coach?.update();
    renderer.setLighting({ fx, night, rain: rain !== null && weatherOn, windowsLit: night || game.phase === 'eruption' });
    const opaque: Cube[] = [...beaconCubes(level, terrain), ...pipeCubes(game)];
    renderer.uploadChunks(concatBytes([meshChunks(world), cubeBytes(opaque), machineBytes(game), villagerBytes(game, now / 1000)]));

    const translucent: Cube[] = [...ghostCubes(game, now / 1000), ...roadCubes(game)];
    const kind = tools.previewKind();
    if (kind) {
      translucent.push(...previewCubes(terrain, kind, tools.previewColumns()));
      if (tools.hover) translucent.push(...cursorCubes(terrain, tools.hover.x + tools.hover.z * W));
    }
    const overlays = game.phase === 'survey' ? surveyBytes() : NO_BYTES;
    const falling: Uint8Array[] = [];
    if (rain && weatherOn) falling.push(rain.vertices());
    if (ash && game.phase === 'eruption') falling.push(ash.vertices());
    renderer.uploadParticles(concatBytes([smoke.vertices(), overlays, cubeBytes(translucent), ...falling]));

    // The quake's shake offsets the target for this draw only, so panning and the labels keep the true view.
    const rest = camera.target;
    if (now < shakeUntil) {
      const k = ((shakeUntil - now) / SHAKE_MS) * SHAKE_AMP;
      camera.target = [rest[0] + k * Math.sin(now * 0.08), rest[1] + k * Math.cos(now * 0.11), rest[2] + k * Math.sin(now * 0.13)];
    }
    lastViewProj = camera.viewProj(aspect());
    camera.target = rest;
    renderer.draw(lastViewProj, now / 1000);
    hud.update();
    frames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// The tutorial plays the first validated level.
const TUTORIAL_LEVEL = 0;

// Survey labels: the main vent, the second vent and the fumarole.
function mapLabelsOf(level: Level): { x: number; z: number; text: string }[] {
  const out = level.vents.map((v, i) => ({ x: v.x, z: v.z, text: i === 0 ? 'vent' : 'second vent' }));
  if (level.fumarole) out.push({ x: level.fumarole.x, z: level.fumarole.z, text: 'fumarole' });
  return out;
}

// An element appended to the HUD root, after the markup the HUD built.
function appendElement(root: HTMLElement, className: string): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  root.append(el);
  return el;
}

// The solver's wall plan for a campaign level, applied by ?autoplan=1 (a test and demo hook, not a player feature).
function autoplanFor(level: Level): Plan {
  const solution = solve(level);
  if (!solution) throw new Error(`autoplan: the solver found no saving plan for seed ${level.seed}`);
  return solution.plan;
}

// The part of the viewport no HUD panel covers, in CSS pixels. Elements without a layout box (hidden ones) do not
// shrink it.
function freeArea(): { left: number; top: number; right: number; bottom: number } {
  const area = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const box = (selector: string): DOMRect | null => {
    const r = document.querySelector(selector)?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? r : null;
  };
  const top = box('#ui .top');
  if (top) area.top = top.bottom;
  const left = box('#ui .left');
  if (left) area.left = left.right;
  const orders = box('#ui .orders');
  if (orders) area.right = orders.left;
  const end = box('#ui .end');
  if (end) area.right = Math.min(area.right, end.left);
  const phase = box('#ui .phase-bar');
  if (phase) area.bottom = phase.top;
  const hint = box('#ui .hint');
  if (hint) area.top = Math.max(area.top, hint.bottom);
  const title = box('#screen .title-panel');
  if (title) area.left = title.right;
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

// The land columns furthest in -x, +x, -z and +z.
function landExtremes(game: Game): Point[] {
  const W = game.world.w;
  const cols = landColumns(game);
  const x = (c: number): number => c % W;
  const z = (c: number): number => Math.floor(c / W);
  const minBy = (key: (c: number) => number): number => cols.reduce((best, c) => (key(c) < key(best) ? c : best));
  const maxBy = (key: (c: number) => number): number => cols.reduce((best, c) => (key(c) > key(best) ? c : best));
  return [minBy(x), maxBy(x), minBy(z), maxBy(z)].map((c) => ({ x: x(c), z: z(c) }));
}

void main();
