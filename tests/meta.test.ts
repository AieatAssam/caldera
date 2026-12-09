import { describe, it, expect } from 'vitest';
import { LEVELS } from '../src/game/levels';
import type { RunSummary } from '../src/game/records';
import {
  UNLOCKS,
  DAILY_BONUS,
  STORAGE_KEY,
  freshProfile,
  levelKey,
  award,
  awardDaily,
  awardRun,
  awardDailyRun,
  unlockAchievements,
  recordSeries,
  campaignKeys,
  isLevelKey,
  canBuy,
  buy,
  loadoutOf,
  dailySeed,
  dailyIndex,
  dailyBiome,
  serialize,
  parse,
  load,
  save,
  type Profile,
} from '../src/game/meta';

function withBank(bank: number, unlocked: string[] = []): Profile {
  return { ...freshProfile(), bank, lifetime: bank, unlocked: [...unlocked].sort() };
}

function deepFreeze<T>(o: T): T {
  if (typeof o === 'object' && o !== null) {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

describe('unlock table', () => {
  it('has unique ids, valid requires, positive integer costs and non-empty blurbs', () => {
    const ids = UNLOCKS.map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const u of UNLOCKS) {
      expect(Number.isInteger(u.cost) && u.cost > 0).toBe(true);
      expect(u.blurb.trim().length).toBeGreaterThan(0);
      if (u.requires !== undefined) expect(ids).toContain(u.requires);
    }
  });

  it('does not list the free jungle biome', () => {
    expect(UNLOCKS.map((u) => u.id)).not.toContain('jungle');
  });
});

describe('award', () => {
  const key = levelKey('jungle', 7);

  it('pays the full score on first play', () => {
    const { profile, earned } = award(freshProfile(), key, 420);
    expect(earned).toBe(420);
    expect(profile.bank).toBe(420);
    expect(profile.lifetime).toBe(420);
    expect(profile.best[key]).toBe(420);
  });

  it('pays only the improvement on replay, and nothing for a lower score', () => {
    const first = award(freshProfile(), key, 420).profile;
    const better = award(first, key, 500);
    expect(better.earned).toBe(80);
    expect(better.profile.bank).toBe(500);
    const worse = award(better.profile, key, 100);
    expect(worse.earned).toBe(0);
    expect(worse.profile.best[key]).toBe(500);
    expect(worse.profile.bank).toBe(500);
  });

  it('never pays negative or non-finite scores and never lowers best', () => {
    const base = award(freshProfile(), key, 300).profile;
    for (const s of [-50, NaN, Infinity, -Infinity, 0]) {
      const r = award(base, key, s);
      expect(r.earned).toBe(0);
      expect(r.profile.best[key]).toBe(300);
      expect(r.profile.bank).toBe(300);
    }
  });

  it('keeps separate bests per level key', () => {
    const a = award(freshProfile(), levelKey('jungle', 1), 100).profile;
    const b = award(a, levelKey('jungle', 2), 100);
    expect(b.earned).toBe(100);
    expect(b.profile.bank).toBe(200);
  });
});

describe('awardDaily', () => {
  it('pays the bonus once per date, on the first positive completion', () => {
    const first = awardDaily(freshProfile(), '2026-12-08', 200);
    expect(first.earned).toBe(200 + DAILY_BONUS);
    expect(first.profile.daily['2026-12-08']).toBe(200);
    const replay = awardDaily(first.profile, '2026-12-08', 200);
    expect(replay.earned).toBe(0);
    const improved = awardDaily(first.profile, '2026-12-08', 260);
    expect(improved.earned).toBe(60);
    expect(improved.profile.bank).toBe(200 + DAILY_BONUS + 60);
  });

  it('gives the bonus again on a different date', () => {
    const d1 = awardDaily(freshProfile(), '2026-12-08', 100).profile;
    expect(awardDaily(d1, '2026-12-09', 100).earned).toBe(100 + DAILY_BONUS);
  });

  it('gives no bonus for a zero or negative first score', () => {
    expect(awardDaily(freshProfile(), '2026-12-08', 0).earned).toBe(0);
    const neg = awardDaily(freshProfile(), '2026-12-08', -10);
    expect(neg.earned).toBe(0);
    expect(awardDaily(neg.profile, '2026-12-08', 40).earned).toBe(40 + DAILY_BONUS);
  });
});

describe('buy', () => {
  it('succeeds, deducts the cost and records the id sorted', () => {
    const p = withBank(500);
    expect(canBuy(p, 'excavator')).toEqual({ ok: true });
    const q = buy(p, 'excavator');
    expect(q).not.toBeNull();
    expect(q?.bank).toBe(100);
    expect(q?.unlocked).toEqual(['excavator']);
    expect(p.bank).toBe(500);
    expect(p.unlocked).toEqual([]);
  });

  it('reports unknown ids', () => {
    expect(canBuy(withBank(9999), 'jungle')).toEqual({ ok: false, reason: 'unknown' });
    expect(buy(withBank(9999), 'hack')).toBeNull();
  });

  it('reports already-owned ids', () => {
    expect(canBuy(withBank(9999, ['pump']), 'pump')).toEqual({ ok: false, reason: 'owned' });
  });

  it('reports a missing prerequisite, then allows the purchase once it is owned', () => {
    const noDrill = withBank(5000);
    expect(canBuy(noDrill, 'deep-charge')).toEqual({ ok: false, reason: 'requires' });
    const withDrill = buy(noDrill, 'drill');
    expect(withDrill).not.toBeNull();
    expect(canBuy(withDrill as Profile, 'deep-charge').ok).toBe(true);
  });

  it('walks the crew-muscle-2 dependency chain', () => {
    expect(canBuy(withBank(5000), 'crew-muscle-2')).toEqual({ ok: false, reason: 'requires' });
    const p = buy(withBank(5000), 'crew-muscle') as Profile;
    expect(canBuy(p, 'crew-muscle-2').ok).toBe(true);
  });

  it('reports insufficient funds and leaves the bank non-negative', () => {
    expect(canBuy(withBank(299), 'crew-pace')).toEqual({ ok: false, reason: 'funds' });
    expect(buy(withBank(299), 'crew-pace')).toBeNull();
    const exact = buy(withBank(300), 'crew-pace');
    expect(exact?.bank).toBe(0);
  });
});

describe('loadoutOf', () => {
  it('fresh profile has the baseline loadout', () => {
    expect(loadoutOf(freshProfile())).toEqual({
      machines: [],
      walkMul: 1,
      digMul: 1,
      exposureMul: 1,
      forecast: false,
      surfaceChargeRadius: 1,
      drilledCharges: false,
      biomes: ['jungle'],
    });
  });

  it('partial profile applies only what is owned', () => {
    const l = loadoutOf(withBank(0, ['crew-muscle', 'drill', 'farmland', 'charge-2']));
    expect(l.machines).toEqual(['drill']);
    expect(l.digMul).toBe(0.75);
    expect(l.walkMul).toBe(1);
    expect(l.exposureMul).toBe(1);
    expect(l.surfaceChargeRadius).toBe(2);
    expect(l.drilledCharges).toBe(false);
    expect(l.biomes).toEqual(['jungle', 'farmland']);
  });

  it('full profile applies every unlock', () => {
    const l = loadoutOf(withBank(0, UNLOCKS.map((u) => u.id)));
    expect(l.machines).toEqual(['excavator', 'bulldozer', 'drill', 'pump']);
    expect(l.walkMul).toBe(0.75);
    expect(l.digMul).toBe(0.5);
    expect(l.exposureMul).toBe(1.5);
    expect(l.forecast).toBe(true);
    expect(l.surfaceChargeRadius).toBe(2);
    expect(l.drilledCharges).toBe(true);
    expect(l.biomes).toEqual(['jungle']); // biome unlocks were removed: the free biome is all there is
  });
});

describe('purity', () => {
  it('does not mutate deep-frozen inputs', () => {
    const p = deepFreeze(withBank(2000, ['drill', 'crew-muscle']));
    const a = deepFreeze(award(p, levelKey('jungle', 3), 100).profile);
    expect(() => award(p, levelKey('jungle', 3), 250)).not.toThrow();
    expect(() => awardDaily(p, '2026-12-08', 90)).not.toThrow();
    expect(() => buy(p, 'crew-muscle-2')).not.toThrow();
    expect(() => loadoutOf(p)).not.toThrow();
    expect(() => serialize(p)).not.toThrow();
    expect(buy(p, 'crew-muscle-2')?.bank).toBe(1300);
    expect(p.bank).toBe(2000);
    expect(a.bank).toBe(2100);
  });
});

describe('daily seeds', () => {
  it('pins known values for fixed dates', () => {
    expect(dailySeed('2026-12-08')).toBe(3290358932);
    expect(dailySeed('2027-01-01')).toBe(1431789288);
  });

  it('differs for adjacent dates', () => {
    expect(dailySeed('2026-12-08')).not.toBe(dailySeed('2026-12-09'));
  });

  it('dailyIndex stays in range and spreads across buckets over 400 dates', () => {
    const hit = new Set<number>();
    const start = Date.UTC(2026, 0, 1);
    for (let i = 0; i < 400; i++) {
      const iso = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
      const idx = dailyIndex(iso, 60);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(60);
      hit.add(idx);
    }
    expect(hit.size).toBeGreaterThanOrEqual(45);
  });

  it('dailyIndex rejects a non-positive level count', () => {
    expect(() => dailyIndex('2026-12-08', 0)).toThrow(RangeError);
    expect(() => dailyIndex('2026-12-08', -3)).toThrow(RangeError);
  });

  it('dailyBiome ignores ownership', () => {
    const none = dailyBiome('2026-12-08', []);
    const all = dailyBiome('2026-12-08', UNLOCKS.map((u) => u.id));
    expect(all).toBe(none);
    expect(['jungle', 'farmland', 'desert', 'glacier']).toContain(none);
  });
});

describe('serialization', () => {
  it('round-trips a populated profile', () => {
    let p = freshProfile();
    p = award(p, levelKey('jungle', 5), 333).profile;
    p = awardDaily(p, '2026-12-08', 120).profile;
    const bought = buy(p, 'drill');
    if (!bought) throw new Error('drill purchase failed');
    p = bought;
    expect(parse(serialize(p))).toEqual(p);
  });

  it.each([
    ['null', null],
    ['empty string', ''],
    ['not json', 'not json'],
    ['empty object', '{}'],
    ['unknown version', JSON.stringify({ version: 3, bank: 10, lifetime: 10, unlocked: [], best: {}, daily: {} })],
    ['array', '[]'],
  ])('returns a fresh profile for %s', (_name, text) => {
    expect(parse(text)).toEqual(freshProfile());
  });

  it('drops tampered fields and returns a valid profile', () => {
    const base = { version: 1, bank: 0, lifetime: 0, unlocked: [], best: {}, daily: {} };
    const cases: Record<string, unknown>[] = [
      { ...base, bank: -5 },
      { ...base, bank: 'lots' },
      { ...base, unlocked: ['drill', 'drill', 'hack'] },
      { ...base, best: { a: 'x' } },
      { ...base, daily: { '2026-12-08': 'x', nope: 4 } },
    ];
    for (const c of cases) {
      const p = parse(JSON.stringify(c));
      expect(p.version).toBe(2);
      expect(p.bank).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(p.bank)).toBe(true);
      expect(p.unlocked.every((id) => UNLOCKS.some((u) => u.id === id))).toBe(true);
      expect(new Set(p.unlocked).size).toBe(p.unlocked.length);
    }
    expect(parse(JSON.stringify(cases[2])).unlocked).toEqual(['drill']);
    expect(parse(JSON.stringify(cases[3])).best).toEqual({});
    expect(parse(JSON.stringify(cases[4])).daily).toEqual({});
    expect(parse(JSON.stringify(cases[0])).bank).toBe(0);
  });

  it('ignores unknown extra keys', () => {
    const p = parse(JSON.stringify({ ...freshProfile(), bank: 12, cheat: true }));
    expect(p.bank).toBe(12);
    expect('cheat' in p).toBe(false);
  });
});

