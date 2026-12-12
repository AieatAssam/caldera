import { describe, it, expect } from 'vitest';
import {
  ACHIEVEMENTS,
  type Achievement,
  advance,
  describeObjective,
  objectiveLabel,
  lavaOnly,
  addDays,
  dailyStreak,
  isIsoDate,
  isSafeSeed,
  medalFor,
  nextTarget,
  newAchievements,
  newSeries,
  objectiveFor,
  objectiveMet,
  OBJECTIVE_BONUS,
  recordRun,
  emptyLevelRecord,
  runSummary,
  type DailyRecord,
  type MedalInput,
  type RunSummary,
} from '../src/game/records';
import type { GameEvent } from '../src/game/events';
import type { RunOutcome } from '../src/game/game';
import type { Level } from '../src/game/level';
import { scoreOf } from '../src/game/economy';
import { Game } from '../src/game/game';
import { generateLevel } from '../src/game/procgen';

const OK: MedalInput = { saved: true, villagers: 20, alive: 20, buildingValueStanding: 100, buildingValueTotal: 100, spent: 300 };
const PAR = 400;

describe('medals', () => {
  it('bronze is a saved village; no medal for a lost one', () => {
    expect(medalFor({ ...OK, saved: false }, PAR)).toBe(0);
    expect(medalFor({ ...OK, alive: 12, buildingValueStanding: 60, spent: 900 }, PAR)).toBe(1);
  });

  it('silver needs 90 % of villagers alive and 80 % of building value', () => {
    const over = { ...OK, spent: PAR + 1 }; // above par, so silver is the best medal
    expect(medalFor({ ...over, alive: 18 }, PAR)).toBe(2); // 18 of 20 is exactly 90 %
    expect(medalFor({ ...over, alive: 17 }, PAR)).toBe(1);
    expect(medalFor({ ...over, buildingValueStanding: 80 }, PAR)).toBe(2);
    expect(medalFor({ ...over, buildingValueStanding: 79 }, PAR)).toBe(1);
  });

  it('gold is silver at or under par', () => {
    expect(medalFor(OK, PAR)).toBe(3);
    expect(medalFor({ ...OK, spent: PAR }, PAR)).toBe(3);
    expect(medalFor({ ...OK, spent: PAR + 1 }, PAR)).toBe(2);
    expect(medalFor(OK, null)).toBe(2);
  });

  it('names the single criterion that stands between the run and the next medal', () => {
    expect(nextTarget({ ...OK, saved: false }, PAR)).toBe('Bronze: save the village');
    expect(nextTarget({ ...OK, alive: 17 }, PAR)).toBe('Silver: keep 1 more villager alive');
    expect(nextTarget({ ...OK, alive: 16 }, PAR)).toBe('Silver: keep 2 more villagers alive');
    expect(nextTarget({ ...OK, buildingValueStanding: 70 }, PAR)).toBe('Silver: save 10 more building value');
    expect(nextTarget({ ...OK, spent: 462 }, PAR)).toBe('Gold: spend 62 less');
    expect(nextTarget(OK, PAR)).toBe('Gold reached');
  });

  it('on a lava-only level turn on the houses: silver needs 90 % of building value, gold every house and par', () => {
    expect(lavaOnly({ hazards: ['lava'] })).toBe(true);
    expect(lavaOnly({})).toBe(true);
    expect(lavaOnly({ hazards: ['lava', 'wildfire'] })).toBe(false);
    const over = { ...OK, spent: PAR + 1 };
    expect(medalFor({ ...over, buildingValueStanding: 85 }, PAR, true)).toBe(1); // silver anywhere else
    expect(medalFor({ ...over, buildingValueStanding: 85 }, PAR)).toBe(2);
    expect(medalFor({ ...over, buildingValueStanding: 90 }, PAR, true)).toBe(2);
    expect(medalFor({ ...OK, buildingValueStanding: 95 }, PAR, true)).toBe(2); // under par, but a house is gone
    expect(medalFor(OK, PAR, true)).toBe(3);
    expect(medalFor({ ...OK, alive: 17 }, PAR, true)).toBe(1); // deaths still cost silver
    expect(nextTarget({ ...OK, buildingValueStanding: 85 }, PAR, true)).toBe('Silver: save 5 more building value');
    expect(nextTarget({ ...OK, buildingValueStanding: 95 }, PAR, true)).toBe('Gold: keep every house standing');
    expect(nextTarget({ ...OK, buildingValueStanding: 95, spent: PAR + 10 }, PAR, true)).toBe('Gold: keep every house standing');
  });
});

