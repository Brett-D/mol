import { useEffect, useState } from 'preact/hooks';
import { isValidScreenName } from '@mol/shared/names';
import { errorText, get } from '../../lib/api.ts';
import { finishReset, pendingJoin, recoverAccount, signup } from '../../state/session.ts';
import { signOnStage } from '../../state/store.ts';
import { closeKind, openWin } from '../../state/windows.ts';
import { useClose, useWin } from '../components/common.tsx';

function params() {
  const p = new URLSearchParams(location.search);
  return { invite: p.get('invite') ?? '', join: p.get('join') ?? '', reset: p.get('reset') ?? '' };
}

export function clearUrlParams() {
  if (location.search) history.replaceState(null, '', location.pathname);
}

function PasswordFields({ pw, setPw, pw2, setPw2 }: { pw: string; setPw: (s: string) => void; pw2: string; setPw2: (s: string) => void }) {
  return (
    <>
      <label class="field">
        <span>Password</span>
        <input class="input" type="password" autoComplete="new-password" value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span>Confirm password</span>
        <input class="input" type="password" autoComplete="new-password" value={pw2} onInput={(e) => setPw2((e.target as HTMLInputElement).value)} />
      </label>
    </>
  );
}

function checkPw(pw: string, pw2: string): string | null {
  if (pw.length < 8) return 'Use a password with at least 8 characters.';
  if (pw !== pw2) return 'The passwords do not match.';
  return null;
}

export function Signup() {
  const p = params();
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [invite, setInvite] = useState(p.invite);
  const [adminCode, setAdminCode] = useState('');
  const [info, setInfo] = useState<{ mode: string; allowed: boolean; adminSetup: boolean; roomName: string | null } | null>(null);
  const room = pendingJoin()?.linkId ?? '';
  const [error, setError] = useState('');
  const busy = signOnStage.value !== null;
  const close = useClose();

  useEffect(() => {
    void get(`/api/auth/signup-info?invite=${encodeURIComponent(p.invite)}&token=${encodeURIComponent(p.join)}&room=${encodeURIComponent(room)}`)
      .then(setInfo)
      .catch(() => undefined);
  }, []);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!isValidScreenName(name.trim())) return setError('Screen names are 3-16 letters, numbers or spaces and start with a letter.');
    const bad = checkPw(pw, pw2);
    if (bad) return setError(bad);
    setError('');
    try {
      const code = await signup({
        screenName: name.trim(),
        password: pw,
        invite: invite.trim(),
        signupToken: p.join,
        adminCode: adminCode.trim(),
        remember: true,
      });
      clearUrlParams();
      closeKind('signup');
      openWin('recovery-code', { code, fresh: true });
    } catch (err) {
      setError(errorText(err));
    }
  };

  const needsInvite = !p.join && !info?.allowed;
  return (
    <form class="pad scroll" style={{ height: '100%' }} onSubmit={submit}>
      {info?.roomName && (
        <p class="banner-warn" style={{ marginTop: 0 }}>
          You've been invited to the chat room <b>{info.roomName}</b>. Sign up (or sign on if you already have a screen name) to join.
        </p>
      )}
      <p style={{ marginTop: 0 }}>
        Pick a screen name and password. Your password never leaves this device; it unlocks your encryption keys.
      </p>
      <label class="field">
        <span>Screen name</span>
        <input class="input" value={name} maxLength={16} autoCapitalize="off" spellcheck={false} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </label>
      <PasswordFields pw={pw} setPw={setPw} pw2={pw2} setPw2={setPw2} />
      {needsInvite && (
        <label class="field">
          <span>Invite code</span>
          <input class="input" value={invite} onInput={(e) => setInvite((e.target as HTMLInputElement).value)} />
        </label>
      )}
      {info?.adminSetup && (
        <label class="field">
          <span>Admin setup code (first admin only)</span>
          <input class="input" value={adminCode} onInput={(e) => setAdminCode((e.target as HTMLInputElement).value)} />
        </label>
      )}
      {p.join && info && !info.allowed && <p class="err">This sign-up link is no longer active. Ask for a new one.</p>}
      <div class="stage">{error ? <span class="err">{error}</span> : signOnStage.value}</div>
      <div class="row end">
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        <button class="btn primary" type="submit" disabled={busy}>
          Sign Up
        </button>
      </div>
    </form>
  );
}

export function RecoveryCode() {
  const win = useWin();
  const close = useClose();
  const [saved, setSaved] = useState(false);
  const code: string = win.props.code;
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '8px', height: '100%' }}>
      <b>Save your recovery code</b>
      <div>
        If you forget your password, this code is the <i>only</i> way to get back in and still read your old messages. Write it down or
        save it somewhere safe. MOL can't show it again.
      </div>
      <div class="code-box">{code}</div>
      <div class="row">
        <button class="btn" onClick={() => void navigator.clipboard?.writeText(code).catch(() => undefined)}>
          Copy
        </button>
        <label class="check grow">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved((e.target as HTMLInputElement).checked)} />I saved it
        </label>
        <button class="btn primary" disabled={!saved} onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}

export function Recover() {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const close = useClose();
  const submit = async (e: Event) => {
    e.preventDefault();
    const bad = checkPw(pw, pw2);
    if (bad) return setError(bad);
    setBusy(true);
    setError('');
    try {
      const newCode = await recoverAccount(name.trim(), code, pw);
      closeKind('recover');
      openWin('recovery-code', { code: newCode });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="pad scroll" style={{ height: '100%' }} onSubmit={submit}>
      <p style={{ marginTop: 0 }}>Enter the recovery code you saved when you signed up, then choose a new password.</p>
      <label class="field">
        <span>Screen name</span>
        <input class="input" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span>Recovery code</span>
        <input class="input" value={code} placeholder="XXXX-XXXX-..." onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
      </label>
      <PasswordFields pw={pw} setPw={setPw} pw2={pw2} setPw2={setPw2} />
      <p class="muted" style={{ fontSize: '11px' }}>
        No recovery code? Ask a MOL admin for a reset link. You'll get new keys, and messages from before the reset can't be read
        anymore.
      </p>
      <div class="stage">{error && <span class="err">{error}</span>}</div>
      <div class="row end">
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        <button class="btn primary" disabled={busy}>
          Recover
        </button>
      </div>
    </form>
  );
}

export function Reset() {
  const token = params().reset;
  const [who, setWho] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void get<{ screenName: string }>(`/api/auth/reset/${encodeURIComponent(token)}`)
      .then((r) => setWho(r.screenName))
      .catch((e) => setError(errorText(e)));
  }, []);
  const submit = async (e: Event) => {
    e.preventDefault();
    const bad = checkPw(pw, pw2);
    if (bad) return setError(bad);
    setBusy(true);
    try {
      const code = await finishReset(token, pw);
      clearUrlParams();
      openWin('recovery-code', { code });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="pad scroll" style={{ height: '100%' }} onSubmit={submit}>
      {who && (
        <p style={{ marginTop: 0 }}>
          Choose a new password for <b>{who}</b>. You'll get new encryption keys, so messages from before the reset can't be read
          anymore. If you still have your recovery code, use "Forgot Password?" instead to keep your history.
        </p>
      )}
      <PasswordFields pw={pw} setPw={setPw} pw2={pw2} setPw2={setPw2} />
      <div class="stage">{error && <span class="err">{error}</span>}</div>
      <div class="row end">
        <button class="btn primary" disabled={busy || !who}>
          Set password
        </button>
      </div>
    </form>
  );
}
