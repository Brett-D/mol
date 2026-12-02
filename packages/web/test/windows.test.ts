import { describe, expect, it } from 'vitest';
import { activeWin, closeWin, focusWin, openWin } from '../src/state/windows.ts';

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

  it('keeps the recovery code above windows that open or get focused while it shows', () => {
    const rc = openWin('recovery-code');
    const room = openWin('room', { convId: 'r' }, { key: 'room:r' });
    expect(activeWin.value?.id).toBe(rc.id);
    focusWin(room.id);
    expect(activeWin.value?.id).toBe(rc.id);
    closeWin(rc.id);
    focusWin(room.id);
    expect(activeWin.value?.id).toBe(room.id);
  });
});
