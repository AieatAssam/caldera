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
