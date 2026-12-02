import { describe, expect, it } from 'vitest';
import { contrastRatio, DARK_TEXT, DARK_TEXT_BG, parseHex, readableOn, runColors } from '../src/lib/contrast.ts';

describe('readableOn', () => {
  it('lightens dark blue on the dark transcript to at least 4.5:1, keeping it blue', () => {
    const out = readableOn('#000080', DARK_TEXT_BG);
    expect(out).not.toBe('#000080');
    expect(contrastRatio(out, DARK_TEXT_BG)!).toBeGreaterThanOrEqual(4.5);
    const [r, g, b] = parseHex(out)!;
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
  });

  it('only moves as far as needed', () => {
    const out = readableOn('#0000ff', DARK_TEXT_BG);
    expect(contrastRatio(out, DARK_TEXT_BG)!).toBeLessThan(5);
  });

  it('leaves colours that are already readable unchanged', () => {
    for (const c of ['#ffffff', '#ffff00', '#ff8000', DARK_TEXT]) expect(readableOn(c, DARK_TEXT_BG)).toBe(c);
    expect(readableOn('#000080', '#ffffff')).toBe('#000080');
  });

  it('darkens light text on a light highlight', () => {
    const out = readableOn('#e6e6e6', '#ffff00');
    expect(contrastRatio(out, '#ffff00')!).toBeGreaterThanOrEqual(4.5);
  });

  it('handles 3- and 6-digit hex and returns invalid input untouched', () => {
    expect(contrastRatio('#fff', '#000000')).toBeCloseTo(21);
    expect(readableOn('#00f', DARK_TEXT_BG)).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrastRatio(readableOn('#00f', '#111'), '#111')!).toBeGreaterThanOrEqual(4.5);
    expect(readableOn('#FFF', DARK_TEXT_BG)).toBe('#FFF');
    for (const bad of ['', 'blue', '#12', '#1234567', 'rgb(0,0,0)', '#ggg']) {
      expect(readableOn(bad, DARK_TEXT_BG)).toBe(bad);
      expect(readableOn('#000080', bad)).toBe('#000080');
      expect(contrastRatio(bad, '#fff')).toBeNull();
    }
  });
});

describe('runColors', () => {
  it('leaves colours unchanged in light mode', () => {
    expect(runColors({ color: '#000080' }, undefined, 'light')).toEqual({ color: '#000080' });
    expect(runColors({ color: '#ffff00', bg: '#ffffff' }, '#ffffff', 'light')).toEqual({ color: '#ffff00', backgroundColor: '#ffffff' });
    expect(runColors({}, '#ffff00', 'light')).toEqual({});
  });

  it('fixes dark text on the dark transcript and leaves plain text to the theme', () => {
    const { color } = runColors({ color: '#000080' }, undefined, 'dark');
    expect(contrastRatio(color!, DARK_TEXT_BG)!).toBeGreaterThanOrEqual(4.5);
    expect(runColors({}, undefined, 'dark')).toEqual({});
  });

  it('keeps a chosen highlight and makes text readable on it', () => {
    // Dark blue on a light highlight is already fine.
    expect(runColors({ color: '#000080', bg: '#ffff00' }, undefined, 'dark')).toEqual({ color: '#000080', backgroundColor: '#ffff00' });
    // Plain text (light in dark mode) on a light highlight or message background gets darkened.
    const run = runColors({ bg: '#ffff00' }, undefined, 'dark');
    expect(run.backgroundColor).toBe('#ffff00');
    expect(contrastRatio(run.color!, '#ffff00')!).toBeGreaterThanOrEqual(4.5);
    const msg = runColors({}, '#ffffff', 'dark');
    expect(contrastRatio(msg.color!, '#ffffff')!).toBeGreaterThanOrEqual(4.5);
  });
});
