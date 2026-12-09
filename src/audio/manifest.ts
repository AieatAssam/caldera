// Every recorded (non-synthesised) asset in public/audio. The in-game Credits panel reads this list.
// Edits are the ffmpeg conversions described in CREDITS.md. A music entry has an AAC copy (altFile) for browsers without Opus in Ogg.
import type { TrackId } from './math';

export const CLIP_IDS = ['surf', 'wind', 'rain', 'rumble', 'fire'] as const;
export type ClipId = (typeof CLIP_IDS)[number];
export type AssetId = ClipId | TrackId;
export type AssetKind = 'music' | 'ambience' | 'sfx';

export interface AssetEntry {
  id: AssetId;
  kind: AssetKind;
  file: string; // path under public/audio (Ogg Opus)
  altFile?: string; // path under public/audio (AAC in MP4), for browsers without Opus in Ogg
  url: string; // the file on the asset's own host, as downloaded
  page: string; // the asset's page
  title: string;
  author: string;
  licence: string;
  licenceUrl: string;
  edits: string;
}

const CC0 = 'CC0 1.0 Universal (public domain dedication)';
const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const OGA = 'https://opengameart.org/';

export const MANIFEST: readonly AssetEntry[] = [
  {
    id: 'survey',
    kind: 'music',
    file: 'music-survey.ogg',
    altFile: 'music-survey.m4a',
    url: `${OGA}sites/default/files/dark_cavern_ambient_001_0.ogg`,
    page: `${OGA}content/dark-cavern-ambient`,
    title: 'Dark Cavern Ambient',
    author: 'Paul Wortmann',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Re-encoded to 48 kHz stereo Opus (80 kbit/s) and AAC (64 kbit/s). Made a 88.8 s loop (cut at a zero crossing) with a 4 s tail-into-head crossfade; gain-matched to -18 LUFS and peak-limited. Menu and survey track.',
  },
  {
    id: 'prepare',
    kind: 'music',
    file: 'music-prepare.ogg',
    altFile: 'music-prepare.m4a',
    url: `${OGA}sites/default/files/exploration_theme.ogg`,
    page: `${OGA}content/exploration-theme`,
    title: 'Exploration Theme',
    author: 'CleytonKauffman',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Trimmed, looped, re-encoded to 48 kHz stereo Opus (80 kbit/s) and AAC (64 kbit/s). Made a 89.7 s loop (cut at a zero crossing) with a 4 s tail-into-head crossfade; gain-matched to -18 LUFS and peak-limited. Preparation track.',
  },
  {
    id: 'eruption',
    kind: 'music',
    file: 'music-eruption.ogg',
    altFile: 'music-eruption.m4a',
    url: `${OGA}sites/default/files/determined_pursuit_loop.wav`,
    page: `${OGA}content/determined-pursuit-epic-orchestra-loop`,
    title: 'Determined Pursuit (epic orchestra loop)',
    author: 'Emma_MA',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Trimmed, looped, re-encoded to 48 kHz stereo Opus (80 kbit/s) and AAC (64 kbit/s). Made a 87.0 s loop (cut at a zero crossing) with a 4 s tail-into-head crossfade; gain-matched to -18 LUFS and peak-limited. Eruption track.',
  },
  {
    id: 'surf',
    kind: 'ambience',
    file: 'surf.ogg',
    url: `${OGA}sites/default/files/wave_01_cc0-18363__jasinski__alkaibeach.flac`,
    page: `${OGA}content/beach-ocean-waves`,
    title: 'Beach Ocean Waves',
    author: 'jasinski (submitted by qubodup)',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Transcoded FLAC to mono Opus in Ogg, 48 kHz, 96 kbit/s. Made loopable: 0.5 s tail-into-head crossfade, 3.5 s long.',
  },
  {
    id: 'wind',
    kind: 'ambience',
    file: 'wind.ogg',
    url: `${OGA}sites/default/files/wind%20woosh%20loop.ogg`,
    page: `${OGA}content/wind-whoosh-loop`,
    title: 'wind whoosh loop',
    author: 'SketchMan3',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Transcoded Ogg Vorbis to mono Opus in Ogg, 48 kHz, 96 kbit/s. Made loopable: 0.5 s tail-into-head crossfade, 5.5 s long.',
  },
  {
    id: 'rain',
    kind: 'ambience',
    file: 'rain.ogg',
    url: `${OGA}sites/default/files/amb_rain_loop_1.ogg`,
    page: `${OGA}content/amb-rain-loop-1`,
    title: 'AMB Rain Loop 1',
    author: 'Kresiek The Furry',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Transcoded to mono Opus in Ogg, 48 kHz, 96 kbit/s; first 30 s kept, then a 1 s tail-into-head crossfade (29 s loop).',
  },
  {
    id: 'fire',
    kind: 'sfx',
    file: 'fire.ogg',
    url: `${OGA}sites/default/files/fire-1_0.ogg`,
    page: `${OGA}content/fire-crackling`,
    title: 'Fire Crackling',
    author: 'AntumDeluge',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Transcoded to mono Opus in Ogg, 48 kHz, 96 kbit/s. 0.3 s tail-into-head crossfade, 3.3 s long. Used only as the one-shot ignite crackle (not looped).',
  },
  {
    id: 'rumble',
    kind: 'ambience',
    file: 'rumble.ogg',
    url: `${OGA}sites/default/files/rumble.wav`,
    page: `${OGA}content/rumble-fx`,
    title: 'rumble fx',
    author: 'cinameng',
    licence: CC0,
    licenceUrl: CC0_URL,
    edits: 'Transcoded WAV to mono Opus in Ogg, 48 kHz, 96 kbit/s; first 12 s kept, then a 1 s tail-into-head crossfade (11 s loop).',
  },
];

export function isClipId(id: AssetId): id is ClipId {
  return (CLIP_IDS as readonly AssetId[]).includes(id);
}
