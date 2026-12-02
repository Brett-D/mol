import { describe, expect, it } from 'vitest';
import { expandAwayVars, plainToRich, richToPlain, RichSchema, SMILEY_ID_RE, SMILEYS, splitSmileys } from '../src/rich.ts';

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

  it('parses the newer smiley codes', () => {
    const ids = (t: string) => splitSmileys(t).flatMap((p) => (typeof p === 'string' ? [] : [p.smiley]));
    expect(ids('i <3 u </3 (y) (N) :-@ |-) >:) xD :3 :party: o/')).toEqual([
      'heart',
      'brokenheart',
      'thumbsup',
      'thumbsdown',
      'angry',
      'sleepy',
      'devil',
      'lol',
      'cat',
      'party',
      'wave',
    ]);
    // Longest code wins: ":-P~" is drool, not tongue followed by "~".
    expect(ids(':-P~ :-P')).toEqual(['drool', 'tongue']);
    expect(richToPlain(plainToRich('so <3 and :sun:'))).toBe('so <3 and :sun:');
  });

  it('leaves times, links, copyright signs and words alone', () => {
    for (const t of ['http://x.com/a/b', 'https://e.com/o/:3', 'meet at 3:30', 'at 8:30)', '(c) 2026', 'a<3', 'f(n) and f(y)', 'XDR', 'max_x', 'ratio 2:3', 'x:-)']) {
      expect(splitSmileys(t)).toEqual([t]);
    }
  });

  it('accepts smileys it does not know yet, and shows them as :id:', () => {
    const rich = { runs: [{ text: 'hi ' }, { smiley: 'future-1' }] };
    expect(RichSchema.safeParse(rich).success).toBe(true);
    expect(richToPlain(rich)).toBe('hi :future-1:');
    expect(RichSchema.safeParse({ runs: [{ smiley: 'Bad Id!' }] }).success).toBe(false);
    expect(RichSchema.safeParse({ runs: [{ smiley: 'x'.repeat(33) }] }).success).toBe(false);
  });

  it('has unique ids and codes', () => {
    expect(new Set(SMILEYS.map((s) => s.id)).size).toBe(SMILEYS.length);
    const codes = SMILEYS.flatMap((s) => s.codes);
    expect(new Set(codes).size).toBe(codes.length);
    for (const s of SMILEYS) expect(s.id).toMatch(SMILEY_ID_RE);
  });
});
