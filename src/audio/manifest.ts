// Every recorded (non-synthesised) asset in public/audio. The in-game Credits panel reads this list.
// All entries are CC0 1.0 (the page itself states it); edits are the ffmpeg conversions described in CREDITS.md.

export type AssetId = 'surf' | 'wind' | 'rain' | 'rumble' | 'fire';

export interface AssetEntry {
  id: AssetId;
  file: string; // path under public/audio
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
    id: 'surf',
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
