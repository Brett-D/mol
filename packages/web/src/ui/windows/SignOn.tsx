import { useEffect, useState } from 'preact/hooks';
import { errorText } from '../../lib/api.ts';
import { autoLogin, rememberedNames, resume, signOn } from '../../state/session.ts';
import { loadIdentity } from '../../lib/keystore.ts';
import { mode, setMode, signOnStage } from '../../state/store.ts';
import { openWin } from '../../state/windows.ts';
import { isPhone } from '../components/common.tsx';

export function SignOn() {
  const names = rememberedNames();
  const [name, setName] = useState(names[0] ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [auto, setAuto] = useState(autoLogin());
  const [error, setError] = useState('');
  const [savedName, setSavedName] = useState<string | null>(null);
  const busy = signOnStage.value !== null;
  const useSaved = !!savedName && savedName.toLowerCase() === name.trim().toLowerCase() && !password;

  useEffect(() => {
    void loadIdentity().then((s) => {
      setSavedName(s?.screenName ?? null);
      s?.raw.fill(0);
    });
  }, []);

  const submit = async (e?: Event) => {
    e?.preventDefault();
    if (useSaved) {
      setError('');
      signOnStage.value = 'Connecting...';
      try {
        const ok = await resume({ remember, auto });
        if (!ok) setError('Please enter your password.');
      } catch (err) {
        setError(errorText(err));
      } finally {
        signOnStage.value = null;
      }
      return;
    }
    if (!name.trim() || !password) {
      setError('Enter your screen name and password.');
      return;
    }
    setError('');
    try {
      await signOn(name.trim(), password, remember, auto);
    } catch (err) {
      setError(errorText(err));
    }
  };

  useEffect(() => {
    document.querySelector<HTMLInputElement>(name ? '#so-pw' : '#so-name')?.focus();
  }, []);

  return (
    <form class="signon" onSubmit={submit}>
      <div class={`signon-banner ${busy ? 'busy' : ''}`}>
        <img src="/app-icons/mol-logo-256.png" alt="MOL - Max On Line" />
      </div>
      <div class="signon-form">
        <label class="field">
          <span>
            <img src="/ui/addbuddy.png" width={16} height={16} alt="" />
            Screen Name
          </span>
          <input
            id="so-name"
            class="input"
            list="so-names"
            value={name}
            autoComplete="username"
            autoCapitalize="off"
            spellcheck={false}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            disabled={busy}
          />
          <datalist id="so-names">
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
        <button type="button" class="link" style={{ alignSelf: 'flex-start', fontSize: '11px' }} onClick={() => openWin('signup')}>
          Get a Screen Name
        </button>
        <label class="field" style={{ marginTop: '6px' }}>
          <span>Password</span>
          <input
            id="so-pw"
            class="input"
            type="password"
            value={password}
            autoComplete="current-password"
            placeholder={useSaved ? '••••••••  (saved)' : ''}
            onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
            disabled={busy}
          />
        </label>
        <button type="button" class="link" style={{ alignSelf: 'flex-start', fontSize: '11px' }} onClick={() => openWin('recover')}>
          Forgot Password?
        </button>
        <div class="row" style={{ marginTop: '6px', flexWrap: 'wrap', gap: '4px 12px' }}>
          <label class="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember((e.target as HTMLInputElement).checked)} />
            Save password
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={auto}
              disabled={!remember}
              onChange={(e) => setAuto((e.target as HTMLInputElement).checked)}
            />
            Auto-login
          </label>
        </div>
        <div class="stage" role="status">
          {error ? <span class="err">{error}</span> : signOnStage.value}
        </div>
        <div class="signon-foot">
          <div>
            <button
              type="button"
              class="link"
              style={{ fontSize: '11px' }}
              onClick={() => setMode(mode.value === 'xp' ? 'messenger' : 'xp')}
            >
              {isPhone() ? 'Use Windows XP desktop' : 'Use MOL Messenger (touch)'}
            </button>
            <div class="ver">Version 1.0 · end-to-end encrypted</div>
          </div>
          <button class="big-signon" type="submit" disabled={busy}>
            <img src="/app-icons/mol-icon-64.png" alt="" />
            Sign On
          </button>
        </div>
      </div>
    </form>
  );
}
