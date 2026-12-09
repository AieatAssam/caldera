import type { Building } from '../game/game';
import { DERIVED_NORMAL, Geometry, IDENTITY, SHADOW_TAG, box } from './geometry';

type Rgba = readonly [number, number, number, number];
const rgba = (r: number, g: number, b: number): Rgba => [r, g, b, 255];
const PLASTER: readonly Rgba[] = [rgba(236, 226, 204), rgba(224, 210, 184), rgba(242, 234, 216)];
const ROOFS: readonly Rgba[] = [rgba(166, 76, 50), rgba(190, 150, 78), rgba(146, 58, 44), rgba(118, 94, 66)];
const BARN_WALL = rgba(152, 56, 44);
const BARN_ROOF = rgba(78, 86, 98);
const PLINTH = rgba(92, 88, 84);
const TIMBER = rgba(74, 50, 36);
const DOOR = rgba(96, 60, 34);
const FRAME = rgba(60, 44, 32);
const GLASS = rgba(255, 206, 120);
const BRICK = rgba(140, 64, 46);

// Contact shadow on the ground round a footprint: three flat translucent rings, widening and fading, just above footing.
// The renderer draws shadow quads after the opaque pass, so the ground shows through them.
function groundShadow(g: Geometry, d: Building['def'], y: number): void {
  for (const [grow, alpha] of [
    [0.45, 70],
    [0.25, 90],
    [0.05, 120],
  ] as const) {
    const x0 = d.x - grow;
    const x1 = d.x + d.w + grow;
    const z0 = d.z - grow;
    const z1 = d.z + d.d + grow;
    g.quad([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], SHADOW_TAG, [0, 0, 0, alpha], 0, [0, 1, 0]);
  }
}

// A standing house over a building footprint: plastered walls on a dark plinth with timber posts and beams, a gabled
// roof with eaves in a colour chosen by index, a chimney, a door and two windows a side. Barns (12+ columns) are
// larger, with red walls, a grey roof and a wide door. The ridge runs along the footprint's long side. The plinth reaches
// down to footing, the lowest ground surface under the footprint, so the house never floats over a slope.
export function emitHouse(g: Geometry, b: Building, index: number, footing: number = b.floor): void {
  const d = b.def;
  groundShadow(g, d, footing + 0.02);
  const barn = d.w * d.d >= 12;
  const alongX = d.w >= d.d;
  const a0 = alongX ? d.x : d.z;
  const a1 = a0 + (alongX ? d.w : d.d);
  const c0 = alongX ? d.z : d.x;
  const c1 = c0 + (alongX ? d.d : d.w);
  const cm = (c0 + c1) / 2;
  const y0 = b.floor;
  const wallTop = y0 + (barn ? 2.5 : 2);
  const ov = barn ? 0.45 : 0.3; // eave overhang
  const ridgeY = wallTop + ((c1 - c0) / 2 + ov) * 0.85;
  const wall = barn ? BARN_WALL : PLASTER[index % PLASTER.length];
  const roof = barn ? BARN_ROOF : ROOFS[index % ROOFS.length];

  // Along-ridge coordinate a, height h, across coordinate c, mapped to world x,y,z.
  const at = (a: number, h: number, c: number): [number, number, number] => (alongX ? [a, h, c] : [c, h, a]);
  const solid = (alo: number, ahi: number, hlo: number, hhi: number, clo: number, chi: number, col: Rgba): void => {
    box(g, at(alo, hlo, clo), at(ahi, hhi, chi), IDENTITY, col);
  };

  solid(a0, a1, y0, wallTop, c0, c1, wall);
  solid(a0 - 0.04, a1 + 0.04, Math.min(footing, y0) - 0.05, y0 + 0.3, c0 - 0.04, c1 + 0.04, PLINTH);
  for (const a of [a0, a1 - 0.12])
    for (const c of [c0, c1 - 0.12]) solid(a - 0.02, a + 0.12, y0 + 0.3, wallTop, c - 0.02, c + 0.14, TIMBER);
  solid(a0, a1, wallTop - 0.22, wallTop - 0.12, c1, c1 + 0.05, TIMBER);
  solid(a0, a1, wallTop - 0.22, wallTop - 0.12, c0 - 0.05, c0, TIMBER);

  const doorW = barn ? 1.6 : 0.6;
  const doorH = barn ? 2 : 1;
  const am = (a0 + a1) / 2;
  solid(am - doorW / 2, am + doorW / 2, y0, y0 + doorH, c1, c1 + 0.06, DOOR);
  for (const f of barn ? [0.25, 0.75] : [0.2, 0.8]) {
    const p = a0 + (a1 - a0) * f;
    for (const [face, s] of [
      [c1, 1],
      [c0, -1],
    ] as const) {
      const out = face + 0.05 * s; // the frame stands 0.05 proud of the wall, the glass 0.02 more
      const [flo, fhi] = s > 0 ? [face, out] : [out, face];
      const [glo, ghi] = s > 0 ? [out, out + 0.02] : [out - 0.02, out];
      solid(p - 0.22, p + 0.22, y0 + 0.9, y0 + 1.5, flo, fhi, FRAME);
      g.window = true;
      solid(p - 0.16, p + 0.16, y0 + 0.96, y0 + 1.44, glo, ghi, GLASS);
      g.window = false;
    }
  }
  solid(a1 - 0.9, a1 - 0.5, ridgeY - 0.4, ridgeY + 0.7, cm - 0.25, cm + 0.25, BRICK);

  // Roof planes from each eave up to the ridge, and gable triangles closing both ends under the ridge.
  const plane = (pts: [number, number, number][], outward: [number, number, number]): void => {
    g.quad(pts.flat(), DERIVED_NORMAL, roof, 0, outward);
  };
  plane(
    [at(a0 - ov, wallTop, c0 - ov), at(a1 + ov, wallTop, c0 - ov), at(a1 + ov, ridgeY, cm), at(a0 - ov, ridgeY, cm)],
    alongX ? [0, 0.85, -1] : [-1, 0.85, 0],
  );
  plane(
    [at(a0 - ov, ridgeY, cm), at(a1 + ov, ridgeY, cm), at(a1 + ov, wallTop, c1 + ov), at(a0 - ov, wallTop, c1 + ov)],
    alongX ? [0, 0.85, 1] : [1, 0.85, 0],
  );
  for (const [a, s] of [
    [a0, -1],
    [a1, 1],
  ] as const) {
    const gable = [...at(a, wallTop, c0), ...at(a, wallTop, c1), ...at(a, ridgeY, cm), ...at(a, ridgeY, cm)];
    const outward = alongX ? [s, 0, 0] : [0, 0, s];
    g.quad(gable, DERIVED_NORMAL, wall, 0, outward);
  }
}
