# CALDERA

A voxel disaster-engineering game. A volcano wakes above a village on an island. You have one preparation phase to
dig, wall and route the island's ground, and the eruption plays out on the terrain you left. You win by keeping the
village standing and its people alive.

Live build: https://aieatassam.github.io/caldera/

## Staged evacuation

Press Evacuate once to choose how many people leave. Send half to give idle villagers with long walks a head start while the remaining crew finishes defences. Repeat to send another wave, or press Evacuate twice to send everyone. People who leave cannot return to work.

## How to play

A level runs through four phases:

1. **Survey.** The island is shown with the vent (red marker), the village and the safe point. Place orders or open the
   Elevation and Flow overlays. The briefing chips at the top name the biome, hazards and modifiers, and the hint strip
   says what each one calls for.
2. **Preparation.** Villagers carry out your orders. Speed is 1x, 2x or 4x, or pause. Trigger the eruption early if you
   are ready.
3. **Eruption.** Lava, bombs, ash and hazards play out in real time at 1x. Only emergency orders (Charge, Evacuate) can
   be placed; orders placed earlier keep being worked.
4. **Over.** The end screen shows whether the village was saved, the score and the par comparison. A lost campaign
   level also says what works there.

### Orders

Each order tool is one drag (or one press for Charge and Evacuate):

- **Trench** digs a channel; **Berm** raises a wall (HEIGHT 1-6); **Dam** holds water back; **Road** makes ground
  drivable for machines; **Firebreak** clears vegetation so fire cannot cross; **Pump** draws water from a pipe run.
- **Charge** places explosives (RADIUS, and DEPTH for a drilled charge).
- **Evacuate** walks everyone to the safe point. It is allowed in any phase before the eruption ends.

Every order has a priority (1-5). Villagers take the highest-priority open work first. Wages are charged from the level
budget as each dig or placement starts, so an unlimited budget (practice) costs nothing.

### Machines

Machines are unlocked in the Workshop with banked score, then hired per level from the Plant panel during survey or
preparation. Each burns fuel on active ticks only, and needs drivable access (a road or level ground).

- **Excavator** digs. **Bulldozer** fills. **Drill rig** sets buried charges. **Pump** moves water along a laid pipe.

### Hazards and their counters

