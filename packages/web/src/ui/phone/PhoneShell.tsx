import { useEffect, useRef, useState } from 'preact/hooks';
import { signOff } from '../../state/session.ts';
import { balloons, conversations, invites, me, myAway, setMode, users } from '../../state/store.ts';
import { closeWin, openWin, type Win, wins } from '../../state/windows.ts';
import { unreadCount } from '../../state/chat.ts';
import { APP_ICON, BuddyIcon, ui, WinCtx } from '../components/common.tsx';
import { REGISTRY } from '../registry.tsx';
import { GAMES_ICON } from '../games/catalog.ts';
import { openPeopleMenu, openRoomMenu } from '../windows/Conversation.tsx';
import { BuddyList } from '../windows/BuddyList.tsx';
import { AwayWindow } from '../windows/Dialogs.tsx';
import { Chats } from '../windows/Flavor.tsx';

type Tab = 'buddies' | 'chats' | 'away' | 'me';

const fakeWin = (kind: Win['kind']): Win => ({
  id: `root-${kind}`,
  kind,
  key: `root-${kind}`,
  props: {},
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  z: 0,
  min: false,
  max: false,
  flash: false,
});

function MeScreen() {
  const u = me.value ? users.value.get(me.value.id) : undefined;
  return (
    <div class="ph-me grow">
      <div class="who">
        <BuddyIcon user={u} class="pixel" />
        <div>
          <b>{me.value?.displayName}</b>
          <div class="muted">{myAway.value ? 'Away' : 'Online'} · warning {me.value?.warning ?? 0}%</div>
        </div>
      </div>
      <div class="card">
        <button onClick={() => openWin('profile')}>
          <img src={ui('expressions')} alt="" />
          Profile, display name & buddy icon
        </button>
        <button onClick={() => openWin('profile', { tab: 'icon' })}>
          <img src={ui('expressions')} alt="" />
          Buddy icon (Expressions)
        </button>
        <button onClick={() => openWin('away')}>
          <img src={ui('away')} alt="" />
          Away message
        </button>
        <button onClick={() => openWin('prefs')}>
          <img src={ui('setup')} alt="" />
          Settings
        </button>
        <button onClick={() => openWin('prefs', { tab: 'sounds' })}>
          <img src={ui('setup')} alt="" />
          Sounds
        </button>
        <button onClick={() => openWin('prefs', { tab: 'appearance' })}>
          <img src={ui('image')} alt="" />
          Appearance (light or dark)
        </button>
        <button onClick={() => openWin('games')}>
          <img src={GAMES_ICON} alt="" />
          Games
        </button>
        <button onClick={() => openWin('notify')}>
          <img src={APP_ICON} alt="" />
          Install MOL & notifications
        </button>
        <button onClick={() => openWin('uploads')}>
          <img src={ui('image')} alt="" />
          My uploads (share or hide)
        </button>
        <button onClick={() => openWin('prefs', { tab: 'privacy' })}>
          <img src={ui('block')} alt="" />
          Blocked people
        </button>
        <button onClick={() => openWin('password')}>
          <img src={ui('setup')} alt="" />
          Change password
        </button>
        {me.value?.isAdmin && (
          <button onClick={() => openWin('admin')}>
            <img src={ui('setup')} alt="" />
            MOL Admin
          </button>
        )}
      </div>
      <div class="card">
        <button onClick={() => openWin('addbuddy')}>
          <img src={ui('addbuddy')} alt="" />
          Add a buddy
        </button>
        <button onClick={() => openWin('newroom')}>
          <img src={ui('chat')} alt="" />
          Start a chat room
        </button>
      </div>
      <div class="card">
        <button onClick={() => setMode('xp')}>
          <img src="/ui/desk-computer.png" alt="" />
          Switch to Windows XP desktop
        </button>
        <button onClick={() => openWin('readme')}>
          <img src="/ui/desk-readme.png" alt="" />
          Read Me
        </button>
        <button onClick={() => openWin('about')}>
          <img src={ui('info')} alt="" />
          About MOL
        </button>
      </div>
      <div class="card">
        <button onClick={() => void signOff()} style={{ color: 'var(--signoff, #c00)' }}>
          <img src={ui('block')} alt="" />
          Sign Off
        </button>
      </div>
    </div>
  );
}

