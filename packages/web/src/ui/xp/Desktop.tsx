import { useEffect, useState } from 'preact/hooks';
import { signOff } from '../../state/session.ts';
import { balloons, connected, me, myAway, setMode, users } from '../../state/store.ts';
import { activeWin, focusWin, minimizeWin, openWin, wins } from '../../state/windows.ts';
import { APP_ICON, BuddyIcon, ui, useOutsideClose, WinCtx } from '../components/common.tsx';
import { REGISTRY } from '../registry.tsx';
import { XPWindow } from './XPWindow.tsx';

function openMol() {
  openWin(me.value ? 'buddylist' : 'signon');
}

const DESK_ICONS = [
  { id: 'mol', label: 'MOL Instant Messenger', img: '/app-icons/mol-icon-64.png', open: openMol },
  { id: 'readme', label: 'Read Me', img: '/ui/desk-readme.png', open: () => openWin('readme') },
  { id: 'computer', label: 'My Computer', img: '/ui/desk-computer.png', open: () => openWin('computer') },
  { id: 'recycle', label: 'Recycle Bin', img: '/ui/desk-recycle.png', open: () => openWin('recycle') },
];

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  return <span title={now.toLocaleDateString()}>{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>;
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

function StartMenu({ onClose }: { onClose: () => void }) {
  const ref = useOutsideClose(true, onClose);
  const signedIn = !!me.value;
  const go = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const meUser = me.value ? users.value.get(me.value.id) : undefined;
  return (
    <div class="start-menu" ref={ref} role="menu">
      <div class="start-head">
        {meUser ? <BuddyIcon user={meUser} class="pixel" /> : <img src="/app-icons/mol-icon-64.png" alt="" />}
        {me.value?.screenName ?? 'MOL'}
      </div>
      <div class="start-cols">
        <div class="start-left">
          <button class="start-item" onClick={go(openMol)}>
            <img src="/app-icons/mol-icon-64.png" alt="" />
            <span>
              <b>MOL Instant Messenger</b>
              <small>{signedIn ? 'Buddy List' : 'Sign On'}</small>
            </span>
          </button>
          {signedIn && (
            <>
              <button class="start-item" onClick={go(() => openWin('chats'))}>
                <img src={ui('chat')} alt="" />
                <span>
                  <b>My Chats</b>
                  <small>IMs and chat rooms</small>
                </span>
              </button>
              <button class="start-item" onClick={go(() => openWin('away'))}>
                <img src={ui('away')} alt="" />
                <span>
                  <b>Away Message</b>
                  <small>{myAway.value ? 'You are away' : 'Let buddies know'}</small>
                </span>
              </button>
              <button class="start-item" onClick={go(() => openWin('profile'))}>
                <img src={ui('expressions')} alt="" />
                <span>
                  <b>Profile & Buddy Icon</b>
                </span>
              </button>
            </>
          )}
          <button class="start-item" onClick={go(() => openWin('readme'))}>
            <img src="/ui/desk-readme.png" alt="" />
            <span>
              <b>Read Me</b>
            </span>
          </button>
        </div>
        <div class="start-right">
          <button class="start-item" onClick={go(() => setMode('messenger'))}>
            <img src={APP_ICON} alt="" />
            Switch to MOL Messenger (touch)
          </button>
          <button class="start-item" onClick={go(() => openWin('computer'))}>
            <img src="/ui/desk-computer.png" alt="" />
            My Computer
          </button>
          {signedIn && (
            <button class="start-item" onClick={go(() => openWin('prefs'))}>
              <img src={ui('setup')} alt="" />
              Preferences
            </button>
          )}
          {me.value?.isAdmin && (
            <button class="start-item" onClick={go(() => openWin('admin'))}>
              <img src={ui('setup')} alt="" />
              MOL Admin
            </button>
          )}
          <button class="start-item" onClick={go(toggleFullscreen)}>
            <img src={ui('image')} alt="" />
            Full Screen
          </button>
          <button class="start-item" onClick={go(() => openWin('about'))}>
            <img src={ui('info')} alt="" />
            About MOL
          </button>
        </div>
      </div>
      <div class="start-foot">
        {signedIn && (
          <button onClick={go(() => void signOff())}>
            <span class="pwr" style={{ background: '#e8a33a' }}>
              ⎋
            </span>
            Sign Off
          </button>
        )}
      </div>
    </div>
  );
}

export function Desktop() {
  const [sel, setSel] = useState<string | null>(null);
  const [start, setStart] = useState(false);
  const active = activeWin.value;
  const status = !me.value ? '#999' : !connected.value ? '#e8261c' : myAway.value ? '#f0c000' : '#2fd12f';

  return (
    <>
      <div class="desktop" onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}>
        <div class="desk-icons">
          {DESK_ICONS.map((d) => (
            <button
              key={d.id}
              class={`desk-icon ${sel === d.id ? 'selected' : ''}`}
              data-desk={d.id}
              onClick={(e) => {
                setSel(d.id);
                if ((e as unknown as PointerEvent).pointerType === 'touch') d.open();
              }}
              onDblClick={d.open}
              onKeyDown={(e) => e.key === 'Enter' && d.open()}
            >
              <img src={d.img} alt="" draggable={false} />
              <span>{d.label}</span>
            </button>
          ))}
        </div>
        {wins.value.map((w) => {
          const def = REGISTRY[w.kind];
          const C = def.component;
          return (
            <WinCtx.Provider value={w} key={w.id}>
              <XPWindow win={w} title={def.title(w)} icon={def.icon(w)} resizable={def.resizable !== false} minimizable={def.minimizable !== false}>
                <C />
              </XPWindow>
            </WinCtx.Provider>
          );
        })}
      </div>
      <div class="taskbar">
        <button class={`start-btn ${start ? 'open' : ''}`} onClick={() => setStart(!start)} aria-label="Start">
          <img src="/app-icons/mol-icon-32.png" alt="" />
          start
        </button>
        <div class="task-buttons">
          {wins.value.map((w) => {
            const def = REGISTRY[w.kind];
            const isActive = active?.id === w.id;
            return (
              <button
                key={w.id}
                class={`task-btn ${isActive ? 'active' : ''} ${w.flash ? 'flash' : ''}`}
                title={def.title(w)}
                onClick={() => (isActive ? minimizeWin(w.id) : focusWin(w.id))}
              >
                <img src={def.icon(w)} alt="" />
                <span>{def.title(w)}</span>
              </button>
            );
          })}
        </div>
        <div class="tray">
          <button
            class="status-dot"
            style={{ '--dot': status } as Record<string, string>}
            title={me.value ? `MOL: ${connected.value ? (myAway.value ? 'Away' : 'Online') : 'Reconnecting...'}` : 'MOL: Signed off'}
            onClick={openMol}
          >
            <img src="/app-icons/mol-icon-32.png" alt="MOL status" />
          </button>
          <button title="Full screen" onClick={toggleFullscreen} style={{ color: '#fff', fontSize: '14px' }}>
            ⛶
          </button>
          <Clock />
        </div>
      </div>
      {start && <StartMenu onClose={() => setStart(false)} />}
      <div class="balloons">
        {balloons.value.map((b) => (
          <div
            class="balloon"
            key={b.id}
            onClick={() => {
              b.onClick?.();
              balloons.value = balloons.value.filter((x) => x.id !== b.id);
            }}
          >
            <b>
              <img src="/app-icons/mol-icon-32.png" alt="" />
              {b.title}
            </b>
            {b.text}
            <button
              class="x"
              aria-label="Close"
              onClick={(e) => {
                e.stopPropagation();
                balloons.value = balloons.value.filter((x) => x.id !== b.id);
              }}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
