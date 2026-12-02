import { describe, expect, it } from 'vitest';
import { expandAwayVars, plainToRich, richToPlain, RichSchema, splitSmileys } from '../src/rich.ts';

describe('rich text', () => {
  it('inserts the recipient name literally in away messages', () => {
    const out = expandAwayVars({ runs: [{ text: 'Sorry %n, back at %t' }] }, '$& %t', new Date(2026, 0, 1, 9, 30));
    expect(out.runs[0].text).toMatch(/^Sorry \$& %t, back at 9:30/);
  });

  it('turns smiley codes into smiley runs only at word boundaries', () => {
    expect(splitSmileys('hi :-) there')).toEqual(['hi ', { smiley: 'smile' }, ' there']);
    expect(splitSmileys(':D')).toEqual([{ smiley: 'laugh' }]);
    expect(splitSmileys('http://x.com')).toEqual(['http://x.com']);
    expect(splitSmileys('a:)')).toEqual(['a:)']);
    expect(richToPlain(plainToRich('ok ;) bye'))).toBe('ok ;-) bye');
  });

  it('rejects unsafe links and malformed colors', () => {
    expect(RichSchema.safeParse({ runs: [{ text: 'x', href: 'javascript:alert(1)' }] }).success).toBe(false);
    expect(RichSchema.safeParse({ runs: [{ text: 'x', color: 'red;background:url(x)' }] }).success).toBe(false);
    expect(RichSchema.safeParse({ runs: [{ text: 'x', href: 'https://ok.com', color: '#ff0000' }] }).success).toBe(true);
    expect(RichSchema.safeParse({ runs: [{ text: 'x', smiley: 'smile' }] }).success).toBe(false);
  });

  it('expands away message variables', () => {
    const r = expandAwayVars(plainToRich('Sorry %n, back at %t'), 'Bob', new Date(2026, 0, 1, 15, 5));
    expect(richToPlain(r)).toMatch(/^Sorry Bob, back at 3:05/);
  });
});
