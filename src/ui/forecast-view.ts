// The Forecast survey overlay: computed on demand, drawn as translucent cubes from yellow (late) to red (early).
import type { Game } from '../game/game';
import { forecast } from '../game/forecast';
import type { Cube } from '../render/overlay';

const LATE: readonly [number, number, number] = [255, 214, 70];
const EARLY: readonly [number, number, number] = [226, 58, 46];
const ALPHA = 150;

export class ForecastView {
  private readonly game: Game;
  private on = false;
  private busy = false;
  private token = 0;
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
    return this.busy ? 'Forecasting...' : 'Forecast';
  }

  // Columns the forecast reaches, 0 while off or computing.
  get count(): number {
    if (!this.cells) return 0;
    let n = 0;
    for (const v of this.cells) if (v > 0) n++;
    return n;
  }

  // Turning on starts a fresh forecast, so earthworks finished since the last one are included. The compute waits two
  // frames so that "Forecasting..." is on screen while it runs.
  toggle(): void {
    this.on = !this.on;
    this.cells = null;
    this.token++;
    this.revision++;
    if (!this.on) {
      this.busy = false;
      return;
    }
    this.busy = true;
    const token = this.token;
    requestAnimationFrame(() => requestAnimationFrame(() => this.compute(token)));
  }

  private compute(token: number): void {
    if (token !== this.token || !this.on) return;
    this.cells = forecast(this.game);
    this.busy = false;
    this.revision++;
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
