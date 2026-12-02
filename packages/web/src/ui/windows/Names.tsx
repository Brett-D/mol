import { useState } from 'preact/hooks';
import type { Me } from '@mol/shared/protocol';
import { ApiError, errorText, put } from '../../lib/api.ts';
import { me } from '../../state/store.ts';

export function nameError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'name_cooldown') {
      const mins = Math.max(1, Math.ceil((Number(e.body.retryAt) - Date.now()) / 60000));
      return `You changed your name recently. You can change it again in ${mins} minute${mins === 1 ? '' : 's'}.`;
    }
    if (e.code === 'name_taken') return "Someone already uses that name (or it's their screen name). Try another.";
    if (e.code === 'bad_display_name') return 'Display names are 1-24 characters, with no invisible characters.';
    if (e.code === 'format_only') return 'You can only change the capitals and spaces of your screen name.';
  }
  return errorText(e);
}

/** Display name (what everyone sees) and AIM-style "Format Screen Name". */
export function NamesEditor() {
  const [display, setDisplay] = useState(me.value?.displayName ?? '');
  const [screen, setScreen] = useState(me.value?.screenName ?? '');
  const [msg, setMsg] = useState('');
  const save = async (body: { displayName?: string | null; screenName?: string }, ok: string) => {
    setMsg('');
    try {
      const r = await put<{ me: Me }>('/api/me/names', body);
      me.value = { ...me.value!, ...r.me };
      setDisplay(r.me.displayName);
      setScreen(r.me.screenName);
      setMsg(ok);
    } catch (e) {
      setMsg(nameError(e));
    }
  };
  const cur = me.value;
  return (
    <fieldset class="group names-editor">
      <legend>Names</legend>
      <label class="row" style={{ gap: '6px', alignItems: 'center' }}>
        <span style={{ width: '120px' }}>Display name:</span>
        <input class="input grow" aria-label="Display name" maxLength={24} value={display} onInput={(e) => setDisplay((e.target as HTMLInputElement).value)} />
        <button
          class="btn"
          disabled={!display.trim() || display.trim() === cur?.displayName}
          onClick={() => void save({ displayName: display }, 'Saved. Everyone now sees your new name.')}
        >
          Save
        </button>
      </label>
      {cur && cur.displayName !== cur.screenName && (
        <button class="link" onClick={() => void save({ displayName: null }, 'Everyone sees your screen name again.')}>
          Use my screen name instead
        </button>
      )}
      <label class="row" style={{ gap: '6px', alignItems: 'center', marginTop: '4px' }}>
        <span style={{ width: '120px' }}>Format screen name:</span>
        <input class="input grow" aria-label="Format screen name" maxLength={16} value={screen} onInput={(e) => setScreen((e.target as HTMLInputElement).value)} />
        <button class="btn" disabled={screen.trim() === cur?.screenName} onClick={() => void save({ screenName: screen }, 'Screen name formatted.')}>
          Save
        </button>
      </label>
      <div class="muted" style={{ fontSize: '11px' }}>
        You still sign on with your screen name ({cur?.screenName}), and Get Info always shows it. Formatting only changes capitals and
        spaces. Names can be changed once an hour.
      </div>
      {msg && <div role="status">{msg}</div>}
    </fieldset>
  );
}