function memoryStorage(initial: string | null = null): Storage {
  let value = initial;
  return {
    getItem: (k: string) => (k === STORAGE_KEY ? value : null),
    setItem: (k: string, v: string) => {
      if (k === STORAGE_KEY) value = v;
    },
  } as unknown as Storage;
}

describe('load and save', () => {
  it('saves then loads the same profile', () => {
    const storage = memoryStorage();
    const p = award(freshProfile(), levelKey('jungle', 9), 210).profile;
    expect(save(storage, p)).toBe(true);
    expect(load(storage)).toEqual(p);
  });

  it('loads a fresh profile when nothing is stored or stored data is corrupt', () => {
    expect(load(memoryStorage())).toEqual(freshProfile());
    expect(load(memoryStorage('{broken'))).toEqual(freshProfile());
  });

  it('returns a fresh profile when storage throws on read', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(load(throwing)).toEqual(freshProfile());
  });

  it('returns false when storage throws on write', () => {
    const throwing = {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(save(throwing, freshProfile())).toBe(false);
  });
});

const SAVED = { saved: true, score: 500, medal: 2 as const, spent: 300 };
const LOST = { saved: false, score: 1900, medal: 0 as const, spent: 0 };

describe('awardRun (REVIEW 1.2: a lost village pays nothing)', () => {
  it('a lost run banks nothing, does not clear the level, and still counts as an attempt', () => {
    const r = awardRun(freshProfile(), levelKey('jungle', 5), LOST);
    expect(r.earned).toBe(0);
    expect(r.profile.bank).toBe(0);
    expect(r.profile.best).toEqual({});
    expect(r.profile.levels[levelKey('jungle', 5)]).toMatchObject({ cleared: false, attempts: 1 });
  });

  it('a saved run banks its score once, clears the level, and then pays only improvements', () => {
    const key = levelKey('jungle', 5);
    const first = awardRun(freshProfile(), key, SAVED);
    expect(first.earned).toBe(500);
    expect(first.profile.levels[key]).toMatchObject({ cleared: true, bestScore: 500, bestMedal: 2, bestSpend: 300 });
    const again = awardRun(first.profile, key, { ...SAVED, score: 400 });
    expect(again.earned).toBe(0);
    expect(again.profile.bank).toBe(500);
    expect(again.profile.levels[key].attempts).toBe(2);
  });

  it('a lost run after a saved one leaves the banked best alone', () => {
    const key = levelKey('jungle', 5);
    const won = awardRun(freshProfile(), key, SAVED).profile;
    const lost = awardRun(won, key, LOST);
    expect(lost.profile.bank).toBe(500);
    expect(lost.profile.levels[key]).toMatchObject({ cleared: true, bestScore: 500, attempts: 2 });
  });
});

