// Manifest of the generated UI art in public/ui (see ASSETS.md). URLs are relative to the page (vite base './').
export const ICON_NAMES = [
  // tools
  'trench', 'berm', 'dam', 'road', 'firebreak', 'charge', 'pump', 'evacuate', 'pan', 'drill', 'excavator', 'bulldozer',
  // hazards and modifiers
  'lava', 'lahar', 'flood', 'wildfire', 'gas', 'ashfall', 'bomb', 'quake', 'pdc', 'blast', 'rain', 'night',
  // phases and stats
  'survey', 'preparation', 'eruption', 'villagers', 'evacuated', 'dead', 'buildings', 'budget', 'time', 'shelter',
  // medals and badges
  'medal-bronze', 'medal-silver', 'medal-gold', 'badge', 'streak', 'rescue',
] as const;
export const CHARACTER_NAMES = ['advisor', 'elder', 'builder', 'farmer', 'child', 'firefighter'] as const;
export const MOODS = ['calm', 'worried', 'cheering'] as const;

export type IconName = (typeof ICON_NAMES)[number];
export type CharacterName = (typeof CHARACTER_NAMES)[number];
export type Mood = (typeof MOODS)[number];

// 128x128 icons; ICONS_SMALL are the 64x64 versions.
export const ICONS = Object.fromEntries(ICON_NAMES.map((n) => [n, `./ui/icons/${n}.webp`])) as Record<IconName, string>;
export const ICONS_SMALL = Object.fromEntries(ICON_NAMES.map((n) => [n, `./ui/icons/${n}-64.webp`])) as Record<IconName, string>;
// 256x256 head-and-shoulders portraits.
export const PORTRAITS = Object.fromEntries(
  CHARACTER_NAMES.map((c) => [c, Object.fromEntries(MOODS.map((m) => [m, `./ui/portraits/${c}-${m}.webp`]))]),
) as Record<CharacterName, Record<Mood, string>>;
