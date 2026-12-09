import { describe, it, expect } from 'vitest';
import { DragGesture } from '../src/ui/gesture';
import { FrameClock } from '../src/ui/clock';
import { mergeProfiles, ProfileStore } from '../src/ui/progress';
import { DEFAULT_SETTINGS, parseSettings, renderRatio, reducedMotion } from '../src/ui/settings';
import { WorkRate, etaText, stopReason } from '../src/ui/readiness';
import { isCalendarDate, parseRoute, routeSearch } from '../src/ui/route';
import { freshProfile, serialize, type Profile } from '../src/game/meta';
import type { Order } from '../src/game/orders';

describe('DragGesture', () => {
  it('commits the span only for the pointer that pressed', () => {
    const g = new DragGesture<number>();
    expect(g.begin(1, 10)).toBe(true);
    g.move(1, 12);
    expect(g.end(2, 99)).toBeNull();
    expect(g.current).toEqual({ a: 10, b: 12 });
    expect(g.end(1, 14)).toEqual({ a: 10, b: 14 });
    expect(g.current).toBeNull();
  });

  it('a cancelled drag submits nothing, even after moves', () => {
    const g = new DragGesture<number>();
    g.begin(7, 1);
    g.move(7, 5);
    g.abort(7);
    expect(g.end(7, 9)).toBeNull();
  });

  it('Escape (abort with no id) drops any live gesture', () => {
    const g = new DragGesture<number>();
    g.begin(3, 1);
    g.abort();
    expect(g.current).toBeNull();
  });

  it('a second pointer cannot take over a live gesture', () => {
    const g = new DragGesture<number>();
    g.begin(1, 1);
    expect(g.begin(2, 50)).toBe(false);
    expect(g.end(1, 4)).toEqual({ a: 1, b: 4 });
  });

  it('a release off the world keeps the last column the drag was over', () => {
    const g = new DragGesture<number>();
    g.begin(1, 2);
    g.move(1, 6);
    g.move(1, null);
    expect(g.end(1, null)).toEqual({ a: 2, b: 6 });
  });
});

describe('FrameClock', () => {
  const opts = { tickMs: 1000 / 30, maxTicks: 8, stallMs: 250 };

  it('runs ticks at the speed of the frame and keeps the remainder for the next frame', () => {
    const c = new FrameClock(opts);
    let ran = 0;
    const r = c.advance(110, () => 1, () => (ran++, true));
    expect(r.ticks).toBe(3);
    expect(ran).toBe(3);
    expect(r.dropped).toBe(0);
  });

  it('spends credit at the rate of the phase each tick runs in: a 4x frame that enters eruption leaves no excess', () => {
    const c = new FrameClock(opts);
    let phaseRate = 4;
    let ticks = 0;
    // Two prepare ticks at 4x, then eruption at 1x: the 1x tick needs a full tick of wall time.
    const r = c.advance(
      40,
      () => phaseRate,
      () => {
        ticks++;
        if (ticks === 2) phaseRate = 1;
        return true;
      },
    );
    // 40 ms covers the first two 4x ticks (8.33 ms each) and then 1x ticks at 33.3 ms: only 40 - 16.67 = 23.3 ms left.
    expect(r.ticks).toBe(2);
    const next = c.advance(5, () => 1, () => true);
    expect(next.ticks).toBe(0);
  });

  it('a paused or survey frame runs nothing and carries no credit', () => {
    const c = new FrameClock(opts);
    expect(c.advance(500, () => 0, () => true)).toEqual({ ticks: 0, dropped: 0 });
    // Credit from the paused frame does not come back when the game resumes.
    expect(c.advance(10, () => 1, () => true).ticks).toBe(0);
  });

  it('caps catch-up ticks per frame and counts the backlog it drops', () => {
    const c = new FrameClock({ tickMs: 1000 / 30, maxTicks: 8, stallMs: 1000 });
    const r = c.advance(400, () => 1, () => true);
    expect(r.ticks).toBe(8);
    expect(r.dropped).toBeGreaterThan(0);
    expect(c.advance(1, () => 1, () => true).ticks).toBe(0);
  });

  it('a stalled tab drops its whole backlog instead of replaying it', () => {
    const c = new FrameClock(opts);
    const r = c.advance(5000, () => 1, () => true);
    expect(r.ticks).toBe(0);
    expect(r.dropped).toBe(Math.floor(5000 / (1000 / 30)));
    expect(c.advance(10, () => 1, () => true).ticks).toBe(0);
  });

  it('stops early when the tick says so and leaves no credit behind', () => {
    const c = new FrameClock(opts);
    let n = 0;
    const r = c.advance(100, () => 1, () => ++n < 2);
    expect(r.ticks).toBe(2);
    expect(c.advance(1, () => 1, () => true).ticks).toBe(0);
  });
});

function profile(p: Partial<Profile>): Profile {
  return { ...freshProfile(), ...p };
}

describe('mergeProfiles', () => {
  it('keeps the other tab\'s banked money and this tab\'s purchase', () => {
    const base = profile({ bank: 1000, lifetime: 1000 });
    const mine = profile({ bank: 600, lifetime: 1000, unlocked: ['pump'] }); // bought a 400 unlock
    const stored = profile({ bank: 1300, lifetime: 1300 }); // the other tab banked 300
    const m = mergeProfiles(stored, base, mine);
    expect(m.bank).toBe(900);
    expect(m.lifetime).toBe(1300);
    expect(m.unlocked).toEqual(['pump']);
  });

  it('unions unlocks from both tabs and takes the higher best and daily scores', () => {
    const base = profile({});
    const mine = profile({ unlocked: ['crew-pace'], best: { 'jungle:1': 300 }, daily: { '2026-12-09': 150 } });
    const stored = profile({ unlocked: ['pump'], best: { 'jungle:1': 200, 'jungle:2': 90 }, daily: { '2026-12-09': 400 } });
    const m = mergeProfiles(stored, base, mine);
    expect(m.unlocked).toEqual(['crew-pace', 'pump']);
    expect(m.best).toEqual({ 'jungle:1': 300, 'jungle:2': 90 });
    expect(m.daily).toEqual({ '2026-12-09': 400 });
  });

  it('never drives the bank below zero', () => {
    const m = mergeProfiles(profile({ bank: 50 }), profile({ bank: 500 }), profile({ bank: 0 }));
    expect(m.bank).toBe(0);
  });
});

