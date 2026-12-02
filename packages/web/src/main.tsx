import { render } from 'preact';
import { effect } from '@preact/signals';
import { cryptoReady } from '@mol/shared/crypto';
import './styles/xp.css';
import './styles/phone.css';
import { autoLogin, capturePendingJoin, pendingJoin, resume } from './state/session.ts';
import { flushVault } from './state/vault.ts';
import { openWin } from './state/windows.ts';
import { vault } from './state/store.ts';
import { loadServerSounds, loadSoundIndex, setSoundChoices } from './lib/sounds.ts';
import { App } from './ui/App.tsx';

async function boot() {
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
  render(<App />, root);
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
  window.addEventListener('pagehide', () => void flushVault().catch(() => undefined));
}

void boot();
