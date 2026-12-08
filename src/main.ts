import { Mat } from './sim/materials';
import { generateLevel } from './game/procgen';
import { Game, type Phase } from './game/game';
import { Camera, project } from './render/camera';
import { meshChunks, WorldMesher } from './render/mesh';
import {
  beaconCubes,
  concatBytes,
  cubeBytes,
  cursorCubes,
  elevationCubes,
  flowCubes,
  ghostCubes,
  pickColumn,
  previewCubes,
  villagerCubes,
  type Cube,
} from './render/overlay';
import { Smoke } from './render/particles';
import { createRenderer } from './render/renderer';
import { Hud, SPEEDS, type Session, type Speed } from './ui/hud';
import { Tools, type Column } from './ui/tools';


const TICK_MS = 1000 / 30;
const MAX_STEPS_PER_FRAME = 8;
const FIT_FILL = 0.8; // the island spans this share of the view height at start
const NO_BYTES: Uint8Array = new Uint8Array(0);

interface CalderaDebug {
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
  readonly village: { readonly x: number; readonly z: number };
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

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const rendererParam = params.get('renderer');
  const prefer = rendererParam === 'webgl2' || rendererParam === 'webgpu' ? rendererParam : undefined;
  const seedParam = Number(params.get('seed') ?? '1');
  const seed = Number.isFinite(seedParam) ? seedParam : 1;
  const fx = params.get('fx') !== '0';
  // ?stopAt=N freezes the sim at tick N while still rendering, so screenshots compare the same world.
  const stopAtParam = Number(params.get('stopAt') ?? 'Infinity');
  const stopAt = Number.isNaN(stopAtParam) ? Infinity : stopAtParam;

  // ?hud=0 hides the HUD, for pixel checks of the 3D view alone.
  const hudParam = params.get('hud') !== '0';

  const level = generateLevel(seed);
  const game = new Game(level);
  if (params.get('phase') === 'eruption') {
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

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const renderer = await createRenderer(canvas, prefer);
  renderer.setEffects(fx);
  const mesher = new WorldMesher(world);
  const smoke = new Smoke();
  const camera = new Camera();
  camera.target = [world.w / 2, 8, world.d / 2];
  camera.fitHeight(landCorners(game), FIT_FILL);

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
    pick,
    submit: (spec) => {
      if (!game.orders.add(spec)) hud.flash('Order rejected');
    },
    now: () => performance.now(),
  });
  const uiRoot = document.getElementById('ui') as HTMLElement;
  uiRoot.hidden = !hudParam;
  const hud = new Hud(uiRoot, game, tools, session);

  let frames = 0;
  let acc = 0;
  let last = performance.now();
  let lastViewProj = camera.viewProj(aspect());
  const screenOf = (x: number, z: number): [number, number] => {
    const [nx, ny] = project(lastViewProj, [x + 0.5, terrain.top[x + z * W], z + 0.5]);
    return [((nx + 1) / 2) * canvas.clientWidth, ((1 - ny) / 2) * canvas.clientHeight];
  };
  const village = {
    x: Math.round(game.buildings.reduce((s, b) => s + b.def.x + b.def.w / 2, 0) / game.buildings.length),
    z: Math.round(game.buildings.reduce((s, b) => s + b.def.z + b.def.d / 2, 0) / game.buildings.length),
  };

  window.__caldera = {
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
    village,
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

  // Survey overlays depend only on the terrain, which does not change in survey: built once per toggle.
  let overlayKey = '';
  let overlayBytes: Uint8Array = NO_BYTES;
  const surveyBytes = (): Uint8Array => {
    const key = `${session.elevation}${session.flow}`;
    if (key !== overlayKey) {
      overlayKey = key;
      const cubes: Cube[] = [];
      if (session.elevation) cubes.push(...elevationCubes(terrain));
      if (session.flow) cubes.push(...flowCubes(level, terrain));
      overlayBytes = cubeBytes(cubes);
    }
    return overlayBytes;
  };

  let panFrom: { x: number; y: number } | null = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (tools.pointerDown(e)) return;
    panFrom = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointermove', (e) => {
    tools.pointerMove(e);
    if (!panFrom) return;
    camera.pan((e.clientX - panFrom.x) / window.innerWidth, (e.clientY - panFrom.y) / window.innerHeight);
    panFrom = { x: e.clientX, y: e.clientY };
  });
  const endPointer = (e: PointerEvent): void => {
    tools.pointerUp(e);
    panFrom = null;
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camera.zoomBy(Math.exp(e.deltaY * 0.001));
    },
    { passive: false },
  );
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyQ') camera.rotate(-1);
    else if (e.code === 'KeyE') camera.rotate(1);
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
    if (game.phase === 'survey') acc = 0;
    else if (game.phase !== 'over' && !session.paused) {
      // Eruption is always 1x; the speed multiplier applies to preparation only.
      acc += dt * (game.phase === 'prepare' ? session.speed : 1);
      for (let n = 0; n < MAX_STEPS_PER_FRAME && acc >= TICK_MS && world.tick < stopAt; n++) {
        game.step();
        smoke.update(world);
        acc -= TICK_MS;
      }
      acc = Math.min(acc, 2 * TICK_MS); // drop backlog beyond two ticks instead of spiralling
    }

    for (const r of mesher.update()) renderer.uploadRegion(r, mesher.meshes[r]);
    tools.sync();
    const opaque: Cube[] = [...villagerCubes(game), ...beaconCubes(level, terrain)];
    renderer.uploadChunks(concatBytes([meshChunks(world), cubeBytes(opaque)]));

    const translucent: Cube[] = [...ghostCubes(game, now / 1000)];
    const kind = tools.previewKind();
    if (kind) {
      translucent.push(...previewCubes(terrain, kind, tools.previewColumns()));
      if (tools.hover) translucent.push(...cursorCubes(terrain, tools.hover.x + tools.hover.z * W));
    }
    const overlays = game.phase === 'survey' ? surveyBytes() : NO_BYTES;
    renderer.uploadParticles(concatBytes([smoke.vertices(), overlays, cubeBytes(translucent)]));

    lastViewProj = camera.viewProj(aspect());
    renderer.draw(lastViewProj, now / 1000);
    hud.update();
    frames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Corners of every land column, for fitting the camera to the island.
function landCorners(game: Game): [number, number, number][] {
  const { terrain, world } = game;
  const out: [number, number, number][] = [];
  for (let z = 0; z < world.d; z++)
    for (let x = 0; x < world.w; x++) {
      const c = x + z * world.w;
      if (terrain.topMat[c] === Mat.WATER) continue;
      for (const dx of [0, 1]) for (const dz of [0, 1]) out.push([x + dx, terrain.top[c], z + dz]);
    }
  return out;
}

void main();
