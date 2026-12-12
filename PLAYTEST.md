# PLAYTEST

Human-like bots (src/game/bot.ts) on campaign levels 0-24: 4 bots per profile (novice, casual, careful, expert), up to 5 attempts per level, moving on after the first win. Each bot carries its memory from level to level. 853 attempts, 222 s wall. Regenerate with `npm run playtest`; raw rows are in playtest.json.

A run stops when the village is lost (that loss is final), so deaths on lost runs are counted at that moment. "by 3" and "by N" are the share of bots that had won by that attempt. Medals are those of each bot's first win (B/S/G). Budget is the mean share spent. Causes count villager deaths (dead:) and buildings lost (lost:).

## Level 0: jungle lava

Budget 340, par 222; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 2.8 | 0/4/0 | 0.0 | 64% |
| casual | 50% | 100% | 100% | 1.5 | 3/1/0 | 0.0 | 93% |
| careful | 75% | 100% | 100% | 1.3 | 1/3/0 | 0.0 | 76% |
| expert | 50% | 100% | 100% | 1.5 | 0/3/1 | 0.0 | 54% |

- Top causes: lost:lava 60
- Orders placed: berm 52, evacuate 25, trench 6, road 4, dam 3; plans tried: front 19, ring 4, evacuate 3, divert 2
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter

## Level 1: jungle lava

Budget 420, par 275; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 75% | 75% | 1.3 | 1/2/0 | 0.0 | 66% |
| casual | 75% | 100% | 100% | 1.5 | 3/1/0 | 0.3 | 85% |
| careful | 25% | 100% | 100% | 1.8 | 3/1/0 | 0.0 | 65% |
| expert | 75% | 100% | 100% | 1.3 | 2/2/0 | 0.0 | 78% |

- Top causes: lost:lava 84, dead:lava 2
- Orders placed: berm 58, evacuate 27, road 5, trench 4, dam 1; plans tried: front 12, ring 10, evacuate 3, divert 2
- Never placed: clear, charge, shelter; never in a win: trench, dam, clear, charge, shelter

## Level 2: jungle lava

Budget 450, par 294; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 100% | 100% | 2.0 | 3/1/0 | 0.0 | 56% |
| casual | 75% | 100% | 100% | 1.3 | 1/3/0 | 0.0 | 79% |
| careful | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.0 | 74% |
| expert | 50% | 100% | 100% | 1.5 | 0/4/0 | 0.0 | 52% |

- Top causes: lost:lava 62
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

- Top causes: lost:lava 19
- Orders placed: berm 43, evacuate 17, trench 2, dam 1; plans tried: front 15, ring 3, divert 1
- Never placed: road, clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 4: jungle lava

Budget 20, par 12; what works: diversion (diversion cut 1 d4).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 0% | - | 0/0/0 | 0.3 | 76% |
| casual | 0% | 0% | 25% | 4.0 | 1/0/0 | 1.0 | 91% |
| careful | 25% | 75% | 100% | 2.3 | 4/0/0 | 0.3 | 85% |
| expert | 75% | 100% | 100% | 1.3 | 4/0/0 | 0.0 | 81% |

- Top causes: lost:lava 342, dead:lava 28
- Orders placed: berm 54, evacuate 46, trench 30, dam 8, road 3; plans tried: divert 28, front 20, evacuate 4, ring 1
- Never placed: clear, charge, shelter; never in a win: berm, dam, road, clear, charge, shelter

## Level 5: jungle lava

Budget 530, par 353; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 100% | 100% | 2.0 | 1/3/0 | 0.1 | 45% |
| casual | 100% | 100% | 100% | 1.0 | 4/0/0 | 0.5 | 74% |
| careful | 75% | 100% | 100% | 1.3 | 2/1/1 | 0.0 | 68% |
| expert | 75% | 100% | 100% | 1.3 | 0/2/2 | 0.0 | 62% |

- Top causes: lost:lava 73, dead:lava 3
- Orders placed: berm 37, evacuate 20, trench 4, dam 2, road 1; plans tried: front 12, ring 5, evacuate 3, divert 2
- Never placed: clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 6: jungle lava