describe('awardDailyRun', () => {
  it('a lost daily pays no bonus and writes no daily score', () => {
    const r = awardDailyRun(freshProfile(), '2026-12-08', 3, LOST);
    expect(r.earned).toBe(0);
    expect(r.profile.daily).toEqual({});
    expect(r.profile.dailies['2026-12-08']).toEqual({ date: '2026-12-08', challengeId: 3, bestScore: 0, attempts: 1 });
  });

  it('a saved daily pays the bonus once on its first completion', () => {
    const first = awardDailyRun(freshProfile(), '2026-12-08', 3, SAVED);
    expect(first.earned).toBe(500 + DAILY_BONUS);
    const second = awardDailyRun(first.profile, '2026-12-08', 3, { ...SAVED, score: 600 });
    expect(second.earned).toBe(100);
    expect(second.profile.dailies['2026-12-08']).toMatchObject({ bestScore: 600, attempts: 2 });
  });
});

describe('achievements and series in the profile', () => {
  it('unlockAchievements keeps the earned ids and reports only new ones', () => {
    const run = {
      saved: true, villagers: 4, dead: 0, evacuated: 0, spent: 0, par: null, gasDeaths: 0, earlyEvacuation: false,
      diverted: false, firebreakStopped: false, digs: 0, machineDigs: 0, machinesHired: 0, quakeSurvived: false,
      doubleWall: false, career: { goldLevels: 0, streak: 0, biomesCleared: 0, tutorialDone: false },
    } satisfies RunSummary;
    const first = unlockAchievements(freshProfile(), run);
    expect(first.earned.map((a) => a.id)).toContain('clean-save');
    expect(first.profile.achievements).toContain('clean-save');
    const second = unlockAchievements(first.profile, run);
    expect(second.earned).toEqual([]);
    expect(second.profile).toBe(first.profile);
  });

  it('recordSeries keeps the longest chain', () => {
    const p = recordSeries(recordSeries(freshProfile(), 2), 1);
    expect(p.seriesBest).toBe(2);
    expect(recordSeries(p, 3).seriesBest).toBe(3);
  });

  it('round-trips the version 2 fields and drops unknown achievement ids', () => {
    const key = levelKey('jungle', 5);
    let p = awardRun(freshProfile(), key, SAVED).profile;
    p = awardDailyRun(p, '2026-12-08', 3, SAVED).profile;
    p = { ...p, achievements: ['clean-save'], seriesBest: 2 };
    expect(parse(serialize(p))).toEqual(p);
    const tampered = JSON.parse(serialize(p));
    tampered.achievements = ['clean-save', 'made-up'];
    expect(parse(JSON.stringify(tampered)).achievements).toEqual(['clean-save']);
  });

  it('drops records with a bad key, a bad medal or a bad date', () => {
    const p = parse(
      JSON.stringify({
        ...freshProfile(),
        levels: {
          'jungle:5': { cleared: true, bestScore: 10, bestMedal: 9, bestSpend: null, attempts: 1 },
          'moon:5': { cleared: true, bestScore: 10, bestMedal: 1, bestSpend: null, attempts: 1 },
        },
        dailies: { '2026-02-30': { challengeId: 1, bestScore: 1, attempts: 1 } },
      }),
    );
    expect(Object.keys(p.levels)).toEqual(['jungle:5']);
    expect(p.levels['jungle:5'].bestMedal).toBe(0);
    expect(p.dailies).toEqual({});
  });
});

