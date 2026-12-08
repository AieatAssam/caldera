import { describe, it, expect } from 'vitest';
import {
  UNLOCKS,
  DAILY_BONUS,
  STORAGE_KEY,
  freshProfile,
  levelKey,
  award,
  awardDaily,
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
    expect(l.biomes).toEqual(['jungle', 'farmland', 'desert', 'glacier']);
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
    expect(hit.size).toBeGreaterThanOrEqual(30);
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
    p = buy(p, 'drill') ?? p;
    expect(parse(serialize(p))).toEqual(p);
  });

  it.each([
    ['null', null],
    ['empty string', ''],
    ['not json', 'not json'],
    ['empty object', '{}'],
    ['wrong version', JSON.stringify({ version: 2, bank: 10, lifetime: 10, unlocked: [], best: {}, daily: {} })],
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
      expect(p.version).toBe(1);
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

function memoryStorage(initial: string | null = null): Storage & { raw: () => string | null } {
  let value = initial;
  return {
    getItem: (k: string) => (k === STORAGE_KEY ? value : null),
    setItem: (k: string, v: string) => {
      if (k === STORAGE_KEY) value = v;
    },
    raw: () => value,
  } as unknown as Storage & { raw: () => string | null };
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
