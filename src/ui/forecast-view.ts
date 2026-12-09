// The Forecast survey overlay: computed in a worker from a snapshot of the world, drawn as translucent cubes from
// yellow (late) to red (early). Turning it off terminates the worker, which cancels a compute in progress.
import type { Game } from '../game/game';
import { snapshotOf } from '../game/forecast';
import type { ForecastMessage } from '../game/forecast.worker';
import type { Cube } from '../render/overlay';

const LATE: readonly [number, number, number] = [255, 214, 70];
const EARLY: readonly [number, number, number] = [226, 58, 46];
const ALPHA = 150;

export class ForecastView {
  private readonly game: Game;
  private on = false;
  private worker: Worker | null = null;
  private progress = 0; // eruption tick the worker has reached
  private failed = false;
  private cells: Uint16Array | null = null;
  // Bumped whenever the overlay changes (toggled or computed), so the survey overlay cache knows when to rebuild.
  revision = 0;

  constructor(game: Game) {
    this.game = game;
  }

  get pressed(): boolean {
    return this.on;
  }

  get label(): string {
    if (this.worker) {
      const pct = Math.floor((100 * this.progress) / Math.max(1, this.game.level.eruptionTicks));
      return `Forecasting ${pct}%`;
    }
    if (this.failed) return 'Forecast unavailable';
    return 'Forecast: if nothing more gets built';
  }

  // Columns the forecast reaches, 0 while off or computing.
  get count(): number {
    if (!this.cells) return 0;
    let n = 0;
    for (const v of this.cells) if (v > 0) n++;
    return n;
  }

  // Turning on starts a fresh forecast from the world as it stands, so earthworks finished since the last one count.
  toggle(): void {
    this.on = !this.on;
    this.stop();
    this.cells = null;
    this.failed = false;
    this.revision++;
    if (this.on) this.start();
  }

  // Dropped when the run ends.
  dispose(): void {
    this.on = false;
    this.stop();
  }

  private start(): void {
    const worker = new Worker(new URL('../game/forecast.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    this.progress = 0;
    worker.onmessage = (e: MessageEvent<ForecastMessage>) => {
      const msg = e.data;
      if (msg.kind === 'progress') {
        this.progress = msg.tick;
        return;
      }
      this.cells = msg.cells;
      this.stop();
      this.revision++;
    };
    worker.onerror = () => {
      this.failed = true;
      this.stop();
      this.revision++;
    };
    worker.postMessage(snapshotOf(this.game.level));
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  cubes(): Cube[] {
    const cells = this.cells;
    if (!cells) return [];
    const { terrain, world, level } = this.game;
    const W = world.w;
    const out: Cube[] = [];
    for (let c = 0; c < cells.length; c++) {
      const tick = cells[c];
      if (tick === 0) continue;
      const late = level.eruptionTicks > 1 ? (tick - 1) / (level.eruptionTicks - 1) : 1;
      const mix = (i: number): number => Math.round(EARLY[i] + (LATE[i] - EARLY[i]) * Math.min(1, late));
      out.push({
        x: c % W,
        y: terrain.top[c],
        z: Math.floor(c / W),
        rgba: [mix(0), mix(1), mix(2), ALPHA],
        emissive: 0,
      });
    }
    return out;
  }
}