Budget 30, par 18; what works: diversion (diversion cut 2 d3).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 0% | - | 0/0/0 | 0.0 | 65% |
| casual | 25% | 25% | 75% | 3.3 | 3/0/0 | 0.1 | 92% |
| careful | 50% | 75% | 100% | 2.3 | 4/0/0 | 0.0 | 76% |
| expert | 75% | 100% | 100% | 1.3 | 4/0/0 | 0.0 | 50% |

- Top causes: lost:lava 325, dead:lava 2
- Orders placed: evacuate 49, berm 37, trench 25, dam 3, road 3; plans tried: divert 23, front 18, evacuate 6, ring 2
- Never placed: clear, charge, shelter; never in a win: berm, dam, road, clear, charge, shelter

## Level 7: jungle lava

Budget 530, par 353; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 100% | 100% | 2.0 | 1/3/0 | 0.0 | 69% |
| casual | 25% | 100% | 100% | 2.0 | 1/3/0 | 0.1 | 78% |
| careful | 50% | 100% | 100% | 1.5 | 1/2/1 | 0.0 | 55% |
| expert | 75% | 100% | 100% | 1.3 | 0/1/3 | 0.0 | 54% |

- Top causes: lost:lava 74, dead:lava 1
- Orders placed: berm 67, evacuate 26, trench 5, dam 1; plans tried: front 20, ring 6, divert 1
- Never placed: road, clear, charge, shelter; never in a win: dam, road, clear, charge, shelter

## Level 8: jungle lava rain

Budget 50, par 27; what works: diversion (diversion cut 2 d4).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 3.0 | 4/0/0 | 0.0 | 98% |
| casual | 25% | 75% | 75% | 2.0 | 3/0/0 | 0.1 | 77% |
| careful | 25% | 50% | 75% | 2.7 | 3/0/0 | 0.0 | 47% |
| expert | 0% | 0% | 25% | 4.0 | 1/0/0 | 0.0 | 27% |

- Top causes: lost:lava 359, dead:flood 1
- Orders placed: evacuate 55, berm 46, trench 41, dam 4, road 1; plans tried: divert 37, front 15, ring 3
- Never placed: clear, charge, shelter; never in a win: dam, clear, charge, shelter

## Level 9: jungle lava

Budget 550, par 364; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 100% | 100% | 100% | 1.0 | 2/1/1 | 0.0 | 71% |
| casual | 75% | 100% | 100% | 1.3 | 0/4/0 | 0.0 | 91% |
| careful | 75% | 100% | 100% | 1.3 | 1/2/1 | 0.0 | 76% |
| expert | 75% | 100% | 100% | 1.3 | 1/2/1 | 0.0 | 76% |

- Top causes: lost:lava 39
- Orders placed: berm 47, evacuate 19, dam 2, trench 1; plans tried: front 11, ring 8
- Never placed: road, clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 10: jungle lava night

Budget 50, par 30; what works: diversion (diversion cut 2 d4).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 50% | 4.0 | 2/0/0 | 0.1 | 71% |
| casual | 50% | 50% | 50% | 1.0 | 2/0/0 | 0.3 | 88% |
| careful | 100% | 100% | 100% | 1.0 | 4/0/0 | 0.0 | 57% |
| expert | 25% | 100% | 100% | 1.8 | 4/0/0 | 0.0 | 34% |

- Top causes: lost:lava 248, dead:lava 6
- Orders placed: evacuate 38, trench 34, berm 20, road 3, dam 3; plans tried: divert 26, front 10, evacuate 5
- Never placed: clear, charge, shelter; never in a win: berm, dam, clear, charge, shelter

## Level 11: desert lava

Budget 120, par 78; what works: diversion (diversion cut 4 d3).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 100% | 100% | 1.8 | 4/0/0 | 0.0 | 86% |
| casual | 50% | 75% | 75% | 1.7 | 3/0/0 | 0.0 | 90% |
| careful | 0% | 0% | 25% | 4.0 | 1/0/0 | 0.1 | 57% |
| expert | 0% | 0% | 0% | - | 0/0/0 | 0.1 | 32% |

- Top causes: lost:lava 421, dead:lava 2
- Orders placed: evacuate 56, trench 48, berm 24, dam 5; plans tried: divert 45, front 6, ring 4, evacuate 1
- Never placed: road, clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 12: jungle lava ashfall