describe('level records', () => {
  it('a lost run is an attempt only', () => {
    const r = recordRun(emptyLevelRecord(), { saved: false, score: 1900, medal: 0, spent: 0 });
    expect(r).toEqual({ cleared: false, bestScore: 0, bestMedal: 0, bestSpend: null, attempts: 1 });
  });

  it('a saved run clears the level and keeps the best score, medal and silver-or-better spend', () => {
    let r = recordRun(emptyLevelRecord(), { saved: true, score: 500, medal: 1, spent: 300 });
    expect(r).toMatchObject({ cleared: true, bestScore: 500, bestMedal: 1, bestSpend: null, attempts: 1 });
    r = recordRun(r, { saved: true, score: 400, medal: 2, spent: 350 });
    expect(r).toMatchObject({ bestScore: 500, bestMedal: 2, bestSpend: 350, attempts: 2 });
    r = recordRun(r, { saved: true, score: 700, medal: 3, spent: 290 });
    expect(r).toMatchObject({ bestScore: 700, bestMedal: 3, bestSpend: 290, attempts: 3 });
    r = recordRun(r, { saved: false, score: 9999, medal: 0, spent: 1 });
    expect(r).toMatchObject({ bestScore: 700, bestMedal: 3, bestSpend: 290, attempts: 4 });
  });
});

describe('calendar and seed checks', () => {
  it('accepts real calendar dates only', () => {
    expect(isIsoDate('2026-12-09')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-1-01')).toBe(false);
    expect(isIsoDate('nope')).toBe(false);
  });

  it('accepts non-negative safe integer seeds only', () => {
    expect(isSafeSeed(0)).toBe(true);
    expect(isSafeSeed(12345)).toBe(true);
    expect(isSafeSeed(1e30)).toBe(false);
    expect(isSafeSeed(-1)).toBe(false);
    expect(isSafeSeed(1.5)).toBe(false);
    expect(isSafeSeed(NaN)).toBe(false);
    expect(isSafeSeed('7')).toBe(false);
  });
});

function daily(...dates: string[]): Record<string, DailyRecord> {
  return Object.fromEntries(dates.map((d) => [d, { date: d, challengeId: 0, bestScore: 1, attempts: 1 }]));
}

describe('daily streak', () => {
  it('counts consecutive days ending today', () => {
    expect(dailyStreak(daily('2026-12-07', '2026-12-08', '2026-12-09'), '2026-12-09')).toBe(3);
  });

  it('is still alive when today is not played yet, and ends after a yesterday-less gap', () => {
    expect(dailyStreak(daily('2026-12-07', '2026-12-08'), '2026-12-09')).toBe(2);
    expect(dailyStreak(daily('2026-12-06'), '2026-12-09')).toBe(0);
  });

  it('bridges one missed day with the grace day, but not two in a row', () => {
    expect(dailyStreak(daily('2026-12-06', '2026-12-08', '2026-12-09'), '2026-12-09')).toBe(3);
    expect(dailyStreak(daily('2026-12-05', '2026-12-08', '2026-12-09'), '2026-12-09')).toBe(2);
    expect(dailyStreak(daily('2026-12-06', '2026-12-07', '2026-12-09'), '2026-12-09')).toBe(3);
  });

  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dailyStreak(daily('2026-12-30', '2026-12-31', '2027-01-01'), '2027-01-01')).toBe(3);
  });
});

