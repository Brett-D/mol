import { type Mode, setMode, suggestedMode } from '../state/store.ts';

export function ModeChooser() {
  const suggested = suggestedMode();
  const card = (m: Mode, title: string, text: string, preview: preact.JSX.Element) => (
    <button class={`card ${suggested === m ? 'suggested' : ''}`} onClick={() => setMode(m)} data-mode={m}>
      {preview}
      <h2>{title}</h2>
      <p>{text}</p>
      {suggested === m && <span class="tag">Recommended for this device</span>}
    </button>
  );
  return (
    <div class="chooser">
      <header>
        <img src="/app-icons/mol-logo-256.png" alt="MOL - Max On Line" />
        <h1>Welcome to MOL</h1>
        <p>How do you want to use MOL on this device? You can switch any time from the menu.</p>
      </header>
      <div class="cards">
        {card(
          'xp',
          'Windows XP desktop',
          'A full retro desktop with a Start menu, taskbar and draggable IM windows. Best on a computer.',
          <div class="preview-xp">
            <div class="w" style={{ left: '62%', top: '12px', width: '26%', height: '100px' }} />
            <div class="w" style={{ left: '12%', top: '34px', width: '46%', height: '78px' }} />
            <div class="tb" />
          </div>,
        )}
        {card(
          'messenger',
          'MOL Messenger',
          'Just the messenger, with big touch-friendly buttons and the same XP look. Best on a phone or tablet.',
          <div class="preview-phone">
            <div class="ph">
              <i />
              <b />
              <b />
              <b />
              <u />
            </div>
          </div>,
        )}
      </div>
    </div>
  );
}
