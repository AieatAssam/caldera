# PLAYTEST

Human-like bots (src/game/bot.ts) on campaign levels 0-24: 4 bots per profile (novice, casual, careful, expert), up to 5 attempts per level, moving on after the first win. Each bot carries its memory from level to level. 857 attempts, 241 s wall. Regenerate with `npm run playtest`; raw rows are in playtest.json.

A run stops when the village is lost (that loss is final), so deaths on lost runs are counted at that moment. "by 3" and "by N" are the share of bots that had won by that attempt. Medals are those of each bot's first win (B/S/G). Budget is the mean share spent. Causes count villager deaths (dead:) and buildings lost (lost:).

## Level 0: jungle lava

Budget 340, par 222; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 2.8 | 0/4/0 | 0.0 | 64% |
| casual | 50% | 100% | 100% | 1.5 | 0/4/0 | 0.0 | 93% |
| careful | 75% | 100% | 100% | 1.3 | 1/3/0 | 0.0 | 76% |
| expert | 50% | 100% | 100% | 1.5 | 0/3/1 | 0.0 | 54% |

- Top causes: lost:fire 60
- Orders placed: berm 52, evacuate 25, trench 6, road 4, dam 3; plans tried: front 19, ring 4, evacuate 3, divert 2
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter

## Level 1: jungle lava

Budget 420, par 275; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 75% | 75% | 1.3 | 1/2/0 | 0.0 | 66% |
| casual | 75% | 100% | 100% | 1.5 | 3/1/0 | 0.3 | 85% |
| careful | 25% | 100% | 100% | 1.8 | 2/2/0 | 0.0 | 65% |
| expert | 75% | 100% | 100% | 1.3 | 1/3/0 | 0.0 | 78% |

- Top causes: lost:fire 84, dead:lava 2
- Orders placed: berm 58, evacuate 27, road 5, trench 4, dam 1; plans tried: front 12, ring 10, evacuate 3, divert 2
- Never placed: clear, charge, shelter; never in a win: trench, dam, clear, charge, shelter

## Level 2: jungle lava

Budget 450, par 294; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 100% | 100% | 2.0 | 1/3/0 | 0.0 | 56% |
| casual | 75% | 100% | 100% | 1.3 | 1/3/0 | 0.0 | 79% |
| careful | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.0 | 74% |
| expert | 50% | 100% | 100% | 1.5 | 0/4/0 | 0.0 | 52% |

- Top causes: lost:fire 62
- Orders placed: berm 45, evacuate 23, dam 3, trench 2, road 1; plans tried: front 17, divert 3, ring 2, evacuate 2
- Never placed: clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 3: jungle lava

Budget 460, par 303; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.0 | 92% |
| casual | 100% | 100% | 100% | 1.0 | 0/4/0 | 0.0 | 96% |
| careful | 50% | 100% | 100% | 1.5 | 0/3/1 | 0.0 | 67% |
| expert | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.0 | 74% |

- Top causes: lost:fire 19
- Orders placed: berm 43, evacuate 17, trench 2, dam 1; plans tried: front 15, ring 3, divert 1
- Never placed: road, clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 4: jungle lava

Budget 20, par 12; what works: diversion (diversion cut 1 d4).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 0% | - | 0/0/0 | 0.0 | 93% |
| casual | 0% | 0% | 0% | - | 0/0/0 | 0.7 | 92% |
| careful | 25% | 50% | 100% | 3.3 | 2/2/0 | 0.9 | 87% |
| expert | 75% | 75% | 100% | 2.0 | 3/1/0 | 0.0 | 73% |

- Top causes: lost:fire 392, dead:lava 25, dead:fire 1
- Orders placed: berm 73, evacuate 56, trench 28, dam 9, road 6; plans tried: front 36, divert 21, evacuate 3, ring 1
- Never placed: clear, charge, shelter; never in a win: berm, dam, road, clear, charge, shelter

## Level 5: jungle lava

Budget 530, par 353; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 100% | 100% | 1.8 | 0/3/1 | 0.3 | 54% |
| casual | 100% | 100% | 100% | 1.0 | 4/0/0 | 0.5 | 74% |
| careful | 75% | 100% | 100% | 1.3 | 1/2/1 | 0.0 | 68% |
| expert | 75% | 100% | 100% | 1.3 | 0/2/2 | 0.0 | 62% |