// A run with nothing special happening, to vary one field at a time.
function run(over: Partial<RunSummary> = {}): RunSummary {
  return {
    saved: true,
    villagers: 20,
    dead: 0,
    evacuated: 0,
    spent: 300,
    par: PAR,
    gasDeaths: 0,
    earlyEvacuation: false,
    diverted: false,
    firebreakStopped: false,
    digs: 10,
    machineDigs: 0,
    machinesHired: 0,
    quakeSurvived: false,
    doubleWall: false,
    career: { goldLevels: 0, streak: 0, biomesCleared: 0, tutorialDone: false },
    ...over,
  };
}

const ACH: Record<string, Achievement> = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));

describe('achievements', () => {
  it('has twelve, with unique ids and a title and hint each', () => {
    expect(ACHIEVEMENTS).toHaveLength(12);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(12);
    for (const a of ACHIEVEMENTS) {
      expect(a.title.length).toBeGreaterThan(0);
      expect(a.hint.length).toBeGreaterThan(0);
    }
  });

  it('each teaches a play with its own test (positive and negative examples)', () => {
    expect(ACH['clean-save'].test(run())).toBe(true);
    expect(ACH['clean-save'].test(run({ dead: 1 }))).toBe(false);
    expect(ACH['stood-ground'].test(run())).toBe(true);
    expect(ACH['stood-ground'].test(run({ evacuated: 2 }))).toBe(false);
    expect(ACH.diverted.test(run({ diverted: true }))).toBe(true);
    expect(ACH.diverted.test(run())).toBe(false);
    expect(ACH.firebreak.test(run({ firebreakStopped: true }))).toBe(true);
    expect(ACH['gold-five'].test(run({ career: { goldLevels: 5, streak: 0, biomesCleared: 0, tutorialDone: false } }))).toBe(true);
    expect(ACH['gold-five'].test(run({ career: { goldLevels: 4, streak: 0, biomesCleared: 0, tutorialDone: false } }))).toBe(false);
    expect(ACH['under-par'].test(run({ spent: 300 }))).toBe(true); // 300 is 75 % of 400
    expect(ACH['under-par'].test(run({ spent: 301 }))).toBe(false);
    expect(ACH['machine-crew'].test(run({ machineDigs: 6, digs: 10 }))).toBe(true);
    expect(ACH['machine-crew'].test(run({ machineDigs: 5, digs: 10 }))).toBe(false);
    expect(ACH['early-exit'].test(run({ earlyEvacuation: true }))).toBe(true);
    expect(ACH['early-exit'].test(run({ earlyEvacuation: true, gasDeaths: 1 }))).toBe(false);
    expect(ACH['quake-proof'].test(run({ quakeSurvived: true, doubleWall: true }))).toBe(true);
    expect(ACH['quake-proof'].test(run({ quakeSurvived: true }))).toBe(false);
    expect(ACH['streak-3'].test(run({ career: { goldLevels: 0, streak: 3, biomesCleared: 0, tutorialDone: false } }))).toBe(true);
    expect(ACH['every-biome'].test(run({ career: { goldLevels: 0, streak: 0, biomesCleared: 3, tutorialDone: false } }))).toBe(false);
    expect(ACH['every-biome'].test(run({ career: { goldLevels: 0, streak: 0, biomesCleared: 4, tutorialDone: false } }))).toBe(true);
    expect(ACH.tutorial.test(run({ career: { goldLevels: 0, streak: 0, biomesCleared: 0, tutorialDone: true } }))).toBe(true);
  });

  it('reports only new achievements, in list order', () => {
    const r = run({ diverted: true, firebreakStopped: true });
    expect(newAchievements([], r).map((a) => a.id)).toEqual(ACHIEVEMENTS.filter((a) => a.test(r)).map((a) => a.id));
    expect(newAchievements(['clean-save', 'diverted'], r).map((a) => a.id)).not.toContain('diverted');
  });
});

