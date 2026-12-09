# Credits

The machine-readable list is `src/audio/manifest.ts`. Every file in `public/audio` is listed there.

## Recorded music (CC0 1.0 Universal)

Each track's OpenGameArt page states CC0 1.0 (public domain dedication). No attribution is required; the authors are credited here anyway. Source files were downloaded from OpenGameArt.org, trimmed to a loop of 87 to 90 s (cut at a zero crossing) with a 4 s tail-into-head crossfade, gain-matched to about -18 LUFS, peak-limited, and encoded as Ogg Opus (80 kbit/s, stereo, 48 kHz) plus an AAC copy (64 kbit/s, MP4) for browsers without Opus in Ogg. The engine plays the file the browser supports, and at decode time it bakes a 60 ms equal-power loop seam into each track (`bakeLoopSeam` in `src/audio/math.ts`), so each loop is 60 ms shorter than the file and the seam does not depend on the codec's handling of the file's last samples. Licence: https://creativecommons.org/publicdomain/zero/1.0/

| File | Title | Author | Page | Source file | Edits | Mood |
|---|---|---|---|---|---|---|
| `public/audio/music-survey.ogg` and `.m4a` | Dark Cavern Ambient | Paul Wortmann | https://opengameart.org/content/dark-cavern-ambient | https://opengameart.org/sites/default/files/dark_cavern_ambient_001_0.ogg | Opus and AAC; 88.8 s loop, 4 s crossfade; menu, survey and game over | calm, sparse, ominous |
| `public/audio/music-prepare.ogg` and `.m4a` | Exploration Theme | CleytonKauffman | https://opengameart.org/content/exploration-theme | https://opengameart.org/sites/default/files/exploration_theme.ogg | Opus and AAC; 89.7 s loop, 4 s crossfade; preparation | steady, purposeful |
| `public/audio/music-eruption.ogg` and `.m4a` | Determined Pursuit (epic orchestra loop) | Emma_MA | https://opengameart.org/content/determined-pursuit-epic-orchestra-loop | https://opengameart.org/sites/default/files/determined_pursuit_loop.wav | Opus and AAC; 87.0 s loop, 4 s crossfade; eruption | tense, driving |

No sting (saved or lost) was shipped; the synthesised outcome cues play for those.

## Recorded ambience (CC0 1.0 Universal)

Each recording's own page states CC0 1.0 (public domain dedication). No attribution is required, but the authors are credited here. Files were downloaded from OpenGameArt.org and converted with ffmpeg (mono, Opus in an Ogg container, 48 kHz, 96 kbit/s). Each loop was made seamless by crossfading its tail into its head (ffmpeg acrossfade, tri curves) for the length shown. Licence: https://creativecommons.org/publicdomain/zero/1.0/

| File | Title | Author | Page | Source file | Edits |
|---|---|---|---|---|---|
| `public/audio/surf.ogg` | Beach Ocean Waves | jasinski (submitted by qubodup) | https://opengameart.org/content/beach-ocean-waves | https://opengameart.org/sites/default/files/wave_01_cc0-18363__jasinski__alkaibeach.flac | FLAC to mono Opus; 0.5 s loop crossfade (3.5 s); surf bed |
| `public/audio/wind.ogg` | wind whoosh loop | SketchMan3 | https://opengameart.org/content/wind-whoosh-loop | https://opengameart.org/sites/default/files/wind%20woosh%20loop.ogg | Ogg Vorbis to mono Opus; 0.5 s loop crossfade (5.5 s); wind bed |
| `public/audio/rain.ogg` | AMB Rain Loop 1 | Kresiek The Furry | https://opengameart.org/content/amb-rain-loop-1 | https://opengameart.org/sites/default/files/amb_rain_loop_1.ogg | Mono Opus, first 30 s; 1 s loop crossfade (29 s); rain bed |
| `public/audio/fire.ogg` | Fire Crackling | AntumDeluge | https://opengameart.org/content/fire-crackling | https://opengameart.org/sites/default/files/fire-1_0.ogg | Mono Opus; 0.3 s crossfade (3.3 s); one-shot ignite crackle only (not looped, because the loop seam clicked after coding) |
| `public/audio/rumble.ogg` | rumble fx | cinameng | https://opengameart.org/content/rumble-fx | https://opengameart.org/sites/default/files/rumble.wav | WAV to mono Opus, first 12 s; 1 s loop crossfade (11 s); volcano rumble bed |

## Synthesised (no recording)

Generated in WebAudio at run time from oscillators, filtered noise and envelopes. Nothing here is a copied sample.

- Music fallback: the four synthesised stems (survey pad, preparation pulse, eruption rhythm) play for a phase until its recorded track has decoded, or if it fails to load. The tension drone stays on top of every track, driven by danger. Source: `src/audio/music.ts`.
- Every UI cue, order cue, world and alert cue, the machine loops, the fire bed, and the fallback for each other ambience bed (used until its CC0 clip has decoded, or if decoding fails). Source: `src/audio/cues.ts`, `src/audio/synth.ts`, `src/audio/ambience.ts`.

## Not used

- Jungle insects and birds: the only CC0 insect clip found (OpenGameArt "insect sounds") is under one second long, so it was not used.
