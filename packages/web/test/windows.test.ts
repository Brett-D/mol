import { describe, expect, it } from 'vitest';
import { activeWin, closeWin, focusWin, openWin, phoneTopWin, toggleMax } from '../src/state/windows.ts';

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
    toggleMax(room.id);
    expect(activeWin.value?.id).toBe(rc.id);
    closeWin(rc.id);
    focusWin(room.id);
    expect(activeWin.value?.id).toBe(room.id);
  });

  it('on phones, the screen in front is the newest non-tab window (a covered game loses the keyboard)', () => {
    const game = openWin('game', { game: 'calculator' }, { key: 'game:calculator' });
    expect(phoneTopWin.value?.id).toBe(game.id);
    const im = openWin('im', { convId: 'x' }, { key: 'im:x' });
    focusWin(openWin('buddylist').id);
    expect(phoneTopWin.value?.id).toBe(im.id);
    closeWin(im.id);
    expect(phoneTopWin.value?.id).toBe(game.id);
  });
});