- Top causes: lost:fire 66, dead:lava 3, dead:fire 1
- Orders placed: berm 40, evacuate 19, trench 4, dam 2, road 2; plans tried: front 11, ring 6, divert 2, evacuate 2
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter

## Level 6: jungle lava

Budget 30, par 18; what works: diversion (diversion cut 2 d3).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 25% | 25% | 3.0 | 1/0/0 | 0.0 | 81% |
| casual | 0% | 25% | 25% | 2.0 | 1/0/0 | 0.0 | 100% |
| careful | 50% | 75% | 100% | 2.3 | 3/1/0 | 0.0 | 76% |
| expert | 75% | 100% | 100% | 1.3 | 4/0/0 | 0.0 | 44% |

- Top causes: lost:fire 329
- Orders placed: berm 71, evacuate 48, trench 22, road 5, dam 4; plans tried: front 27, divert 14, evacuate 5, ring 3
- Never placed: clear, charge, shelter; never in a win: dam, road, clear, charge, shelter

## Level 7: jungle lava

Budget 530, par 353; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 2.8 | 1/2/1 | 0.4 | 63% |
| casual | 25% | 100% | 100% | 2.0 | 1/3/0 | 0.1 | 78% |
| careful | 50% | 100% | 100% | 1.5 | 0/2/2 | 0.0 | 55% |
| expert | 75% | 100% | 100% | 1.3 | 0/1/3 | 0.0 | 54% |

- Top causes: lost:fire 89, dead:lava 5
- Orders placed: berm 72, evacuate 29, trench 6, dam 2, road 1; plans tried: front 21, ring 6, evacuate 2, divert 1
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter

## Level 8: jungle lava rain

Budget 40, par 24; what works: diversion (diversion cut 2 d4).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 25% | 50% | 3.0 | 2/0/0 | 0.1 | 90% |
| casual | 0% | 25% | 25% | 2.0 | 1/0/0 | 1.4 | 98% |
| careful | 25% | 75% | 100% | 2.5 | 4/0/0 | 0.8 | 64% |
| expert | 25% | 75% | 75% | 1.7 | 2/0/1 | 0.0 | 37% |

- Top causes: lost:fire 307, dead:lava 27, dead:fire 6
- Orders placed: berm 77, evacuate 50, trench 25, clear 8, dam 6, road 2; plans tried: front 27, divert 20, ring 3, evacuate 3
- Never placed: charge, shelter; never in a win: road, clear, charge, shelter

## Level 9: jungle lava

Budget 550, par 364; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 100% | 100% | 100% | 1.0 | 2/2/0 | 0.0 | 81% |
| casual | 75% | 100% | 100% | 1.3 | 1/3/0 | 0.0 | 93% |
| careful | 75% | 100% | 100% | 1.3 | 1/2/1 | 0.0 | 76% |
| expert | 75% | 100% | 100% | 1.3 | 0/3/1 | 0.0 | 76% |

- Top causes: lost:fire 51
- Orders placed: berm 51, evacuate 19, dam 2; plans tried: ring 10, front 9
- Never placed: trench, road, clear, charge, shelter; never in a win: trench, road, clear, charge, shelter

## Level 10: jungle lava night

Budget 50, par 30; what works: diversion (diversion cut 2 d4).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 0% | - | 0/0/0 | 0.1 | 75% |
| casual | 0% | 25% | 50% | 3.0 | 2/0/0 | 0.6 | 99% |
| careful | 100% | 100% | 100% | 1.0 | 3/1/0 | 0.0 | 68% |
| expert | 25% | 100% | 100% | 2.0 | 4/0/0 | 0.0 | 32% |

- Top causes: lost:fire 294, dead:fire 7, dead:lava 4
- Orders placed: berm 76, evacuate 46, trench 22, clear 8, road 5, dam 1; plans tried: front 25, divert 12, evacuate 7, ring 4
- Never placed: charge, shelter; never in a win: dam, road, clear, charge, shelter

## Level 11: desert lava

Budget 120, par 78; what works: diversion (diversion cut 4 d3).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 25% | 50% | 3.5 | 1/1/0 | 0.0 | 66% |
| casual | 25% | 50% | 75% | 2.7 | 1/2/0 | 0.0 | 96% |
| careful | 0% | 0% | 0% | - | 0/0/0 | 0.1 | 70% |
| expert | 0% | 0% | 0% | - | 0/0/0 | 0.1 | 29% |