describe('version 1 saves (migration)', () => {
  const keys = campaignKeys();

  it('reads the campaign keys from the validated list', () => {
    expect(keys).toHaveLength(LEVELS.length);
    expect(keys[0]).toBe(levelKey(LEVELS[0].biome, LEVELS[0].seed));
  });

  it('grandfathers bank, unlocks and the score bests, and clears only the levels below the highest best', () => {
    const v1 = {
      version: 1,
      bank: 1234,
      lifetime: 2000,
      unlocked: ['drill'],
      best: { [keys[0]]: 900, [keys[1]]: 700, [keys[3]]: 100 },
      daily: { '2026-12-08': 150 },
    };
    const p = parse(JSON.stringify(v1));
    expect(p.version).toBe(2);
    expect(p.bank).toBe(1234);
    expect(p.lifetime).toBe(2000);
    expect(p.unlocked).toEqual(['drill']);
    expect(p.best).toEqual(v1.best);
    expect(p.levels[keys[0]].cleared).toBe(true);
    expect(p.levels[keys[1]].cleared).toBe(true);
    expect(p.levels[keys[3]].cleared).toBe(false); // the highest index with a best stays uncleared
    expect(p.levels[keys[3]].bestScore).toBe(100);
    expect(p.dailies['2026-12-08']).toMatchObject({ bestScore: 150, attempts: 1 });
  });

  it('refunds biome purchases from version 1 into the bank', () => {
    const p = parse(JSON.stringify({ version: 1, bank: 10, lifetime: 10, unlocked: ['farmland', 'desert', 'glacier', 'pump'], best: {}, daily: {} }));
    expect(p.unlocked).toEqual(['pump']);
    expect(p.bank).toBe(10 + 400 + 800 + 1200);
  });

  it('refunds an unlock whose prerequisite is not owned', () => {
    const p = parse(JSON.stringify({ version: 1, bank: 0, lifetime: 0, unlocked: ['deep-charge'], best: {}, daily: {} }));
    expect(p.unlocked).toEqual([]);
    expect(p.bank).toBe(450);
  });

  it('keeps the migrated profile stable on the next read', () => {
    const v1 = { version: 1, bank: 5, lifetime: 5, unlocked: [], best: { [keys[0]]: 1 }, daily: {} };
    const once = parse(JSON.stringify(v1));
    expect(parse(serialize(once))).toEqual(once);
  });
});

describe('isLevelKey', () => {
  it('accepts biome:safe-seed keys and nothing else', () => {
    expect(isLevelKey('jungle:5')).toBe(true);
    expect(isLevelKey('glacier:0')).toBe(true);
    expect(isLevelKey('moon:5')).toBe(false);
    expect(isLevelKey('jungle:-5')).toBe(false);
    expect(isLevelKey('jungle:1e30')).toBe(false);
    expect(isLevelKey('jungle:05')).toBe(false);
    expect(isLevelKey('jungle')).toBe(false);
  });
});
