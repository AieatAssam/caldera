import { describe, expect, it } from 'vitest';
import { ICONS, ICONS_SMALL, PORTRAITS } from '../src/ui/assets';

// No @types/node in this project (same pattern as audio.test.ts): declare only the Node calls used here.
interface Fs {
  existsSync(p: string): boolean;
  readFileSync(p: string): Uint8Array;
  readdirSync(p: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
  statSync(p: string): { size: number };
}
declare const process: { cwd(): string; getBuiltinModule(id: 'node:fs'): Fs };
const fs = process.getBuiltinModule('node:fs');

const PUBLIC = `${process.cwd()}/public`;
const urls = [...Object.values(ICONS), ...Object.values(ICONS_SMALL), ...Object.values(PORTRAITS).flatMap((m) => Object.values(m))];
const file = (url: string) => `${PUBLIC}/${url.replace(/^\.\//, '')}`;
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

function sizeOf(dir: string): number {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? sizeOf(`${dir}/${e.name}`) : fs.statSync(`${dir}/${e.name}`).size), 0);
}

describe('ui assets', () => {
  it('every manifest entry is a relative URL to an existing WebP', () => {
    expect(urls.length).toBe(40 * 2 + 18);
    for (const u of urls) {
      expect(u.startsWith('./ui/')).toBe(true);
      expect(fs.existsSync(file(u)), u).toBe(true);
      const b = fs.readFileSync(file(u));
      expect(ascii(b, 0, 4), u).toBe('RIFF');
      expect(ascii(b, 8, 12), u).toBe('WEBP');
    }
  });
  it('public/ui stays within 2.5 MB', () => {
    expect(sizeOf(`${PUBLIC}/ui`)).toBeLessThanOrEqual(2.5 * 1024 * 1024);
  });
});
