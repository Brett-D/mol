import { describe, expect, it } from 'vitest';
import { activeWin, closeWin, openWin } from '../src/state/windows.ts';

describe('window stacking', () => {
  it('opens background windows under the active one, even after the top window closed', () => {
    const list = openWin('buddylist');
    const im = openWin('im', { convId: 'a' }, { key: 'im:a' });
    closeWin(im.id);
    expect(activeWin.value?.id).toBe(list.id);
    const bg = openWin('im', { convId: 'b' }, { key: 'im:b', focus: false, flash: true });
    expect(activeWin.value?.id).toBe(list.id);
    expect(bg.flash).toBe(true);
  });
});