const BackIcon = (
  <svg viewBox="0 0 20 20">
    <path d="M12.5 3 L5.5 10 L12.5 17 L14.5 15 L9.5 10 L14.5 5 Z" />
  </svg>
);

export function PhoneShell() {
  const [tab, setTab] = useState<Tab>('buddies');
  const signedIn = !!me.value;
  const swipe = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    // Follow the visible area: when the keyboard opens, phones shrink it and (iOS especially) also scroll
    // the page under it. Pin the app to what's actually visible so the chat and the message box stay on screen.
    const root = document.documentElement;
    let fullH = vv.height;
    const set = () => {
      fullH = Math.max(fullH, vv.height);
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
      root.classList.toggle('kb-open', typing && vv.height < fullH - 120);
      root.style.setProperty('--vvh', `${vv.height}px`);
      root.style.setProperty('--vvt', `${Math.max(0, vv.offsetTop)}px`);
    };
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    // The page itself never needs to scroll; undo any scroll the browser does to show the focused field.
    const unscroll = () => setTimeout(() => (window.scrollY || window.scrollX) && window.scrollTo(0, 0), 50);
    window.addEventListener('focusin', unscroll);
    window.addEventListener('focusout', set);
    root.classList.add('phone-mode');
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      window.removeEventListener('focusin', unscroll);
      window.removeEventListener('focusout', set);
      root.classList.remove('kb-open');
      root.classList.remove('phone-mode');
    };
  }, []);

  // Screens stacked over the tabs: every open window except the Buddy List (which is a tab).
  const stack = wins.value.filter((w) => !w.min && w.kind !== 'buddylist' && w.kind !== 'chats').sort((a, b) => a.z - b.z);
  const top = stack[stack.length - 1];

  const header = (w: Win | null, title: string, sub?: string) => {
    const def = w ? REGISTRY[w.kind] : null;
    const canBack = !!w && (signedIn || w.kind !== 'signon');
    const conv = w && (w.kind === 'im' || w.kind === 'room') ? conversations.value.get(w.props.convId) : undefined;
    const other = conv?.type === 'im' ? users.value.get(conv.members.find((m) => m !== me.value?.id) ?? '') : undefined;
    return (
      <div class="ph-bar">
        {canBack && (
          <button class="ph-icon-btn" aria-label="Back" onClick={() => closeWin(w!.id)}>
            {BackIcon}
          </button>
        )}
        <div class="title">
          {other ? <BuddyIcon user={other} class="pixel" /> : !canBack && <img src="/app-icons/mol-icon-64.png" alt="" />}
          <div style={{ minWidth: 0 }}>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
            {other && <small>{other.presence.online ? (other.presence.away ? 'Away' : 'Online') : 'Offline'}</small>}
            {sub && <small>{sub}</small>}
          </div>
        </div>
        {w?.kind === 'im' && (
          <button class="ph-icon-btn" aria-label="People" onClick={(e) => openPeopleMenu?.(e.clientX, e.clientY)}>
            ⋯
          </button>
        )}
        {w?.kind === 'room' && conv && (
          <button class="ph-icon-btn" aria-label="Room options" onClick={(e) => openRoomMenu(conv.id, e.clientX, e.clientY)}>
            ⋯
          </button>
        )}
        {!w && def === null && null}
      </div>
    );
  };

  // Passive native listeners: a non-passive touch handler on the root makes every scroll wait for the
  // page's JavaScript, so lists and chats feel stuck on real phones while MOL is busy.
  const rootRef = useRef<HTMLDivElement>(null);
  const handlers = useRef({ start: (_e: TouchEvent) => {}, end: (_e: TouchEvent) => {} });
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const start = (e: TouchEvent) => handlers.current.start(e);
    const end = (e: TouchEvent) => handlers.current.end(e);
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchend', end);
    };
  }, []);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    swipe.current = t.clientX < 28 && top ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || !top) return;
    const t = e.changedTouches[0];
    if (t.clientX - s.x > 80 && Math.abs(t.clientY - s.y) < 60 && (signedIn || top.kind !== 'signon')) closeWin(top.id);
  };
  handlers.current = { start: onTouchStart, end: onTouchEnd };

  const unread = [...conversations.value.values()].filter((c) => unreadCount(c) > 0).length + invites.value.length;

  const roots: Record<Tab, { title: string; el: preact.JSX.Element; kind: Win['kind'] }> = {
    buddies: { title: 'Buddies', el: <BuddyList />, kind: 'buddylist' },
    chats: { title: 'Chats', el: <Chats />, kind: 'chats' },
    away: { title: 'Away Message', el: <AwayWindow />, kind: 'away' },
    me: { title: me.value?.displayName ?? 'Me', el: <MeScreen />, kind: 'about' },
  };

  return (
    <div class="phone" ref={rootRef}>
      {signedIn ? (
        <>
          {!top && header(null, roots[tab].title)}
          <div class="ph-content">
            {!top && (
              <WinCtx.Provider value={fakeWin(roots[tab].kind)}>
                <div class="ph-screen" style={{ animation: 'none' }} key={tab}>
                  {roots[tab].el}
                </div>
              </WinCtx.Provider>
            )}
            {/* Games under the top screen (or minimized) stay mounted but hidden, so an incoming chat doesn't end them. */}
            {[...wins.value.filter((w) => w.kind === 'game' && w !== top), ...(top ? [top] : [])].map((w) => (
              <div class="ph-screen" key={w.id} style={w === top ? { zIndex: 2 } : { display: 'none' }} aria-hidden={w === top ? undefined : true}>
                {header(w, (REGISTRY[w.kind].phoneTitle ?? REGISTRY[w.kind].title)(w))}
                <WinCtx.Provider value={w}>
                  <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }} data-win={w.kind}>
                    {(() => {
                      const C = REGISTRY[w.kind].component;
                      return <C />;
                    })()}
                  </div>
                </WinCtx.Provider>
              </div>
            ))}
          </div>
          <nav class="ph-tabs">
            {(
              [
                ['buddies', 'Buddies', '/app-icons/mol-icon-64.png'],
                ['chats', 'Chats', ui('chat')],
                ['away', 'Away', ui('away')],
                ['me', 'Me', ui('setup')],
              ] as [Tab, string, string][]
            ).map(([id, label, img]) => (
              <button
                key={id}
                class={tab === id && !top ? 'active' : ''}
                onClick={() => {
                  setTab(id);
                  for (const w of stack) closeWin(w.id);
                }}
              >
                <img src={img} alt="" />
                {label}
                {id === 'chats' && unread > 0 && <span class="badge">{unread}</span>}
              </button>
            ))}
          </nav>
        </>
      ) : (
        top && (
          <>
            {header(top.kind === 'signon' ? null : top, (REGISTRY[top.kind].phoneTitle ?? REGISTRY[top.kind].title)(top))}
            <div class="ph-content">
              <WinCtx.Provider value={top}>
                <div class="ph-screen" key={top.id} data-win={top.kind} style={top.kind === 'signon' ? { animation: 'none' } : undefined}>
                  {(() => {
                    const C = REGISTRY[top.kind].component;
                    return <C />;
                  })()}
                </div>
              </WinCtx.Provider>
            </div>
          </>
        )
      )}
      <div class="ph-toasts">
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
          </div>
        ))}
      </div>
    </div>
  );
}