Budget 610, par 404; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 100% | 100% | 1.8 | 0/3/1 | 0.0 | 54% |
| casual | 75% | 100% | 100% | 1.3 | 1/2/1 | 0.0 | 74% |
| careful | 75% | 100% | 100% | 1.3 | 2/2/0 | 0.0 | 59% |
| expert | 100% | 100% | 100% | 1.0 | 0/1/3 | 0.0 | 65% |

- Top causes: lost:lava 59
- Orders placed: berm 47, evacuate 21, dam 3, road 2, trench 1; plans tried: front 17, ring 3, divert 1
- Never placed: clear, charge, shelter; never in a win: trench, dam, clear, charge, shelter

## Level 13: jungle lava wildfire

Budget 1430, par 950; what works: firebreak (front wall m3 h2 r0 + firebreak).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 0% | 0% | - | 0/0/0 | 3.4 | 33% |
| casual | 25% | 25% | 25% | 1.0 | 1/0/0 | 3.9 | 37% |
| careful | 0% | 75% | 100% | 3.3 | 1/1/2 | 0.4 | 61% |
| expert | 50% | 50% | 75% | 2.0 | 1/1/1 | 1.5 | 49% |

- Top causes: lost:fire 353, dead:fire 134, dead:lava 19
- Orders placed: clear 212, berm 136, evacuate 54, road 7, dam 5, trench 5; plans tried: front 45, ring 11, evacuate 4
- Never placed: charge, shelter; never in a win: trench, road, charge, shelter
- Hazard events seen (attempts): bomb 60/60

## Level 14: jungle lava gas

Budget 580, par 382; what works: early evacuation (front wall m3 h2 r0 + early evacuation).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 75% | 100% | 100% | 1.3 | 3/1/0 | 0.2 | 22% |
| casual | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.3 | 69% |
| careful | 100% | 100% | 100% | 1.0 | 1/0/3 | 1.3 | 61% |
| expert | 100% | 100% | 100% | 1.0 | 0/2/2 | 0.0 | 69% |

- Top causes: lost:lava 26, dead:fumes 7
- Orders placed: berm 33, evacuate 17, road 2, dam 1; plans tried: front 7, ring 6, evacuate 4
- Never placed: trench, clear, charge, shelter; never in a win: trench, clear, charge, shelter
- Hazard events seen (attempts): gas-seep 5/17

## Level 15: jungle lava secondVent

Budget 750, par 497; what works: flank wall (front wall m4 h2 r0 + flank wall).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 50% | 100% | 3.0 | 3/1/0 | 0.8 | 57% |
| casual | 50% | 100% | 100% | 1.8 | 2/2/0 | 1.3 | 70% |
| careful | 50% | 75% | 100% | 2.0 | 2/1/1 | 0.6 | 71% |
| expert | 50% | 100% | 100% | 1.5 | 4/0/0 | 0.5 | 77% |

- Top causes: lost:lava 138, dead:lava 27
- Orders placed: berm 104, evacuate 32, trench 5, dam 3, road 1; plans tried: front 19, ring 13, evacuate 1
- Never placed: clear, charge, shelter; never in a win: road, clear, charge, shelter

## Level 16: jungle lava quake

Budget 920, par 612; what works: double wall (front wall m3 h2 r0 + double wall).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 75% | 100% | 100% | 1.3 | 2/2/0 | 0.2 | 69% |
| casual | 50% | 100% | 100% | 1.5 | 2/2/0 | 0.0 | 45% |
| careful | 100% | 100% | 100% | 1.0 | 0/3/1 | 0.8 | 76% |
| expert | 100% | 100% | 100% | 1.0 | 0/2/2 | 0.5 | 79% |

- Top causes: lost:lava 34, dead:flood 6
- Orders placed: berm 71, evacuate 16, dam 3, road 2, trench 1; plans tried: front 12, ring 7
- Never placed: clear, charge, shelter; never in a win: clear, charge, shelter
- Hazard events seen (attempts): quake 19/19

## Level 17: jungle lava flood

