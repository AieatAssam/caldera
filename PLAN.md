# CALDERA — plan

Status: `todo` / `doing` / `done` (done = acceptance check passed and orchestrator verified).

Test command: `npm test` (vitest, headless) · `npm run typecheck` · `npm run e2e` (Playwright, from M2).

## M1 sim core + headless tests — done
| Task | Owner files | Status |
|---|---|---|
| A scaffold, world, rng, materials, movement, hash, determinism test | package.json, tsconfig.json, vite.config.ts, index.html, src/sim/{rng,materials,world,sim}.ts, tests/{movement,determinism}.test.ts | done (011ed53) |
| B pairwise reactions + one unit test per rule | src/sim/reactions.ts, tests/reactions.test.ts | done |
| C explosions, support check, falling chunks, crumble | src/sim/structural.ts, tests/structural.test.ts | done |

## M2 renderer — doing (R1 mesher done; R2 WebGL2 done; R4 effects done; R3 WebGPU done; awaiting orchestrator full-suite check)
WebGPU + WebGL2 fallback, isometric voxel mesh, emissive lava, smoke, heat haze, Playwright smoke + screenshots.

## M3 orders and villagers — doing (G1 game core done; G2 orders/labour done; G3 UI + play loop doing)
Orders (trench, berm, dam, charge, evacuate, road), pathfinding, hauling, labour queue, deaths.

## M4 machinery — doing (headless fleet done; machine UI todo)
Excavator, bulldozer, drill rig, pumps/pipes, dynamite; fuel, hire, drivable access.

## M5 procgen + solver + validation — doing (P1 generator done; sim perf done by Opus: ~20 -> ~0.5 ms/step; solver + validation todo)
Seed -> island; no-intervention loses; solver saves within B; 50-seed solver test.

## M6 economy, score, unlocks — doing (E1 economy core + score doing; meta/unlocks/daily UI todo)
## M7 hazards, biomes, modifiers — doing (S2 materials LEAF/MUD/ICE/FUMES done; hazards, biomes, modifiers todo)
## M8 polish, tutorial, perf, deploy — todo
GitHub repo + Pages via Actions: done early, https://aieatassam.github.io/caldera/ (CI runs typecheck, unit, e2e, then deploys).