- Top causes: lost:fire 526, dead:lava 3
- Orders placed: evacuate 69, berm 68, trench 46, road 9, dam 5; plans tried: divert 39, front 18, evacuate 7, ring 6
- Never placed: clear, charge, shelter; never in a win: dam, clear, charge, shelter

## Level 12: jungle lava ashfall

Budget 610, par 404; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 100% | 100% | 1.8 | 0/3/1 | 0.4 | 54% |
| casual | 50% | 100% | 100% | 1.8 | 0/2/2 | 0.0 | 75% |
| careful | 75% | 100% | 100% | 1.3 | 2/2/0 | 0.0 | 59% |
| expert | 100% | 100% | 100% | 1.0 | 0/1/3 | 0.0 | 65% |

- Top causes: lost:fire 71, dead:lava 3
- Orders placed: berm 57, evacuate 23, dam 3, road 3, trench 1; plans tried: front 17, ring 5, divert 1
- Never placed: clear, charge, shelter; never in a win: trench, dam, clear, charge, shelter

## Level 13: jungle lava wildfire

Budget 1430, par 950; what works: firebreak (front wall m3 h2 r0 + firebreak).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 0% | - | 0/0/0 | 5.2 | 37% |
| casual | 25% | 25% | 50% | 3.0 | 2/0/0 | 3.2 | 40% |
| careful | 0% | 75% | 100% | 3.3 | 3/1/0 | 1.9 | 63% |
| expert | 50% | 50% | 75% | 2.3 | 0/1/2 | 1.4 | 48% |

- Top causes: lost:fire 328, dead:fire 189, dead:lava 7
- Orders placed: clear 216, berm 148, evacuate 50, road 7, trench 4, dam 3; plans tried: front 48, ring 11, evacuate 2
- Never placed: charge, shelter; never in a win: trench, road, charge, shelter
- Hazard events seen (attempts): bomb 61/61

## Level 14: jungle lava gas

Budget 580, par 382; what works: early evacuation (front wall m3 h2 r0 + early evacuation).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 75% | 100% | 100% | 1.3 | 3/1/0 | 0.2 | 22% |
| casual | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.5 | 72% |
| careful | 75% | 100% | 100% | 1.3 | 0/0/4 | 2.6 | 59% |
| expert | 100% | 100% | 100% | 1.0 | 0/2/2 | 0.0 | 69% |

- Top causes: lost:fire 26, dead:fumes 16
- Orders placed: berm 34, evacuate 18, dam 2, road 2; plans tried: front 8, ring 6, evacuate 4
- Never placed: trench, clear, charge, shelter; never in a win: trench, clear, charge, shelter
- Hazard events seen (attempts): gas-seep 6/18

## Level 15: jungle lava secondVent

Budget 860, par 573; what works: flank wall (front wall m5 h2 r0 + flank wall).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 50% | 100% | 3.3 | 2/1/1 | 0.7 | 46% |
| casual | 75% | 100% | 100% | 1.5 | 0/3/1 | 1.5 | 72% |
| careful | 50% | 100% | 100% | 1.8 | 3/0/1 | 0.3 | 70% |
| expert | 50% | 100% | 100% | 1.5 | 3/1/0 | 0.5 | 70% |

- Top causes: lost:fire 122, dead:lava 22, dead:fire 1
- Orders placed: berm 94, evacuate 32, trench 4, road 2; plans tried: front 19, ring 9, evacuate 4
- Never placed: dam, clear, charge, shelter; never in a win: dam, clear, charge, shelter

## Level 16: jungle lava quake

Budget 920, par 612; what works: double wall (front wall m3 h2 r0 + double wall).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 75% | 100% | 100% | 1.3 | 2/2/0 | 0.0 | 65% |
| casual | 50% | 100% | 100% | 1.5 | 1/2/1 | 0.0 | 45% |
| careful | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.8 | 76% |
| expert | 100% | 100% | 100% | 1.0 | 0/2/2 | 0.5 | 79% |

