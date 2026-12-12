# CALDERA — plan

Status: `todo` / `doing` / `done` (done = acceptance check passed and orchestrator verified).

Test command: `npm test` (vitest, headless) · `npm run typecheck` · `npm run e2e` (Playwright, from M2).

## M1 sim core + headless tests — done
| Task | Owner files | Status |
|---|---|---|
| A scaffold, world, rng, materials, movement, hash, determinism test | package.json, tsconfig.json, vite.config.ts, index.html, src/sim/{rng,materials,world,sim}.ts, tests/{movement,determinism}.test.ts | done (011ed53) |
| B pairwise reactions + one unit test per rule | src/sim/reactions.ts, tests/reactions.test.ts | done |
| C explosions, support check, falling chunks, crumble | src/sim/structural.ts, tests/structural.test.ts | done |

## M2 renderer — done
WebGPU + WebGL2 fallback, isometric voxel mesh, emissive lava, smoke, heat haze, Playwright smoke + screenshots.

## M3 orders and villagers — done
Orders (trench, berm, dam, charge, evacuate, road), pathfinding, hauling, labour queue, deaths.

## M4 machinery — done
Excavator, bulldozer, drill rig, pumps/pipes, dynamite; fuel, hire, drivable access.

## M5 procgen + solver + validation — done (128x56x128 world; 60-level validated campaign; first 50 re-proved in tests)
Seed -> island; no-intervention loses; solver saves within B; 50-seed solver test.

## M6 economy, score, unlocks — done (menu, campaign, daily, workshop, loadout, forecast, payout)
## M7 hazards, biomes, modifiers — done (counters proven by solver; flood, ashfall, rain, night are pressure only: see DECISIONS)
## M8 polish, tutorial, perf, deploy — done (houses, people, smooth terrain, night, tutorial, README, Pages deploy)
GitHub repo + Pages via Actions: done early, https://aieatassam.github.io/caldera/ (CI runs typecheck, unit, e2e, then deploys).

## R1 outside review (Codex gpt-6.2-sol, REVIEW.md) — done
| Area | Result |
|---|---|
| Bugs | charge crash, loss payout, stranded evacuees, in-tick terrain, budget rule, input cancel/repeat, save merge, startup input race: fixed with tests |
| Performance | mesher idle O(1) via sim dirty blocks; particles 900 KB -> 32 KB/frame as billboards; render scale; forecast in a worker; no page reloads |
| Fidelity | lava crust/streaks, water ripples/glints, contact shadows, flame/smoke billboards with wind, eruption sky, rain streaks |
| Sound | WebAudio mixer, ~40 synthesised event cues, CC0 ambience beds and three CC0 music tracks (CREDITS.md), settings and credits panel |
| Fun / replay | medals with next target, bonus objectives, debrief with causes and Show me, timeline, retry / retry with plan, daily streak, rescue run, 12 achievements, ready check, focus cameras |
| Pyroclastic (PX1) | PDC dense flow + surge + lateral blast parcel model (src/game/pdc.ts), PDC/SURGE materials, shelter order and alarm, ballistics; 5 campaign levels at 21-25 |
| Phone UX (UX1, IMG) | Action-driven 6-step tutorial, phone-first HUD (strip, dock, sheet), one-finger draw + undo, two-finger camera, Shelter tool, advisor barks, 40 Codex icons + 18 portraits (688 KB), e2e/mobile.spec.ts at 375x812 and 1280x800 |
| People, bots, balance (V1, BOT1, FX2, BAL1) | Villagers flee lava/fire/mud with a reaction delay and muster when idle, Keep clear zones, touch rotate, novice-to-expert learning bots with `npm run playtest` report, lava cooling bands + crust + burning/scorch effects, lava-only medals, diversion hints. Open: levels 4/6/13/15 difficulty spikes, 50/56 fire deaths |
| Design | runny hot lava with crust; 6 diversion levels; lahar demoted to pressure; par floor rejects free wins |
Open: shoreline foam, fog, steam; eruption music loop seam; level 4 (hard diversion) precedes the cheap ones.