const OUT: RunOutcome = {
  saved: true,
  villagers: 4,
  alive: 4,
  dead: 0,
  evacuated: 0,
  buildingValueStanding: 20,
  buildingValueTotal: 20,
  spent: 100,
  budget: 500,
  trenchLava: false,
};

function ev(kind: GameEvent['kind'], extra: Partial<GameEvent> = {}): GameEvent {
  return { tick: 0, kind, x: 0, z: 0, ...extra };
}

describe('runSummary', () => {
  const level: Pick<Level, 'hazards' | 'modifiers'> = { hazards: ['lava'], modifiers: ['quake'] };

  it('reads the events into the achievement facts', () => {
    const events: GameEvent[] = [
      ev('evacuate', { cause: 'prepare', n: 4 }),
      ev('order-done', { cause: 'clear', id: 1 }),
      ev('ignite', { n: 3 }),
      ev('dig', { cause: 'machine' }),
      ev('dig', { cause: 'villager' }),
      ev('machine-hire', { cause: 'excavator' }),
      ev('quake'),
      ev('order-done', { cause: 'berm', id: 2 }),
      ev('order-done', { cause: 'dam', id: 3 }),
      ev('villager-dead', { cause: 'fumes' }),
    ];
    const s = runSummary(events, { ...OUT, dead: 1, alive: 3, trenchLava: true }, level, { par: 400 });
    expect(s).toMatchObject({
      saved: true,
      dead: 1,
      par: 400,
      gasDeaths: 1,
      earlyEvacuation: true,
      diverted: true,
      firebreakStopped: true,
      digs: 2,
      machineDigs: 1,
      machinesHired: 1,
      quakeSurvived: true,
      doubleWall: true,
    });
    expect(s.career).toEqual({ goldLevels: 0, streak: 0, biomesCleared: 0, tutorialDone: false });
  });

  it('a lost village gets no diversion, firebreak or quake credit', () => {
    const s = runSummary(
      [ev('order-done', { cause: 'clear' }), ev('ignite'), ev('quake')],
      { ...OUT, saved: false, trenchLava: true },
      level,
    );
    expect(s.diverted).toBe(false);
    expect(s.firebreakStopped).toBe(false);
    expect(s.quakeSurvived).toBe(false);
  });

  it('a house burned after the firebreak means the firebreak did not hold', () => {
    const s = runSummary(
      [ev('order-done', { cause: 'clear' }), ev('ignite'), ev('building-lost', { cause: 'fire' })],
      OUT,
      level,
    );
    expect(s.firebreakStopped).toBe(false);
  });
});

describe('rescue series', () => {
  it('draws three distinct deterministic indices for a date or a seed', () => {
    const a = newSeries('2026-12-09', 60);
    expect(newSeries('2026-12-09', 60)).toEqual(a);
    expect(new Set(a.challengeIds).size).toBe(3);
    for (const id of a.challengeIds) expect(id).toBeLessThan(60);
    expect(newSeries(7, 3).challengeIds.sort()).toEqual([0, 1, 2]);
    expect(() => newSeries(7, 2)).toThrow(RangeError);
  });

  it('ends at the first island not saved, and keeps the saved count', () => {
    let s = newSeries(7, 60);
    s = advance(s, true);
    s = advance(s, true);
    expect(s).toMatchObject({ index: 2, savedCount: 2 });
    s = advance(s, false);
    expect(s).toMatchObject({ index: 3, savedCount: 2 });
    expect(advance(s, true)).toEqual(s);
  });

  it('completes after three saves', () => {
    let s = newSeries(7, 60);
    for (let i = 0; i < 3; i++) s = advance(s, true);
    expect(s).toMatchObject({ index: 3, savedCount: 3 });
  });
});

