import { describe, expect, it } from 'vitest';
import { EMPTY_QUERY, chipsFor, filterIcons, fold, highlight, type IconEntry, isAnimatedImage, matches } from '../src/ui/windows/icon-search.ts';

const e = (key: string, caption: string, more: Partial<IconEntry> = {}): IconEntry => ({
  key,
  src: `/x/${key}.gif`,
  caption,
  category: 'Character',
  source: 'builtin',
  createdAt: 0,
  ...more,
});

const icons = [
  e('b:cat', 'Kitty Cat', { category: 'Animals' }),
  e('b:cafe', 'Café Girl', { category: 'Girly' }),
  e('lib:1', 'skater', { source: 'community', uploader: 'Bob B', file: 'skateboard-dude.gif', category: 'Classic AIM', createdAt: 30 }),
  e('lib:2', 'Paintball', { source: 'mine', createdAt: 50, category: 'Classic AIM' }),
];

describe('buddy icon search', () => {
  it('matches partial words, ignoring case and accents, across caption, file, category and uploader', () => {
    expect(fold('Café ÉCLAIR')).toBe('cafe eclair');
    expect(matches(icons[1], 'cafe')).toBe(true);
    expect(matches(icons[1], 'CAF gir')).toBe(true);
    expect(matches(icons[0], 'kit anim')).toBe(true);
    expect(matches(icons[2], 'board')).toBe(true);
    expect(matches(icons[2], 'bob')).toBe(true);
    expect(matches(icons[0], 'dog')).toBe(false);
  });

  it('highlights the matched letters in the original text', () => {
    expect(highlight('Café Girl', 'cafe')).toEqual([
      { text: 'Café', hit: true },
      { text: ' Girl', hit: false },
    ]);
    expect(highlight('🐱 Kitty Cat', 'cat')).toEqual([
      { text: '🐱 Kitty ', hit: false },
      { text: 'Cat', hit: true },
    ]);
    expect(highlight('Straße', 'STR')).toEqual([
      { text: 'Str', hit: true },
      { text: 'aße', hit: false },
    ]);
    expect(highlight('Kitty Cat', 'cat')).toEqual([
      { text: 'Kitty ', hit: false },
      { text: 'Cat', hit: true },
    ]);
  });

  it('filters by chip and animation, and sorts', () => {
    expect(filterIcons(icons, { ...EMPTY_QUERY, chip: 'cat:classic aim' }).map((x) => x.key)).toEqual(['lib:1', 'lib:2']);
    expect(filterIcons(icons, { ...EMPTY_QUERY, chip: 'mine' }).map((x) => x.key)).toEqual(['lib:2']);
    expect(filterIcons(icons, { ...EMPTY_QUERY, sort: 'newest' })[0].key).toBe('lib:2');
    expect(filterIcons(icons, { ...EMPTY_QUERY, sort: 'az' }).map((x) => x.caption)).toEqual(['Café Girl', 'Kitty Cat', 'Paintball', 'skater']);
    expect(filterIcons(icons, EMPTY_QUERY, { popularity: { 'lib:1': 2.001 } })[0].key).toBe('lib:1');
    expect(filterIcons(icons, { ...EMPTY_QUERY, animatedOnly: true }, { animated: (x) => x.key !== 'b:cat' }).map((x) => x.key)).not.toContain('b:cat');
    expect(chipsFor(icons).map((c) => c.label)).toEqual(['All', 'Animals', 'Character', 'Classic AIM', 'Girly', 'Mine', 'Community'].filter((l) => l !== 'Character'));
  });

  it('tells animated GIFs, APNGs and WebPs from still ones', () => {
    // 1x1 GIFs: one frame vs two frames.
    const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0];
    const gif = (n: number) =>
      new Uint8Array([...'GIF89a'].map((c) => c.charCodeAt(0)).concat([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255], ...Array(n).fill(frame), [0x3b]));
    expect(isAnimatedImage(gif(1))).toBe(false);
    expect(isAnimatedImage(gif(2))).toBe(true);
    const chunk = (type: string, len = 0) => [0, 0, 0, len, ...[...type].map((c) => c.charCodeAt(0)), ...Array(len + 4).fill(0)];
    const png = (types: string[]) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...types.flatMap((t) => chunk(t, t === 'IHDR' ? 13 : 0))]);
    expect(isAnimatedImage(png(['IHDR', 'acTL', 'IDAT']))).toBe(true);
    expect(isAnimatedImage(png(['IHDR', 'IDAT']))).toBe(false);
    const webp = (flags: number) => new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBPVP8X'].map((c) => c.charCodeAt(0)), [10, 0, 0, 0, flags]));
    expect(isAnimatedImage(webp(0x02))).toBe(true);
    expect(isAnimatedImage(webp(0))).toBe(false);
  });
});
