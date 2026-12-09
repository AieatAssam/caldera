import { describe, it, expect } from 'vitest';
import { Mat } from '../src/sim/materials';
import { World } from '../src/sim/world';
import { meshChunks, WorldMesher } from '../src/render/mesh';
import { beaconCubes, concatBytes, cubeBytes, ghostCubes, machineBytes, pipeCubes, roadCubes } from '../src/render/overlay';
import { villagerBytes } from '../src/render/people';
import { Fall, Smoke } from '../src/render/particles';
import { generateLevel } from '../src/game/procgen';
import { Game } from '../src/game/game';

// Node measurements of the render path on the real generated campaign world (level 1, 128x56x128). Each figure prints
// its actual value. Bounds are generous (about 3x the targets in REVIEW 2.2-2.5) so they catch regressions, not noise.
// GitHub's shared runner meshes about 5x slower than a dev machine (full mesh 128 ms vs 25 ms), so time bounds widen there.
declare const process: { env: Record<string, string | undefined> };
const SLOW = process.env.CI ? 4 : 1;
const IDLE_MS = 0.45 * SLOW; // target 0.15
const ERUPTION_MS = 6 * SLOW; // target 2 (median per update)
const OVERLAY_MS = 1.5 * SLOW; // target 0.5
const PARTICLE_BYTES = 150_000; // target 150 KB per frame at caps

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function timeMs(fn: () => void): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

// Rough prepare scene: the village, three open orders, two machines and a road.
function prepareScene(): Game {
  const g = new Game(generateLevel(1));
  g.startPrepare();
  const b = g.buildings[0].def;
  const x = b.x + b.w + 3;
  const z = b.z;
  g.orders.add({ kind: 'berm', x0: x, z0: z, x1: x, z1: z + 6, height: 2 });
  g.orders.add({ kind: 'trench', x0: x + 3, z0: z, x1: x + 3, z1: z + 6, depth: 1 });
  g.orders.add({ kind: 'road', x0: x - 4, z0: z + 8, x1: x + 6, z1: z + 8 });
  g.fleet.hire('excavator');
  g.fleet.hire('bulldozer');
  return g;
}

describe('render performance (Node, real level 1)', () => {
  it('full mesh, idle update, eruption update, overlay build and particle payload', () => {
    // Full mesh: the first update meshes every region.
    const g = new Game(generateLevel(1));
    const w = g.world;
    const mesher = new WorldMesher(w, g.buildings);
    const fullMs = timeMs(() => mesher.update());
    console.log(`[renderperf] full mesh: ${fullMs.toFixed(1)} ms, ${mesher.meshes.length} regions`);

    // Idle: nothing changed since the last update.
    const idle: number[] = [];
    for (let k = 0; k < 200; k++) idle.push(timeMs(() => mesher.update()));
    const idleMs = median(idle);
    console.log(`[renderperf] idle update (no change): median ${idleMs.toFixed(3)} ms`);
    expect.soft(idleMs).toBeLessThan(IDLE_MS);

    // Eruption: one sim tick, then an update every second tick, as main.ts does at 4x.
    g.startPrepare();
    g.startEruption();
    mesher.update();
    const ms: number[] = [];
    const dirty: number[] = [];
    const bytes: number[] = [];
    for (let t = 1; t <= 600; t++) {
      g.step();
      if (t % 2 !== 0) continue;
      let changed: number[] = [];
      ms.push(timeMs(() => (changed = mesher.update())));
      dirty.push(changed.length);
      bytes.push(changed.reduce((n, r) => n + mesher.meshes[r].opaque.length + mesher.meshes[r].translucent.length, 0));
    }
    const eruptMs = median(ms);
    console.log(
      `[renderperf] eruption update (every 2 ticks, 300 updates): median ${eruptMs.toFixed(2)} ms, p95 ${[...ms].sort((a, b) => a - b)[Math.floor(ms.length * 0.95)].toFixed(2)} ms, ` +
        `median ${median(dirty)} dirty regions, median ${(median(bytes) / 1024).toFixed(0)} KB rebuilt`,
    );
    expect.soft(eruptMs).toBeLessThan(ERUPTION_MS);

    // Overlay build per frame for a prepare scene: everything main.ts uploads besides the terrain regions.
    const scene = prepareScene();
    const frame = (t: number): number =>
      timeMs(() => {
        const cubes = [...beaconCubes(scene.level, scene.terrain), ...pipeCubes(scene)];
        const ghosts = [...ghostCubes(scene, t), ...roadCubes(scene)];
        concatBytes([meshChunks(scene.world), cubeBytes(cubes), machineBytes(scene), villagerBytes(scene, t)]);
        cubeBytes(ghosts);
      });
    const overlay: number[] = [];
    for (let k = 0; k < 60; k++) overlay.push(frame(k / 30));
    const overlayMs = median(overlay);
    console.log(
      `[renderperf] overlay build per frame (${scene.villagers.length} villagers, ${scene.orders.orders.length} orders, ${scene.fleet.machines.length} machines): median ${overlayMs.toFixed(3)} ms`,
    );
    expect.soft(overlayMs).toBeLessThan(OVERLAY_MS);

    // Particle payload at caps: smoke at its maximum, rain and ash as main.ts configures them.
    const lava = new World(64, 32, 64, 3);
    for (let z = 0; z < 64; z++) for (let x = 0; x < 64; x++) lava.set(x, 1, z, Mat.LAVA);
    const smoke = new Smoke();
    for (let t = 0; t < 400 && smoke.count < smoke.maxPuffs; t++) smoke.update(lava);
    const rain = new Fall({ count: 320, x0: 0, z0: 0, x1: 63, z1: 63, top: 24, speed: 26, drift: 0.6, half: [0.02, 0.4, 0.02], rgba: [170, 190, 210, 190], seed: 1 });
    const ash = new Fall({ count: 260, x0: 0, z0: 0, x1: 63, z1: 63, top: 18, speed: 1.6, drift: 0.8, half: [0.05, 0.05, 0.05], rgba: [120, 120, 120, 200], seed: 2 });
    const payload = smoke.vertices().length + rain.instances().length + ash.instances().length;
    console.log(`[renderperf] particle payload at caps (${smoke.count} smoke, 320 rain, 260 ash): ${(payload / 1000).toFixed(1)} KB per frame`);
    expect.soft(payload).toBeLessThanOrEqual(PARTICLE_BYTES);
  }, 120_000);
});
