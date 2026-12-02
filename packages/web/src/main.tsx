import { render } from 'preact';
import { cryptoReady } from '@mol/shared/crypto';
import './styles/xp.css';
import './styles/phone.css';
import { autoLogin, capturePendingJoin, pendingJoin, resume } from './state/session.ts';
import { flushVault } from './state/vault.ts';
import { openWin } from './state/windows.ts';
import { App } from './ui/App.tsx';

async function boot() {
  const root = document.getElementById('app')!;
  await cryptoReady();
  capturePendingJoin();
  const q = new URLSearchParams(location.search);
  let resumed = false;
  if (!q.get('reset') && autoLogin()) resumed = await resume();
  if (!resumed) {
    if (q.get('reset')) openWin('reset');
    else {
      openWin('signon');
      if (q.get('invite') || q.get('join') || pendingJoin()) openWin('signup');
    }
  }
  render(<App />, root);
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
  window.addEventListener('pagehide', () => void flushVault().catch(() => undefined));
}

void boot();