describe('ProfileStore', () => {
  // A minimal Storage with a switchable failure, enough for read-modify-write.
  function memory(): Storage & { fail: boolean } {
    const data = new Map<string, string>();
    const s = {
      fail: false,
      getItem: (k: string): string | null => data.get(k) ?? null,
      setItem: (k: string, v: string): void => {
        if (s.fail) throw new Error('quota');
        data.set(k, v);
      },
      removeItem: (k: string): void => void data.delete(k),
      clear: (): void => data.clear(),
      key: (): null => null,
      get length(): number {
        return data.size;
      },
    };
    return s as unknown as Storage & { fail: boolean };
  }

  it('a write made from a stale copy merges with the newer save instead of erasing it', () => {
    const storage = memory();
    const tabA = new ProfileStore(storage, null);
    const tabB = new ProfileStore(storage, null);
    tabA.update((p) => ({ ...p, bank: p.bank + 500 }));
    tabB.update((p) => ({ ...p, bank: p.bank + 200 }));
    expect(tabB.current.bank).toBe(700);
    const stored = JSON.parse(storage.getItem('caldera.profile.v1') ?? '{}') as Profile;
    expect(stored.bank).toBe(700);
  });

  it('a failed write keeps the progress in memory and flags it; a retry writes it', () => {
    const storage = memory();
    const store = new ProfileStore(storage, null);
    storage.fail = true;
    store.update((p) => ({ ...p, bank: 75 }));
    expect(store.saveFailed).toBe(true);
    expect(store.current.bank).toBe(75);
    storage.fail = false;
    store.retry();
    expect(store.saveFailed).toBe(false);
    expect(JSON.parse(store.copyText()).bank).toBe(75);
    expect(serialize(store.current)).toBe(store.copyText());
  });
});

describe('settings', () => {
  it('rejects unknown values and keeps the defaults', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"motion":"loud","resolution":"8k"}')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"motion":"reduced","resolution":"low"}')).toEqual({ motion: 'reduced', resolution: 'low' });
  });

  it('reduced motion follows the system unless overridden; low resolution draws at 1x', () => {
    expect(reducedMotion({ motion: 'system', resolution: 'auto' }, true)).toBe(true);
    expect(reducedMotion({ motion: 'full', resolution: 'auto' }, true)).toBe(false);
    expect(renderRatio({ motion: 'system', resolution: 'low' }, 2)).toBe(1);
    expect(renderRatio({ motion: 'system', resolution: 'auto' }, 3)).toBe(2);
  });
});

describe('readiness', () => {
  it('ETA comes from the recent work rate and says so when there is none', () => {
    const r = new WorkRate(300);
    r.record(0, 0);
    r.record(30, 3);
    expect(r.perTick()).toBeCloseTo(0.1);
    expect(etaText(20, r.perTick())).toBe('ETA 7 s');
    expect(etaText(5, 0)).toBe('no progress yet');
  });

  it('a stop reason names what the order book shows', () => {
    const order = (over: Partial<Order>): Order =>
      ({ kind: 'berm', status: 'open', tasks: [{ done: false, claimedBy: -1 }], ...over }) as unknown as Order;
    expect(stopReason(order({}), 4)).toBe('stopped: no crew has claimed it');
    expect(stopReason(order({}), 0)).toBe('stopped: no villagers left to work it');
    expect(stopReason(order({ tasks: [{ done: false, claimedBy: 3 }] } as Partial<Order>), 4)).toBeNull();
    expect(stopReason(order({ status: 'done' }), 4)).toBeNull();
  });
});

describe('routes', () => {
  it('parses each deep link once into a run config, and refuses invalid dates and seeds', () => {
    expect(parseRoute('?level=3&autoplan=1')).toEqual({ kind: 'campaign', level: 3, autoplan: true });
    expect(parseRoute('?level=999')).toBeNull();
    expect(parseRoute('?daily=2026-02-30')).toBeNull();
    expect(parseRoute('?daily=2026-12-09')).toEqual({ kind: 'daily', date: '2026-12-09' });
    expect(parseRoute('?seed=1e30')).toEqual({ kind: 'practice', seed: 1, options: {} });
    expect(parseRoute('?seed=42&biome=desert')).toEqual({ kind: 'practice', seed: 42, options: { biome: 'desert' } });
    expect(isCalendarDate('2024-02-29')).toBe(true);
    expect(isCalendarDate('2023-02-29')).toBe(false);
  });

  it('the URL names the run and keeps dev parameters', () => {
    expect(routeSearch('?renderer=webgl2&phase=eruption', { kind: 'campaign', level: 2, autoplan: false })).toBe(
      '?renderer=webgl2&level=2',
    );
    expect(routeSearch('?renderer=webgl2&level=2', null)).toBe('?renderer=webgl2');
    expect(routeSearch('', { kind: 'daily', date: '2026-12-09' })).toBe('?daily=2026-12-09');
  });
});