Budget 390, par 254; what works: a lava wall (front wall m4 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 75% | 75% | 2.3 | 3/0/0 | 1.3 | 50% |
| casual | 75% | 100% | 100% | 1.5 | 4/0/0 | 1.2 | 92% |
| careful | 0% | 100% | 100% | 2.3 | 4/0/0 | 2.1 | 75% |
| expert | 0% | 100% | 100% | 2.3 | 3/1/0 | 1.3 | 79% |

- Top causes: lost:flood 134, dead:flood 51, lost:lava 13, dead:lava 2
- Orders placed: berm 70, evacuate 30, trench 3, dam 3, road 3; plans tried: front 27, ring 7, evacuate 2
- Never placed: clear, charge, shelter; never in a win: dam, clear, charge, shelter
- Hazard events seen (attempts): dam-burst 36/36

## Level 18: jungle lava lahar

Budget 460, par 303; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 50% | 50% | 3.0 | 1/1/0 | 0.4 | 60% |
| casual | 50% | 100% | 100% | 2.0 | 3/1/0 | 0.0 | 65% |
| careful | 25% | 75% | 100% | 2.5 | 1/3/0 | 0.2 | 78% |
| expert | 25% | 100% | 100% | 1.8 | 1/3/0 | 0.4 | 83% |

- Top causes: lost:lava 233, dead:mud 7, dead:lava 4, lost:mud 2, dead:flood 1
- Orders placed: berm 87, evacuate 40, road 4, trench 2, dam 2; plans tried: front 31, ring 8, evacuate 2
- Never placed: clear, charge, shelter; never in a win: trench, dam, clear, charge, shelter
- Hazard events seen (attempts): lahar 41/41

## Level 19: jungle lava

Budget 610, par 402; what works: diversion (diversion cut 2 d4 + plug).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 3.0 | 3/1/0 | 0.7 | 52% |
| casual | 75% | 100% | 100% | 1.5 | 2/2/0 | 0.0 | 71% |
| careful | 25% | 50% | 50% | 2.0 | 1/1/0 | 0.0 | 25% |
| expert | 25% | 25% | 25% | 1.0 | 0/1/0 | 0.0 | 21% |

- Top causes: lost:lava 306, dead:lava 8
- Orders placed: berm 59, evacuate 46, trench 22, dam 8, road 3; plans tried: divert 22, front 17, ring 7, evacuate 2
- Never placed: clear, charge, shelter; never in a win: trench, clear, charge, shelter

## Level 20: glacier lava lahar

Budget 490, par 321; what works: a lava wall (front wall m3 h2 r0).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 25% | 50% | 3.5 | 2/0/0 | 0.3 | 46% |
| casual | 50% | 75% | 75% | 1.3 | 1/1/1 | 0.4 | 61% |
| careful | 50% | 100% | 100% | 1.5 | 2/0/2 | 0.0 | 56% |
| expert | 50% | 100% | 100% | 1.5 | 2/1/1 | 0.2 | 57% |

- Top causes: lost:lava 126, lost:mud 58, dead:mud 6, dead:lava 3, dead:flood 1
- Orders placed: berm 87, evacuate 38, road 7, dam 5, trench 5; plans tried: front 25, ring 7, evacuate 6
- Never placed: clear, charge, shelter; never in a win: road, clear, charge, shelter
- Hazard events seen (attempts): lahar 38/38

## Level 21: jungle lava pdc

Budget 440, par 291; what works: shelter (front wall m3 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 0% | 25% | 100% | 3.5 | 2/2/0 | 2.6 | 57% |
| casual | 50% | 75% | 75% | 1.3 | 1/2/0 | 5.7 | 68% |
| careful | 25% | 75% | 75% | 2.0 | 2/1/0 | 3.9 | 69% |
| expert | 100% | 100% | 100% | 1.0 | 1/2/1 | 0.0 | 75% |

- Top causes: dead:surge 130, lost:lava 84
- Orders placed: berm 82, evacuate 33, shelter 25, trench 6, road 5, dam 2; plans tried: front 26, ring 7, evacuate 4, divert 1
- Never placed: clear, charge; never in a win: dam, clear, charge
- Hazard events seen (attempts): pdc-start 38/38, pdc-warn 38/38

## Level 22: desert lava pdc

Budget 580, par 384; what works: shelter (front wall m3 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 100% | 2.8 | 2/2/0 | 7.5 | 78% |
| casual | 0% | 75% | 100% | 3.0 | 3/0/1 | 5.8 | 73% |
| careful | 75% | 100% | 100% | 1.3 | 3/1/0 | 1.2 | 74% |
| expert | 75% | 100% | 100% | 1.3 | 1/1/2 | 3.6 | 68% |

- Top causes: dead:surge 176, lost:lava 81
- Orders placed: berm 102, shelter 26, evacuate 26, trench 4, dam 4, road 1; plans tried: front 21, ring 12
- Never placed: clear, charge; never in a win: clear, charge
- Hazard events seen (attempts): pdc-start 33/33, pdc-warn 33/33

## Level 23: jungle lava blast

Budget 580, par 386; what works: shelter (front wall m3 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 50% | 100% | 100% | 1.8 | 3/1/0 | 8.6 | 76% |
| casual | 75% | 100% | 100% | 1.3 | 0/3/1 | 2.6 | 79% |
| careful | 25% | 100% | 100% | 1.8 | 2/2/0 | 6.7 | 58% |
| expert | 75% | 100% | 100% | 1.3 | 3/1/0 | 3.8 | 56% |

- Top causes: dead:blast 127, lost:lava 22, dead:ballistic 12
- Orders placed: berm 68, evacuate 18, shelter 13, road 3, trench 2, dam 2; plans tried: front 15, ring 8, divert 1
- Never placed: clear, charge; never in a win: dam, clear, charge
- Hazard events seen (attempts): blast-warn 24/24, bomb 24/24, lateral-blast 24/24

## Level 24: farmland lava pdc

Budget 450, par 297; what works: shelter (front wall m5 h2 r0 + shelter).

| profile | first try | by 3 | by 5 | attempts to win | medals B/S/G | deaths/attempt | budget used |
|---|---|---|---|---|---|---|---|
| novice | 25% | 75% | 75% | 2.0 | 3/0/0 | 9.4 | 61% |
| casual | 75% | 100% | 100% | 1.3 | 1/3/0 | 3.2 | 83% |
| careful | 75% | 100% | 100% | 1.3 | 0/3/1 | 1.2 | 64% |
| expert | 100% | 100% | 100% | 1.0 | 1/3/0 | 2.3 | 64% |

- Top causes: dead:surge 134, lost:lava 42
- Orders placed: berm 52, evacuate 23, shelter 19, trench 5, dam 3, road 1; plans tried: front 18, ring 3, divert 2, evacuate 2
- Never placed: clear, charge; never in a win: dam, road, clear, charge
- Hazard events seen (attempts): pdc-start 25/25, pdc-warn 25/25

## Flags

- Level 4 (jungle lava): difficulty spike, casual first-try wins 100% on level 3 -> 0%.
- Level 6 (jungle lava): difficulty spike, casual first-try wins 100% on level 5 -> 25%.
- Level 9 (jungle lava): too easy, novices win first try 100%.
- Level 11 (desert lava): too hard or unclear, 75% of careful bots still lose after 5 tries.
- Level 13 (jungle lava wildfire): difficulty spike, casual first-try wins 75% on level 12 -> 25%.
- Level 15 (jungle lava secondVent): difficulty spike, casual first-try wins 100% on level 14 -> 50%.
- Level 19 (jungle lava): no bot won with the counter "diversion".
- Level 22 (desert lava pdc): difficulty spike, casual first-try wins 50% on level 21 -> 0%.

## By profile, all levels

| profile | first try | by 5 | deaths/attempt | refused orders/attempt | rushed starts | plan mix |
|---|---|---|---|---|---|---|
| novice | 29% | 79% | 1.5 | 0.13 | 48% | front 161, evacuate 54, ring 51, divert 13 |
| casual | 56% | 87% | 1.3 | 0.12 | 52% | front 118, ring 49, divert 36 |
| careful | 50% | 93% | 0.7 | 0.05 | 31% | front 89, divert 74, ring 31 |
| expert | 61% | 89% | 0.5 | 0.01 | 15% | front 87, divert 74, ring 16 |
