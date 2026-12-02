import { describe, expect, it } from 'vitest';
import { resolveSoundSrcs } from '../src/lib/sounds.ts';

describe('sound resolution', () => {
  const builtIn = new Set(['door-open', 'im-receive']);
  const defaults = { 'door-open': { name: 'Creak', version: 3 }, welcome: { name: 'Hi all', version: 1 } };

  it("uses your own choice first, then the admin's server default, then the built-in sound", () => {
    expect(resolveSoundSrcs('door-open', { choice: 'abc12345', defaults, builtIn, ext: 'mp3' })).toEqual([
      '/api/library/abc12345/data',
      '/api/sounds/defaults/door-open?v=3',
      '/sounds/door-open.mp3',
    ]);
    expect(resolveSoundSrcs('door-open', { defaults, builtIn, ext: 'mp3' })[0]).toBe('/api/sounds/defaults/door-open?v=3');
    expect(resolveSoundSrcs('im-receive', { defaults, builtIn, ext: 'mp3' })).toEqual(['/sounds/im-receive.mp3']);
  });

  it('fills voice slots that have no built-in sound from the server default, or leaves them silent', () => {
    expect(resolveSoundSrcs('welcome', { defaults, builtIn, ext: 'mp3' })).toEqual(['/api/sounds/defaults/welcome?v=1']);
    expect(resolveSoundSrcs('goodbye', { defaults, builtIn, ext: 'mp3' })).toEqual([]);
  });
});
