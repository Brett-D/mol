import { useEffect, useState } from 'preact/hooks';
import { errorText, post } from '../../lib/api.ts';
import { installPrompt, isStandalone, notifyState, type NotifyState, platform, promptInstall } from '../../lib/install.ts';
import { enablePush } from '../../state/session.ts';

/** Simple drawings of the iPhone Share and "Add to Home Screen" buttons, for the install steps. */
const ShareIcon = () => (
  <svg class="howto-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 9H5v12h14V9h-2" fill="none" stroke="#1a73e8" stroke-width="1.8" />
    <path d="M12 15V3M8 7l4-4 4 4" fill="none" stroke="#1a73e8" stroke-width="1.8" />
  </svg>
);
const AddIcon = () => (
  <svg class="howto-icon" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="#333" stroke-width="1.8" />
    <path d="M12 8v8M8 12h8" stroke="#333" stroke-width="1.8" />
  </svg>
);

/** "Install MOL & turn on notifications": walks people through it on iPhone, Android and desktop. */
export function NotifyHelper() {
  const [state, setState] = useState<NotifyState | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const plat = platform();
  const refresh = () => void notifyState().then(setState).catch(() => setState('unsupported'));
  useEffect(refresh, []);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg('');
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const turnOn = () =>
    run(async () => ((await enablePush()) ? 'Notifications are on for this device.' : 'Notifications were not allowed.'));
  const test = () =>
    run(async () => {
      const { sent } = await post<{ sent: number }>('/api/push/test');
      return sent ? 'Test sent. It should pop up in a few seconds.' : 'This account has no devices with notifications on yet.';
    });

  return (
    <div class="notify-helper" data-state={state ?? 'loading'}>
      {!isStandalone() && plat === 'ios' && (
        <div class="howto">
          <b>1. Add MOL to your Home Screen</b> (iPhone notifications only work from there, on iOS 16.4 or newer):
          <ol>
            <li>
              Open this page in <b>Safari</b> and tap <ShareIcon /> <b>Share</b> at the bottom.
            </li>
            <li>
              Scroll down and tap <AddIcon /> <b>Add to Home Screen</b>, then <b>Add</b>.
            </li>
            <li>Open MOL from the new icon on your Home Screen and come back here.</li>
          </ol>
        </div>
      )}
      {!isStandalone() && plat !== 'ios' && (
        <div class="howto">
          {installPrompt.value ? (
            <button class="btn" onClick={() => void promptInstall().then(refresh)}>
              Install MOL
            </button>
          ) : plat === 'android' ? (
            <span>
              To install MOL, open the browser menu <b>⋮</b> and tap <b>Install app</b> or <b>Add to Home screen</b>.
            </span>
          ) : (
            <span>You can install MOL from the install icon in your browser's address bar.</span>
          )}
        </div>
      )}
      {state === 'needs-install' && <div class="muted">After that, the button to turn on notifications appears here.</div>}
      {state === 'unsupported' && <div class="muted">This browser can't show MOL notifications.</div>}
      {state === 'denied' && (
        <div class="howto">
          Notifications are blocked for MOL.{' '}
          {plat === 'ios'
            ? 'Open Settings → Notifications → MOL and turn on Allow Notifications.'
            : plat === 'android'
              ? 'Long-press the MOL icon → App info → Notifications (or in Chrome: ⋮ → Settings → Site settings → Notifications) and allow them.'
              : 'Click the lock icon next to the address and allow Notifications.'}
        </div>
      )}
      <div class="row" style={{ gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
        {(state === 'off' || state === 'denied') && (
          <button class="btn" disabled={busy} onClick={() => void turnOn()}>
            Turn on notifications
          </button>
        )}
        {state === 'on' && <span class="vis shared">Notifications are on</span>}
        <button class="btn" disabled={busy} onClick={() => void test()}>
          Send test notification
        </button>
      </div>
      <div class="muted" style={{ fontSize: '11px', marginTop: '4px' }}>
        {msg || "Notifications only say you have a new message. They never include what it says, and they don't come while MOL is on screen."}
      </div>
    </div>
  );
}
