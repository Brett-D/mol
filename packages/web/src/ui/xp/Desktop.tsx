import { useEffect, useState } from 'preact/hooks';
import { setAway } from '../../state/chat.ts';
import { signOff } from '../../state/session.ts';
import { balloons, connected, me, myAway, setMode, users } from '../../state/store.ts';
import { undoWallpaper, voteWallpaper, wallLook, wallpaperError, wallpaperStyle, wallToast, loadWallpaper } from '../../state/wallpaper.ts';
import { activeWin, closeWin, focusWin, minimizeWin, openWin, toggleMax, type Win, wins } from '../../state/windows.ts';
import { ActionMenu, APP_ICON, BuddyIcon, type MenuItem, ui, useLongPress, useOutsideClose, WinCtx } from '../components/common.tsx';
import { isResizable, REGISTRY } from '../registry.tsx';
import { GAMES_ICON } from '../games/catalog.ts';
import { XPWindow } from './XPWindow.tsx';

function openMol() {
  openWin(me.value ? 'buddylist' : 'signon');
}

interface DeskIconDef {
  id: string;
  label: string;
  img: string;
  open: () => void;
  about: string;
}

const DESK_ICONS: DeskIconDef[] = [
  { id: 'mol', label: 'MOL Instant Messenger', img: '/app-icons/mol-icon-64.png', open: openMol, about: 'Shortcut to MOL Instant Messenger (Max On Line).' },
  { id: 'readme', label: 'Read Me', img: '/ui/desk-readme.png', open: () => openWin('readme'), about: 'Text Document. How MOL works and keeps your chats private.' },
  { id: 'computer', label: 'My Computer', img: '/ui/desk-computer.png', open: () => openWin('computer'), about: 'System Folder. Your MOL connection and storage.' },
  { id: 'games', label: 'Games', img: GAMES_ICON, open: () => openWin('games'), about: 'Folder. Games you can play on MOL.' },
  { id: 'recycle', label: 'Recycle Bin', img: '/ui/desk-recycle.png', open: () => openWin('recycle'), about: 'System Folder. Deleted items (it is always empty on MOL).' },
];

const LABELS_KEY = 'mol.deskLabels';
const ORDER_KEY = 'mol.deskOrder';
function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

type Ctx = { x: number; y: number; title?: string; items: MenuItem[] } | null;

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
        {me.value?.displayName ?? 'MOL'}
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
              <button class="start-item" onClick={go(() => openWin('uploads'))}>
                <img src={ui('image')} alt="" />
                <span>
                  <b>My Uploads</b>
                  <small>Share or hide your icons, pictures, sounds</small>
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
          <button class="start-item" onClick={go(() => openWin('games'))}>
            <img src={GAMES_ICON} alt="" />
            <span>
              <b>Games</b>
              <small>Mine Hunt, Patience, MOL Ski...</small>
            </span>
          </button>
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
          <button class="start-item" onClick={go(() => openWin('display'))}>
            <img src={ui('image')} alt="" />
            Display Properties
          </button>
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

function DeskIcon({
  d,
  label,
  selected,
  renaming,
  onSelect,
  onMenu,
  onRenamed,
}: {
  d: DeskIconDef;
  label: string;
  selected: boolean;
  renaming: boolean;
  onSelect: () => void;
  onMenu: (x: number, y: number) => void;
  onRenamed: (label: string | null) => void;
}) {
  const lp = useLongPress(onMenu);
  return (
    <button
      class={`desk-icon ${selected ? 'selected' : ''}`}
      data-desk={d.id}
      {...lp}
      onClick={(e) => {
        if (lp.wasLong()) return;
        onSelect();
        if ((e as unknown as PointerEvent).pointerType === 'touch') d.open();
      }}
      onDblClick={() => !renaming && d.open()}
      onKeyDown={(e) => {
        if (renaming) return;
        if (e.key === 'Enter') d.open();
        if (e.key === 'F2') onMenu(-1, -1);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onSelect();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <img src={d.img} alt="" draggable={false} />
      {renaming ? (
        <input
          class="desk-rename"
          aria-label="Rename"
          defaultValue={label}
          maxLength={40}
          ref={(el) => {
            if (el) setTimeout(() => (el.focus(), el.select()), 0);
          }}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') onRenamed((e.target as HTMLInputElement).value);
            if (e.key === 'Escape') onRenamed(null);
          }}
          onBlur={(e) => onRenamed((e.target as HTMLInputElement).value)}
        />
      ) : (
        <span>{label}</span>
      )}
    </button>
  );
}

