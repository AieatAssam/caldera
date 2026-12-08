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