describe('bonus objectives', () => {
  it('chooses one objective per level, the same every time', () => {
    const level = generateLevel(5);
    expect(objectiveFor(3, level)).toEqual(objectiveFor(3, level));
    const kinds = new Set(Array.from({ length: 40 }, (_, i) => objectiveFor(i, level).kind));
    expect(kinds.size).toBeGreaterThan(1);
  });

  it('a saved run that keeps the building, loses no one and runs no machines meets the matching objective', () => {
    const level = generateLevel(5);
    const g = new Game(level);
    const summary = { dead: 0, spent: 0, machinesHired: 0 };
    expect(objectiveMet({ kind: 'no-deaths' }, summary, OUT, g)).toBe(true);
    expect(objectiveMet({ kind: 'no-deaths' }, { ...summary, dead: 1 }, OUT, g)).toBe(false);
    expect(objectiveMet({ kind: 'no-machines' }, { ...summary, machinesHired: 1 }, OUT, g)).toBe(false);
    expect(objectiveMet({ kind: 'under-budget', fraction: 0.75 }, { ...summary, spent: 375 }, OUT, g)).toBe(true);
    expect(objectiveMet({ kind: 'under-budget', fraction: 0.75 }, { ...summary, spent: 376 }, OUT, g)).toBe(false);
    expect(objectiveMet({ kind: 'under-budget', fraction: 0.75 }, summary, { ...OUT, budget: 0 }, g)).toBe(false);
    expect(objectiveMet({ kind: 'no-deaths' }, summary, { ...OUT, saved: false }, g)).toBe(false);
    expect(objectiveMet({ kind: 'save-building', building: 0 }, summary, OUT, g)).toBe(true);
    g.buildings[0].destroyed = true;
    expect(objectiveMet({ kind: 'save-building', building: 0 }, summary, OUT, g)).toBe(false);
  });

  it('scoreOf adds the bonus to a met objective and changes nothing without one', () => {
    const g = new Game(generateLevel(5));
    const plain = scoreOf(g);
    expect(scoreOf(g, undefined)).toEqual(plain);
    expect(plain.bonus).toBe(0);
    const met = scoreOf(g, { kind: 'no-machines' });
    expect(met.objective).toBe(true);
    expect(met.bonus).toBe(Math.round(plain.base * OBJECTIVE_BONUS));
    expect(met.total).toBe(plain.base + met.bonus);
  });
});

describe('objective wording', () => {
  it('describes each bonus objective in words for the briefing and the debrief', () => {
    expect(describeObjective({ kind: 'save-building', building: 3 })).toBe('keep house 4 standing');
    expect(describeObjective({ kind: 'no-machines' })).toBe('hire no machines');
    expect(describeObjective({ kind: 'no-deaths' })).toBe('no one dead');
    expect(describeObjective({ kind: 'under-budget', fraction: 0.75 })).toBe('spend ≤ 75 % of budget');
  });
});

describe('objective labels', () => {
  it('name the same kind of objective the level is played with, for every index', () => {
    const words = new Map([
      ['save-building', 'keep a house standing'],
      ['no-machines', 'hire no machines'],
      ['no-deaths', 'no one dead'],
      ['under-budget', 'spend ≤ 75 % of budget'],
    ]);
    for (let i = 0; i < 60; i++) {
      const seed = 1000 + i * 7;
      // Only the kind is compared: the house index depends on the building count, which the label never uses.
      const none: Level['buildings'] = [];
      for (const hazards of [['lava'], ['lava', 'gas']] as Level['hazards'][]) {
        const obj = objectiveFor(i, { seed, buildings: none, hazards });
        expect(objectiveLabel(i, seed, hazards)).toBe(words.get(obj.kind));
      }
    }
  });

  it('a lava-only level never asks for no deaths; the same seed with another hazard can', () => {
    const none: Level['buildings'] = [];
    const kinds = (hazards: Level['hazards']): string[] =>
      Array.from({ length: 60 }, (_, i) => objectiveFor(i, { seed: 1000 + i * 7, buildings: none, hazards }).kind);
    expect(kinds(['lava'])).not.toContain('no-deaths');
    expect(kinds(['lava', 'gas'])).toContain('no-deaths');
    kinds(['lava', 'gas']).forEach((k, i) => expect(kinds(['lava'])[i]).toBe(k === 'no-deaths' ? 'under-budget' : k));
  });
});