function TaskButton({ w, active, onMenu }: { w: Win; active: boolean; onMenu: (x: number, y: number) => void }) {
  const def = REGISTRY[w.kind];
  const lp = useLongPress(onMenu);
  return (
    <button
      class={`task-btn ${active ? 'active' : ''} ${w.flash ? 'flash' : ''}`}
      title={def.title(w)}
      {...lp}
      onClick={() => !lp.wasLong() && (active ? minimizeWin(w.id) : focusWin(w.id))}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <img src={def.icon(w)} alt="" />
      <span>{def.title(w)}</span>
    </button>
  );
}

function WallToast() {
  const t = wallToast.value;
  const [err, setErr] = useState('');
  useEffect(() => setErr(''), [t?.id]);
  if (!t || !me.value) return null;
  const run = (fn: () => Promise<void>) =>
    void fn()
      .then(() => (wallToast.value = null))
      .catch((e) => setErr(wallpaperError(e)));
  return (
    <div class="balloon wall-toast" role="status">
      <b>
        <img src={ui('image')} alt="" />
        Wallpaper
      </b>
      {t.text}
      {err && <div class="muted">{err}</div>}
      <div class="row" style={{ gap: '4px', marginTop: '4px' }}>
        {t.undo && (
          <button class="btn" onClick={() => run(undoWallpaper)}>
            Undo
          </button>
        )}
        {t.vote && (
          <button class="btn" title="Enough thumbs-downs change it back" onClick={() => run(voteWallpaper)}>
            👎
          </button>
        )}
        <button class="btn" onClick={() => openWin('display')}>
          History...
        </button>
      </div>
      <button class="x" aria-label="Close" onClick={() => (wallToast.value = null)}>
        ✕
      </button>
    </div>
  );
}

