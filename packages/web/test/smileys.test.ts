import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SMILEYS } from '@mol/shared/rich';
import { EMOJI_GROUPS, loadEmoji, searchEmoji } from '../src/ui/components/emoji.ts';

describe('smileys and emoji', () => {
  it('has an animated picture for every smiley', () => {
    for (const s of SMILEYS) {
      const url = new URL(`../public/smileys/${s.id}.png`, import.meta.url);
      expect(existsSync(url), s.id).toBe(true);
      const png = readFileSync(url);
      expect(png.subarray(1, 4).toString(), s.id).toBe('PNG');
      expect(png.includes('acTL'), `${s.id} is animated`).toBe(true);
    }
  });

  it('loads the emoji list and finds emoji by name', async () => {
    const list = await loadEmoji();
    expect(list.length).toBeGreaterThan(1500);
    expect(new Set(list.map((e) => e.g)).size).toBe(EMOJI_GROUPS.length);
    expect(searchEmoji(list, 'pizza')[0].e).toBe('🍕');
    // "#️⃣" starts with '#' like a category header; it and everything after it must still load.
    expect(list.some((e) => e.n === 'keycap: #')).toBe(true);
    expect(list.some((e) => e.n === 'red circle' && EMOJI_GROUPS[e.g].name === 'Symbols')).toBe(true);
    expect(searchEmoji(list, 'red heart')[0].e).toBe('❤️');
    // No skin-tone variants.
    expect(list.some((e) => /[\u{1F3FB}-\u{1F3FF}]/u.test(e.e))).toBe(false);
    expect(searchEmoji(list, '')).toEqual([]);
  });
});
