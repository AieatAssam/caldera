// Line glyphs for interface controls (camera chips, sheet toggle, undo, sound): one 24-unit grid, one stroke weight,
// drawn in currentColor so they take the control's state colour. Game concepts (tools, stats, hazards) use the
// painted icons of assets.ts instead. Each glyph sits beside a text label or an aria-label.
const PATHS = {
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  orders: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  island: 'M2 17c3-1 5 1 8 0s5-1 7 0 3 1 5 0M5 15l5-9 4 5 2-2 3 6',
  village: 'M3 21V11l6-5 6 5v10M15 21v-7l3-3 3 3v7M7 21v-4h4v4',
  rotate: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v4h-4',
  threat: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  sound: 'M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6',
  muted: 'M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  undo: 'M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3',
} as const;

export type GlyphName = keyof typeof PATHS;

export function glyph(name: GlyphName): string {
  return (
    `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" ` +
    `stroke-linecap="round" stroke-linejoin="round"><path d="${PATHS[name]}"/></svg>`
  );
}