Each campaign level names the measure that beats it (the solver's proven plan). It is not shown before play; a lost level
reveals it on the end screen.

| Hazard | What it does | What works |
|---|---|---|
| Lava | Creeps downhill from the vent | A berm 2 high about 3 columns out, on the volcano side |
| Wildfire | Dry grass around the village burns | A firebreak ring 1-2 columns out from the houses, inside the lava wall |
| Gas | A fumarole opens in the street before the eruption | Evacuate early, before it vents |
| Lahar | Ice in the gully slumps to mud early in the eruption | One wall higher, or the wall closed into a ring |
| Flood | The reservoir bursts and water wells up by the houses | Walls will not stop it; keep budget slack |
| Ashfall | Ash piles on roofs and ground | Keep budget slack |
| Pyroclastic flow | In preparation a dome grows in the crater, then collapses: a glowing block-and-ash flow runs down the gully (it stops on its energy line) and an ash surge races out over walls, killing anyone in the open | Dig a Shelter (order kind `shelter`) on the lee side of the houses: at the alarm the crew takes cover, then goes back to work. A dense flow buries a shelter in its path |
| Lateral blast | In preparation the flank bulges, then blows out in a half-circle toward the village: trees are laid flat, people in the open die, houses are damaged by pressure, blocks rain down; ridges shade what is behind them | The same shelter |

| Modifier | What it does | What works |
|---|---|---|
| Second vent | A fissure opens beside the village | A wall along that flank too |
| Quake | Cracks the wall nearest the volcano, shakes the camera | A second wall a few columns further out |
| Rain | Wets the ground and slows work | Keep budget slack |
| Night | Villagers walk slower | Start earthworks early |

### Campaign, daily and practice

- **Campaign** is 60 validated levels in order. Each one is solvable with the starting loadout; the first is unlocked on a
  fresh profile. Score improvements over a level's previous best are banked (no farming).
- **Daily** is one level chosen by the date; the same level for everyone that day.
- **Practice** plays a raw generated seed with any options, and banks nothing.
- **Tutorial** walks through one level with a coach panel. It banks nothing.
- **Rescue run** is three islands in a row, drawn the same way for everyone on a given day. Each saved island moves on in
  place; the chain ends at the first lost one and keeps its best length.
- **Medals** are bronze for a saved village, silver for at least 90 % of villagers alive and 80 % of building value
  standing, and gold for silver at or under par spend. On a lava-only level (no second hazard) silver asks for 90 % of
  building value instead, and gold also for every house standing. A lost run banks nothing and does not unlock the
  next level.
- **Bonus objective:** each level asks for one extra thing (keep a house standing, hire no machines, no deaths, or spend
  under 75 % of the budget; a lava-only level asks for the budget instead of no deaths). Meeting it on a saved run adds
  20 % to the score.
- **Villagers** run from lava and fire down a shared escape field to the nearest safe ground, and their muster point
  moves away from a threat (and off dry grass on a wildfire level). They do not sense gas, and no running saves them
  from a pyroclastic surge or blast: only a shelter does.
- **Achievements** (12, in the title menu) are ways of playing that the tutorial does not teach.
- **Debrief:** a lost or saved run lists what went wrong with the place and time, and each item has a Show me button.

## Controls

- **Mouse:** click or drag on the island with the active order tool. With Pan selected, drag to move the camera.
- **Touch (phones):** tap a tool in the bottom dock (More shows the rest), then drag one finger across the island; the
  cost floats above your finger and the order is placed when you lift it. **Undo** stays for 4 s after. Two fingers
  pan and pinch to zoom at any time; with Pan selected one finger pans too. The list button top right opens the
  orders and briefing sheet; the menu button opens the pause menu.
- **Wheel:** zoom. **Q / E:** rotate the view. **F / V / T:** focus the island, village or threat.
- **1-9, 0:** select tools by the number shown in the rail. **Escape:** cancel a drag.
- **Shelter:** drag a 2-4 column square on high ground away from the gully; villagers take cover in it at the
  pyroclastic alarm.
- **Space:** pause or resume preparation and eruption.
- **Evacuate:** press once, then again within 3 s to confirm.
- **R:** retry. **Enter:** the debrief's primary action (Next, or Retry when there is no next level).
- **Settings** (title and pause menus): volume sliders for Master, Music, Ambience and Effects, Mute, motion, render
  scale, and Credits for every audio asset (title, author, licence and source link).

## URL parameters

Parameters are read from the query string. Game screens are chosen by URL; no parameters is the title menu.

| Parameter | Effect |
|---|---|
| `level=N` | Campaign level N (0-based index into the list). Not gated by unlocks. |
| `daily=YYYY-MM-DD` | The daily level for that date. |
| `seed=N` | Practice level from a raw seed. Combines with `biome=`, `hazards=a,b` and `modifiers=a,b`. |
| `biome=` | With `seed`: jungle, glacier, desert or farmland. |
| `hazards=` | With `seed`: comma list of lava, lahar, flood, ashfall, wildfire, gas, pdc, blast. |
| `modifiers=` | With `seed`: comma list of secondVent, quake, rain, night. |
| `tutorial=1` | The tutorial. |
| `renderer=` | `webgl2` or `webgpu`; default is WebGPU where available, else WebGL2. |
| `fx=0` | Turns off the glow, heat haze and vignette pass. |
| `speed=` | Starting preparation speed: 1, 2 or 4. |
| `zoom=N` | Visible height of the view in world units (smaller is closer). |
| `look=` | `village`, or `x,y,z` to set the camera target. |
| `stopAt=N` | Freezes the sim at tick N while still rendering (screenshots). |
| `phase=eruption` | With `seed`: starts the eruption at once. |
| `autoplan=1` | With `level` or `tutorial`: plays the solver's plan. A test and demo hook. |

`?biome`, `?hazards` and `?modifiers` have no effect on campaign or daily levels, which are fixed by `levels.json`.

## Commands

- `npm run dev`: Vite dev server.
- `npm run build`: typecheck and production build into `dist/`.
- `npm test`: unit and integration tests (vitest). The 50-seed solver test takes several minutes.
- `npm run e2e`: browser tests (Playwright, software WebGL2). `REQUIRE_WEBGPU=1 npx playwright test --project=webgpu-gpu`
  runs the WebGPU checks on a machine with a real GPU.
- `npm run levels`: re-solves and validates the seeds, rewriting `src/game/levels.json`. Takes more than ten minutes.

## Architecture

- **`src/sim`**: the cellular world. Materials (`materials.ts`), per-cell reactions (`reactions.ts`), structural support
  and falling chunks (`structural.ts`), the tick (`sim.ts`), the world grid and a state hash (`world.ts`, `rng.ts`).
  Deterministic: one seeded RNG, no wall-clock reads.
- **`src/game`**: the headless game over the sim. Procedural levels (`procgen.ts`), the terrain columns (`terrain.ts`),
  orders and labour (`orders.ts`, `path.ts`), machines (`machines.ts`), hazards (`hazards.ts`), the solver and validation
  (`solver.ts`, `validate.ts`), the validated campaign list (`levels.ts`, `levels.json`), economy, meta progression and
  the tutorial steps. Nothing here touches the DOM.
- **`src/render`**: the isometric view. A CPU mesher (`mesh.ts`) turns cells into 16-voxel regions; WebGPU and WebGL2
  backends (`webgpu.ts`, `webgl2.ts`) draw them behind one interface (`renderer.ts`). Cosmetic overlays (`overlay.ts`),
  villagers (`people.ts`), smoke, rain and ash (`particles.ts`), houses (`houses.ts`) and the camera (`camera.ts`).
- **`src/ui`**: a plain DOM HUD over the canvas (`hud.ts`, `style.css`), order tools and gestures (`tools.ts`), the title
  menu, workshop and campaign list (`menu.ts`, `shop.ts`), the tutorial coach, URL routing (`route.ts`), and profile
  storage (`progress.ts`).
- **`src/main.ts`**: wires the game, renderer and HUD together and runs the frame loop.
