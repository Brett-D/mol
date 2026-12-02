import { render } from 'preact';
import { effect } from '@preact/signals';
import { cryptoReady } from '@mol/shared/crypto';
import './styles/xp.css';
import './styles/phone.css';
import './styles/themes.css';
import { initTheme } from './lib/theme.ts';
import { autoLogin, capturePendingJoin, pendingJoin, resume } from './state/session.ts';
import { flushVault } from './state/vault.ts';
import { openWin } from './state/windows.ts';
import { conversations, vault } from './state/store.ts';
import { openConversation } from './state/chat.ts';
import { captureInstallPrompt } from './lib/install.ts';
import { loadServerSounds, loadSoundIndex, setSoundChoices } from './lib/sounds.ts';
import { App } from './ui/App.tsx';

async function boot() {
  captureInstallPrompt();
  const root = document.getElementById('app')!;
  await Promise.all([cryptoReady(), loadSoundIndex(), loadServerSounds()]);
  effect(() => setSoundChoices(vault.value.prefs.soundChoice));
  capturePendingJoin();
  const q = new URLSearchParams(location.search);
  let resumed = false;
  let failure = '';
  if (!q.get('reset') && autoLogin()) resumed = await resume().catch((e: Error) => ((failure = e.message), false));
  if (!resumed) {
    if (q.get('reset')) openWin('reset');
    else {
      openWin('signon');
      if (q.get('invite') || q.get('join') || pendingJoin()) openWin('signup');
      if (failure) openWin('alert', { title: 'MOL', text: failure }, { key: 'alert:boot' });
    }
  }
  const openConv = q.get('conv');
  if (openConv) {
    // Opens now if we're signed on, otherwise right after signing on.
    openConversation(openConv);
    history.replaceState(null, '', '/');
  }
  render(<App />, root);
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.t === 'open-conv' && typeof e.data.convId === 'string') openConversation(e.data.convId);
  });
  // App icon badge: number of chats with unread messages (Android Chrome, installed iPhone app, desktop PWAs).
  effect(() => {
    const n = [...conversations.value.values()].filter((c) => c.lastSeq > c.lastRead).length;
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    void (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => undefined);
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
  // Save pending buddy-list/preference edits as soon as the page is hidden (closing, switching apps), not only on unload.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flushVault().catch(() => undefined));
  window.addEventListener('pagehide', () => void flushVault().catch(() => undefined));
}

// Before anything renders (the CSP allows no inline scripts, so this is the earliest place).
initTheme(() => vault.value.prefs);

void boot();
