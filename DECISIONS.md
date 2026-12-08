# Decisions

- **Subagents = Agent tool with `model: haiku`** (Opus on double failure). They are separate Claude contexts that report back to the orchestrator; full desktop sessions would not return results for verification.
- **Stack**: TypeScript, Vite, vitest, Playwright. No runtime dependencies.
- **Axes**: x,z horizontal, y up. Index = x + z*w + y*w*d. Default world 64 x 40 x 64.
- **Timestep**: fixed 30 sim ticks/s; renderer draws latest state.
- **RNG**: mulberry32, state lives on World and is part of the state hash. No Math.random / Date in src/sim.
- **Determinism of scan order**: y bottom-up; x/z scan direction flips with tick parity; a per-tick "moved" stamp prevents double moves.
- **Out of bounds reads as ROCK** (closed box). Revisit in M5 if the sea needs to be a sink.
- **Extra materials beyond the brief**: FIRE (needed for wood/oil/gas burning) and GRAVEL (what rock chunks crumble into).
- **Cell state**: `cells: Uint8Array` material id + `meta: Uint8Array` (per-material scratch: burn life, lava heat).
- **Falling chunks**: detached structural cells are lifted out of the grid into rigid `World.chunks`, fall 1 cell/tick, crumble to powder on contact. Chunks are part of the hash.
- **State hash**: FNV-1a 32-bit over dims, tick, rng state, cells, meta, chunks; hex string.
- **Liquids**: single-cell falling-sand liquids (no fill levels); sideways move gated by per-material viscosity. Stamp rule: a vacated cell is only stamped if fluid was displaced into it, otherwise falling columns checkerboard.
- **Burning**: WOOD/OIL with meta > 0 burn in place (meta = ticks left) and emit short-lived FIRE gas; wood ends as ASH. Lava with an air face and no lava above cools to ROCK at 1/600 per tick so flows are finite.
- **Support**: flood fill every 8 ticks from structural cells at y=0 or resting on powder; landing chunks overwrite fluid (small mass loss accepted).
- **Render data path**: CPU mesher (src/render/mesh.ts) emits 12-byte vertices per 16^3 region, split opaque/translucent; both GPU backends upload the same bytes. Dirty regions found by diffing cells/meta against last frame, so the sim needs no render hooks.
- **Renderer order**: WebGL2 backend first (headless Chromium can screenshot it), WebGPU second behind the same interface; `?renderer=webgl2|webgpu` forces one.
- **Conservation test uses inert materials only**: reactions (burn-out to AIR, quenching) change cell counts by design, so the movement-conservation invariant is checked on SAND/WATER/OIL/GAS/ASH/GRAVEL.
