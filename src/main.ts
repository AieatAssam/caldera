import { Camera } from './render/camera';
import { meshChunks, WorldMesher } from './render/mesh';
import { Smoke } from './render/particles';
import { createRenderer } from './render/renderer';
import { erupt, makeTestbed } from './game/testbed';
import { hash, step } from './sim/sim';

const TICK_MS = 1000 / 30;

interface CalderaDebug {
  readonly tick: number;
  readonly frames: number;
  readonly hash: string;
  readonly renderer: 'webgl2' | 'webgpu';
  readonly fx: boolean;
}

declare global {
  interface Window {
    __caldera: CalderaDebug;
  }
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

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const renderer = await createRenderer(canvas, prefer);
  renderer.setEffects(fx);
  const world = makeTestbed(seed);
  const mesher = new WorldMesher(world);
  const smoke = new Smoke();
  const camera = new Camera();

  let frames = 0;
  let paused = false;
  let acc = 0;
  let last = performance.now();

  window.__caldera = {
    get tick() {
      return world.tick;
    },
    get frames() {
      return frames;
    },
    get hash() {
      return hash(world);
    },
    renderer: renderer.kind,
    fx,
  };

  const resize = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.resize(Math.round(window.innerWidth * dpr), Math.round(window.innerHeight * dpr));
  };
  window.addEventListener('resize', resize);
  resize();

  let drag: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    camera.pan((e.clientX - drag.x) / window.innerWidth, (e.clientY - drag.y) / window.innerHeight);
    drag = { x: e.clientX, y: e.clientY };
  });
  const endDrag = (): void => {
    drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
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
      paused = !paused;
      e.preventDefault();
    }
  });

  const frame = (now: number): void => {
    const dt = now - last;
    last = now;
    if (!paused) {
      acc += dt;
      for (let n = 0; n < 4 && acc >= TICK_MS && world.tick < stopAt; n++) {
        erupt(world);
        step(world);
        smoke.update(world);
        acc -= TICK_MS;
      }
      acc = Math.min(acc, TICK_MS); // drop backlog beyond one tick instead of spiralling
    }
    for (const r of mesher.update()) renderer.uploadRegion(r, mesher.meshes[r]);
    renderer.uploadChunks(meshChunks(world));
    renderer.uploadParticles(smoke.vertices());
    renderer.draw(camera.viewProj(canvas.width / canvas.height), now / 1000);
    frames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

void main();
