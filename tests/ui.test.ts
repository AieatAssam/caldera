import { describe, it, expect } from 'vitest';
import { DragGesture } from '../src/ui/gesture';
import { FrameClock } from '../src/ui/clock';
import { mergeProfiles, ProfileStore } from '../src/ui/progress';
import { DEFAULT_SETTINGS, VOLUMES_KEY, loadVolumes, parseSettings, renderRatio, reducedMotion, saveVolumes } from '../src/ui/settings';
import { defaultVolumes } from '../src/audio/math';
import { WorkRate, etaText, stopReason } from '../src/ui/readiness';
import { isCalendarDate, parseRoute, routeSearch } from '../src/ui/route';
import { freshProfile, serialize, type Profile } from '../src/game/meta';
import type { DailyRecord, LevelRecord } from '../src/game/records';
import type { GameEvent, GameEventKind } from '../src/game/events';
import { compassOf, findingsOf, timeText, timelineOf } from '../src/ui/debrief';
import { nextUnbeaten } from '../src/ui/menu';
import { counterLine, diversionHint } from '../src/ui/hud';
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
    expect(parseSettings('{"motion":"loud","renderScale":0.3,"mute":"yes"}')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"motion":"reduced","renderScale":0.5,"mute":true}')).toEqual({ motion: 'reduced', renderScale: 0.5, mute: true });
  });

  it('reduced motion follows the system unless overridden; the device ratio is capped at 2', () => {
    expect(reducedMotion({ motion: 'system', renderScale: 1, mute: false }, true)).toBe(true);
    expect(reducedMotion({ motion: 'full', renderScale: 1, mute: false }, true)).toBe(false);
    expect(renderRatio(3)).toBe(2);
    expect(renderRatio(0)).toBe(1);
  });

  it('volumes round-trip through their own key and fall back per field', () => {
    const store = new Map<string, string>();
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(saveVolumes(fake, { master: 0.5, music: 2, ambience: 0.25, effects: 0 })).toBe(true);
    expect(loadVolumes(fake)).toEqual({ master: 0.5, music: 1, ambience: 0.25, effects: 0 });
    store.set(VOLUMES_KEY, '{"master":"loud"}');
    expect(loadVolumes(fake)).toEqual(defaultVolumes);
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

describe('mergeProfiles records', () => {
  const rec = (over: Partial<LevelRecord>): LevelRecord => ({ cleared: false, bestScore: 0, bestMedal: 0, bestSpend: null, attempts: 0, ...over });

  it('keeps the better of each level record and unions achievements', () => {
    const base = freshProfile();
    const stored: Profile = {
      ...base,
      levels: { 'jungle:1': rec({ cleared: true, bestScore: 300, bestMedal: 1, bestSpend: 200, attempts: 2 }) },
      achievements: ['clean-save'],
      seriesBest: 1,
    };
    const mine: Profile = {
      ...base,
      levels: { 'jungle:1': rec({ bestScore: 250, bestMedal: 3, bestSpend: 150, attempts: 5 }), 'jungle:2': rec({ cleared: true, bestScore: 90 }) },
      achievements: ['tutorial'],
      seriesBest: 2,
    };
    const out = mergeProfiles(stored, base, mine);
    expect(out.levels['jungle:1']).toEqual({ cleared: true, bestScore: 300, bestMedal: 3, bestSpend: 150, attempts: 5 });
    expect(out.levels['jungle:2']).toEqual(rec({ cleared: true, bestScore: 90 }));
    expect([...out.achievements].sort()).toEqual(['clean-save', 'tutorial']);
    expect(out.seriesBest).toBe(2);
  });

  it('keeps the higher daily score and attempt count per date', () => {
    const base = freshProfile();
    const day = (bestScore: number, attempts: number): DailyRecord => ({ date: '2026-12-08', challengeId: 4, bestScore, attempts });
    const out = mergeProfiles(
      { ...base, dailies: { '2026-12-08': day(500, 1) } },
      base,
      { ...base, dailies: { '2026-12-08': day(420, 3) } },
    );
    expect(out.dailies['2026-12-08']).toEqual(day(500, 3));
  });
});

describe('debrief reading', () => {
  const village = { x: 10, z: 10 };
  const ev = (tick: number, kind: GameEventKind, x: number, z: number, cause?: string): GameEvent =>
    cause === undefined ? { tick, kind, x, z } : { tick, kind, x, z, cause };
  const START = 300;

  it('names the compass side of a place from the village (north is -z)', () => {
    expect(compassOf(10, 2, village)).toBe('north');
    expect(compassOf(10, 18, village)).toBe('south');
    expect(compassOf(2, 10, village)).toBe('west');
    expect(compassOf(14, 4, village)).toBe('north-east');
  });

  it('times from the eruption start as m:ss, never below zero', () => {
    expect(timeText(START + 134 * 30, START)).toBe('2:14');
    expect(timeText(START - 100, START)).toBe('0:00');
  });

  it('lists the first breach, the first house lost and the deaths by cause, in time order', () => {
    const events: GameEvent[] = [
      ev(START, 'phase', 0, 0, 'eruption'),
      ev(START + 134 * 30, 'wall-breached', 10, 2),
      ev(START + 200 * 30, 'building-lost', 12, 12, 'lava'),
      ev(START + 50 * 30, 'villager-dead', 11, 11, 'fumes'),
      ev(START + 60 * 30, 'villager-dead', 11, 11, 'fumes'),
      ev(START + 70 * 30, 'villager-dead', 12, 11, 'fumes'),
    ];
    const found = findingsOf(events, village);
    expect(found.map((f) => f.text)).toEqual([
      '3 villagers died to fumes (first at 0:50): evacuate earlier',
      'Wall breached on the north side at 2:14',
      'A house was lost to lava on the south-east side at 3:20: wall the lava off, or cut it a channel away from the houses',
    ]);
    expect(found[1]).toMatchObject({ x: 10, z: 2 });
  });

  it('gives firebreak advice only for wildfire, lava advice for a hut the lava set alight', () => {
    const lost = (cause: string): string =>
      findingsOf([ev(START, 'phase', 0, 0, 'eruption'), ev(START + 30, 'building-lost', 12, 12, cause)], village)[0].text;
    expect(lost('lava')).toMatch(/lost to lava .*: wall the lava off, or cut it a channel/);
    expect(lost('lava')).not.toMatch(/firebreak/);
    expect(lost('fire')).toMatch(/lost to wildfire .*: cut a firebreak sooner/);
  });

  it('reports nothing for a run without losses', () => {
    expect(findingsOf([ev(START, 'phase', 0, 0, 'eruption')], village)).toEqual([]);
  });

  it('places timeline marks as fractions of the eruption', () => {
    const events: GameEvent[] = [
      ev(START, 'phase', 0, 0, 'eruption'),
      ev(START + 100, 'wall-breached', 10, 2),
      ev(START + 200, 'building-lost', 12, 12, 'lava'),
      ev(START + 400, 'over', 0, 0),
    ];
    expect(timelineOf(events)).toEqual([
      { at: 0.25, kind: 'breach' },
      { at: 0.5, kind: 'loss' },
    ]);
  });
});

describe('menu and objectives', () => {
  it('finds the first unlocked level that is not beaten', () => {
    const beaten = new Set([0, 1]);
    expect(nextUnbeaten((i) => beaten.has(i))).toBe(2);
    expect(nextUnbeaten(() => false)).toBe(0);
    expect(nextUnbeaten(() => true)).toBeNull();
  });
});

describe('what works here, on a diversion level', () => {
  it('names the cut, the plug when the plan has one, and a wall when one also saves the level within its budget', () => {
    const cut = { counter: 'diversion', planSummary: 'diversion cut 1 d4', wall: '' };
    expect(counterLine(cut)).toBe('What works here: cutting through the old levee beside the gully so the lava runs down the side channel to the sea.');
    expect(diversionHint(cut)).toMatch(/Downhill route.*Trench \(depth 3-4\) through the levee.*The budget will not pay for a wall\.$/);
    const plug = { counter: 'diversion', planSummary: 'diversion cut 2 d4 + plug', wall: 'front wall m5 h2 r0' };
    expect(counterLine(plug)).toMatch(/closing the gully just below the cut with a berm.*, or a wall about 5 columns out on the volcano side/);
    expect(diversionHint(plug)).toMatch(/close the gully just below the cut with a Berm\. A wall works too, about 5 columns out/);
    expect(counterLine({ counter: 'firebreak', planSummary: 'front wall m3 h2 r0 + firebreak' })).toBe(
      'What works here: a wall 2 high about 3 columns out on the volcano side, plus a firebreak ring 1-2 columns out from the houses.',
    );
  });
});
