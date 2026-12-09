// Wall time to sim ticks. Credit is wall time in milliseconds. Each tick spends TICK_MS divided by the speed of the
// phase it runs in, so a frame that starts in preparation at 4x and enters eruption part-way spends the rest at 1x
// and leaves no excess credit. Pure: the caller supplies the rate and the tick.

export interface ClockStep {
  ticks: number; // ticks run this frame
  dropped: number; // ticks of backlog discarded (a stalled tab, or more than maxTicks due in one frame)
}

export interface FrameClockOptions {
  tickMs: number; // wall time of one tick at 1x
  maxTicks: number; // most ticks one frame may run
  stallMs: number; // a frame longer than this is a stall: its backlog is dropped, not replayed
}

export class FrameClock {
  private credit = 0;
  private readonly opts: FrameClockOptions;

  constructor(opts: FrameClockOptions) {
    this.opts = opts;
  }

  // Forgets the backlog, e.g. when a run restarts.
  reset(): void {
    this.credit = 0;
  }

  // dtMs: wall time since the last frame. rate(): the current speed multiplier, 0 when no ticks run (paused, survey,
  // over). step(): runs one tick and returns false to stop the run early.
  advance(dtMs: number, rate: () => number, step: () => boolean): ClockStep {
    const { tickMs, maxTicks, stallMs } = this.opts;
    if (rate() <= 0) {
      this.credit = 0;
      return { ticks: 0, dropped: 0 };
    }
    this.credit += dtMs;
    if (dtMs > stallMs) {
      const dropped = Math.floor((this.credit * rate()) / tickMs);
      this.credit = 0;
      return { ticks: 0, dropped };
    }
    let ticks = 0;
    for (;;) {
      const r = rate();
      if (r <= 0) break;
      const need = tickMs / r;
      if (this.credit < need) break;
      if (ticks === maxTicks) {
        const dropped = Math.floor((this.credit * r) / tickMs);
        this.credit = 0;
        return { ticks, dropped };
      }
      this.credit -= need;
      ticks++;
      if (!step()) {
        this.credit = 0;
        break;
      }
    }
    return { ticks, dropped: 0 };
  }
}