export function Desktop() {
  const [sel, setSel] = useState<string | null>(null);
  const [start, setStart] = useState(false);
  const [ctx, setCtx] = useState<Ctx>(null);
  const [labels, setLabels] = useState<Record<string, string>>(() => readJson(LABELS_KEY, {}));
  const [order, setOrder] = useState<string[]>(() => readJson(ORDER_KEY, []));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const active = activeWin.value;
  const status = !me.value ? '#999' : !connected.value ? '#e8261c' : myAway.value ? '#f0c000' : '#2fd12f';
  const signedIn = !!me.value;
  const label = (d: DeskIconDef) => labels[d.id] || d.label;
  const icons = [...DESK_ICONS].sort((a, b) => {
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  const at = (x: number, y: number) => (x < 0 ? { x: 120, y: 120 } : { x, y });

  const desktopMenu = (x: number, y: number) =>
    setCtx({
      ...at(x, y),
      items: [
        {
          label: 'Arrange Icons by Name',
          onClick: () => {
            const next = [...DESK_ICONS].sort((a, b) => label(a).localeCompare(label(b))).map((d) => d.id);
            setOrder(next);
            writeJson(ORDER_KEY, next);
          },
        },
        {
          label: 'Refresh',
          onClick: () => {
            setNonce((n) => n + 1);
            if (signedIn) void loadWallpaper().catch(() => undefined);
          },
        },
        { sep: true },
        {
          label: 'New',
          disabled: !signedIn,
          items: [
            { label: 'Instant Message...', onClick: () => openWin('buddylist') },
            { label: 'Buddy...', onClick: () => openWin('addbuddy') },
            { label: 'Chat Room...', onClick: () => openWin('newroom') },
            { label: 'Away Message...', onClick: () => openWin('away') },
          ],
        },
        { sep: true },
        { label: 'Properties', onClick: () => openWin('display') },
      ],
    });

  const iconMenu = (d: DeskIconDef) => (x: number, y: number) => {
    if (x < 0) return setRenaming(d.id);
    setCtx({
      ...at(x, y),
      title: label(d),
      items: [
        { label: 'Open', onClick: d.open },
        { sep: true },
        { label: 'Rename', onClick: () => setRenaming(d.id) },
        { label: 'Properties', onClick: () => openWin('alert', { title: `${label(d)} Properties`, text: d.about }, { key: `alert:props:${d.id}` }) },
      ],
    });
  };

  const taskMenu = (w: Win) => (x: number, y: number) =>
    setCtx({
      ...at(x, y),
      title: REGISTRY[w.kind].title(w),
      items: [
        { label: 'Restore', disabled: !w.min && !w.max, onClick: () => (w.max ? toggleMax(w.id) : focusWin(w.id)) },
        { label: 'Minimize', disabled: w.min || REGISTRY[w.kind].minimizable === false, onClick: () => minimizeWin(w.id) },
        { label: 'Maximize', disabled: w.max || !isResizable(w), onClick: () => toggleMax(w.id) },
        { sep: true },
        { label: 'Close', onClick: () => closeWin(w.id) },
      ],
    });

  const trayMenu = (x: number, y: number) =>
    setCtx({
      x,
      y: y - 120,
      title: 'MOL',
      items: signedIn
        ? [
            { label: 'Open Buddy List', onClick: () => openWin('buddylist') },
            myAway.value ? { label: "I'm Back", onClick: () => setAway(null) } : { label: 'Away...', onClick: () => openWin('away') },
            { sep: true },
            { label: 'Sign Off', onClick: () => void signOff() },
          ]
        : [{ label: 'Sign On...', onClick: () => openWin('signon') }],
    });
  const trayLp = useLongPress(trayMenu);
  const deskLp = useLongPress((x, y) => desktopMenu(x, y));

  const onRenamed = (id: string) => (v: string | null) => {
    setRenaming(null);
    if (v === null) return;
    const next = { ...labels };
    const def = DESK_ICONS.find((d) => d.id === id)!;
    if (!v.trim() || v.trim() === def.label) delete next[id];
    else next[id] = v.trim();
    setLabels(next);
    writeJson(LABELS_KEY, next);
  };

  return (
    <>
      <div
        class="desktop"
        key={`desk-${nonce}`}
        style={wallpaperStyle(wallLook.value)}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('desk-icons')) return;
          setSel(null);
          deskLp.onPointerDown(e as unknown as PointerEvent);
        }}
        onPointerUp={deskLp.onPointerUp}
        onPointerCancel={deskLp.onPointerCancel}
        onPointerMove={deskLp.onPointerMove as (e: unknown) => void}
        onContextMenu={(e) => {
          const el = e.target as HTMLElement;
          if (el !== e.currentTarget && !el.classList.contains('desk-icons')) return;
          e.preventDefault();
          desktopMenu(e.clientX, e.clientY);
        }}
      >
        <div class="desk-icons">
          {icons.map((d) => (
            <DeskIcon
              key={d.id}
              d={d}
              label={label(d)}
              selected={sel === d.id}
              renaming={renaming === d.id}
              onSelect={() => setSel(d.id)}
              onMenu={iconMenu(d)}
              onRenamed={onRenamed(d.id)}
            />
          ))}
        </div>
        {wins.value.map((w) => {
          const def = REGISTRY[w.kind];
          const C = def.component;
          return (
            <WinCtx.Provider value={w} key={w.id}>
              <XPWindow win={w} title={def.title(w)} icon={def.icon(w)} resizable={isResizable(w)} minimizable={def.minimizable !== false}>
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
          {wins.value.map((w) => (
            <TaskButton key={w.id} w={w} active={active?.id === w.id} onMenu={taskMenu(w)} />
          ))}
        </div>
        <div class="tray">
          <button
            class="status-dot"
            style={{ '--dot': status } as Record<string, string>}
            title={me.value ? `MOL: ${connected.value ? (myAway.value ? 'Away' : 'Online') : 'Reconnecting...'}` : 'MOL: Signed off'}
            {...trayLp}
            onClick={() => !trayLp.wasLong() && openMol()}
            onContextMenu={(e) => {
              e.preventDefault();
              trayMenu(e.clientX, e.clientY);
            }}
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
      {ctx && <ActionMenu at={{ x: ctx.x, y: Math.max(4, ctx.y) }} title={ctx.title} items={ctx.items} onClose={() => setCtx(null)} />}
      <div class="balloons">
        <WallToast />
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