- Top causes: lost:fire 36, dead:flood 5
- Orders placed: berm 69, evacuate 16, road 2, dam 2, trench 1; plans tried: front 12, ring 7
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter
- Hazard events seen (attempts): quake 19/19

## Level 17: jungle lava flood

Budget 390, par 254; what works: a lava wall (front wall m4 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 100% | 100% | 2.3 | 4/0/0 | 0.2 | 50% |
| casual | 50% | 100% | 100% | 1.8 | 4/0/0 | 1.6 | 89% |
| careful | 0% | 75% | 100% | 2.8 | 3/1/0 | 3.2 | 74% |
| expert | 0% | 100% | 100% | 2.3 | 3/1/0 | 1.1 | 79% |

- Top causes: lost:flood 133, dead:flood 56, lost:fire 11, dead:fire 1, dead:lava 1
- Orders placed: berm 69, evacuate 31, trench 3, road 3, dam 3; plans tried: front 27, ring 7, evacuate 2
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter
- Hazard events seen (attempts): dam-burst 36/36

## Level 18: jungle lava lahar

Budget 460, par 303; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 25% | 25% | 3.0 | 0/1/0 | 0.2 | 58% |
| casual | 50% | 100% | 100% | 2.0 | 3/1/0 | 0.0 | 65% |
| careful | 25% | 75% | 100% | 2.5 | 1/3/0 | 0.2 | 78% |
| expert | 25% | 100% | 100% | 1.8 | 1/3/0 | 0.3 | 83% |

- Top causes: lost:fire 250, dead:mud 7, dead:flood 1, lost:mud 1
- Orders placed: berm 91, evacuate 43, road 5, trench 2, dam 2; plans tried: front 32, ring 8, evacuate 3
- Never placed: clear, charge, shelter; never in a win: trench, dam, clear, charge, shelter
- Hazard events seen (attempts): lahar 43/43

## Level 19: jungle lava

Budget 610, par 402; what works: diversion (diversion cut 2 d4 + plug).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 3.0 | 1/3/0 | 0.1 | 51% |
| casual | 100% | 100% | 100% | 1.0 | 1/3/0 | 0.3 | 72% |
| careful | 50% | 50% | 50% | 1.0 | 1/1/0 | 0.0 | 29% |
| expert | 25% | 25% | 25% | 1.0 | 0/1/0 | 0.0 | 21% |

- Top causes: lost:fire 275, dead:fire 1, dead:lava 1
- Orders placed: berm 56, evacuate 40, trench 20, dam 7, road 3; plans tried: divert 20, front 14, ring 8, evacuate 2
- Never placed: clear, charge, shelter; never in a win: trench, clear, charge, shelter

## Level 20: glacier lava lahar

Budget 490, par 321; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 50% | 75% | 2.7 | 3/0/0 | 0.2 | 33% |
| casual | 50% | 100% | 100% | 1.8 | 3/1/0 | 0.4 | 69% |
| careful | 50% | 100% | 100% | 1.5 | 2/0/2 | 0.2 | 57% |
| expert | 25% | 100% | 100% | 1.8 | 1/2/1 | 0.1 | 61% |

- Top causes: lost:fire 106, lost:mud 42, dead:lava 4, dead:mud 2, dead:flood 1
- Orders placed: berm 67, evacuate 33, dam 5, road 4, trench 4; plans tried: front 23, evacuate 6, ring 4
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter
- Hazard events seen (attempts): lahar 33/33

## Level 21: jungle lava pdc

Budget 440, par 291; what works: shelter (front wall m3 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 50% | 75% | 2.7 | 2/1/0 | 1.0 | 68% |
| casual | 50% | 100% | 100% | 1.8 | 1/3/0 | 1.1 | 73% |
| careful | 25% | 75% | 75% | 2.0 | 0/3/0 | 3.1 | 79% |
| expert | 100% | 100% | 100% | 1.0 | 1/2/1 | 0.0 | 75% |

- Top causes: lost:fire 97, dead:surge 53, dead:lava 2
- Orders placed: berm 86, evacuate 34, shelter 25, trench 4, road 4, dam 3; plans tried: front 24, ring 9, evacuate 2
- Never placed: clear, charge; never in a win: trench, clear, charge
- Hazard events seen (attempts): pdc-warn 24/35, pdc-start 10/35

## Level 22: desert lava pdc

Budget 580, par 384; what works: shelter (front wall m3 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 100% | 100% | 1.5 | 1/3/0 | 0.0 | 80% |
| casual | 0% | 100% | 100% | 2.0 | 1/1/2 | 3.5 | 81% |
| careful | 75% | 100% | 100% | 1.3 | 4/0/0 | 0.8 | 74% |
| expert | 75% | 100% | 100% | 1.3 | 0/1/3 | 3.4 | 68% |

- Top causes: lost:fire 64, dead:surge 49
- Orders placed: berm 72, evacuate 21, shelter 18, dam 3, trench 2; plans tried: front 15, ring 9
- Never placed: road, clear, charge; never in a win: trench, road, clear, charge
- Hazard events seen (attempts): pdc-warn 18/24, pdc-start 8/24

## Level 23: jungle lava blast

Budget 580, par 386; what works: shelter (front wall m3 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 100% | 100% | 100% | 1.0 | 1/2/1 | 1.3 | 76% |
| casual | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.0 | 78% |
| careful | 50% | 100% | 100% | 2.0 | 0/3/1 | 1.8 | 54% |
| expert | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.0 | 62% |

- Top causes: lost:fire 32, dead:blast 19
- Orders placed: berm 51, evacuate 20, shelter 11, trench 4, road 3, dam 2; plans tried: front 11, ring 7, divert 3
- Never placed: clear, charge; never in a win: clear, charge
- Hazard events seen (attempts): blast-warn 18/21, bomb 6/21, lateral-blast 6/21

## Level 24: farmland lava pdc

Budget 450, par 297; what works: shelter (front wall m5 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 75% | 100% | 100% | 1.3 | 2/1/1 | 1.8 | 53% |
| casual | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.0 | 83% |
| careful | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.0 | 69% |
| expert | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.2 | 71% |

- Top causes: lost:fire 20, dead:surge 10
- Orders placed: berm 38, evacuate 16, shelter 15, road 2, trench 1; plans tried: front 13, ring 4, divert 2
- Never placed: dam, clear, charge; never in a win: dam, clear, charge
- Hazard events seen (attempts): pdc-warn 12/19, pdc-start 5/19

## Flags

- Level 4 (jungle lava): difficulty spike, casual first-try wins 100% on level 3 -> 0%.
- Level 6 (jungle lava): difficulty spike, casual first-try wins 100% on level 5 -> 0%.
- Level 9 (jungle lava): too easy, novices win first try 100%.
- Level 10 (jungle lava night): difficulty spike, casual first-try wins 75% on level 9 -> 0%.
- Level 11 (desert lava): too hard or unclear, 100% of careful bots still lose after 5 tries.
- Level 11 (desert lava): no bot won with the counter "diversion".
- Level 19 (jungle lava): no bot won with the counter "diversion".
- Level 20 (glacier lava lahar): difficulty spike, casual first-try wins 100% on level 19 -> 50%.
- Level 21 (jungle lava pdc): 10 of 14 wins never saw the pdc-start (the eruption was started before preparation tick 1100, so the pdc never happened).
- Level 22 (desert lava pdc): difficulty spike, casual first-try wins 50% on level 21 -> 0%.
- Level 22 (desert lava pdc): 13 of 16 wins never saw the pdc-start (the eruption was started before preparation tick 1100, so the pdc never happened).
- Level 23 (jungle lava blast): too easy, novices win first try 100%.
- Level 23 (jungle lava blast): 11 of 16 wins never saw the lateral-blast (the eruption was started before preparation tick 1100, so the blast never happened).
- Level 24 (farmland lava pdc): 12 of 16 wins never saw the pdc-start (the eruption was started before preparation tick 1100, so the pdc never happened).

## By profile, all levels

| profile | first try | by 5 | deaths/attempt | refused orders/attempt | rushed starts | plan mix |
|---|---|---|---|---|---|---|
| novice | 35% | 75% | 0.6 | 0.05 | 45% | front 169, evacuate 62, ring 45 |
| casual | 53% | 85% | 0.8 | 0.09 | 53% | front 149, ring 60 |
| careful | 51% | 93% | 0.8 | 0.06 | 36% | front 92, divert 73, ring 32 |
| expert | 60% | 91% | 0.3 | 0.01 | 18% | front 90, divert 70, ring 15 |
