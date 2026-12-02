import { useEffect, useRef, useState } from 'preact/hooks';
import type { PublicUser } from '@mol/shared/protocol';
import { errorText } from '../../lib/api.ts';
import { addSystemLine, openIM, setBlocked, unreadCount, warnUser } from '../../state/chat.ts';
import { sendFilesTo } from './Conversation.tsx';
import { Chats } from './Flavor.tsx';
import { signOff } from '../../state/session.ts';
import { blocks, conversations, invites, me, mode, myAway, setMode, users, vault } from '../../state/store.ts';
import { updateVault } from '../../state/vault.ts';
import { openWin } from '../../state/windows.ts';
import { ActionMenu, BuddyIcon, isPhone, type MenuItem, MenuBar, ui, useLongPress } from '../components/common.tsx';

export function idleText(since: number | null): string {
  if (!since) return '';
  const m = Math.floor((Date.now() - since) / 60000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`;
}

export function myMolMenu(): MenuItem[] {
  return [
    { label: 'Edit Profile && Buddy Icon...', onClick: () => openWin('profile') },
    { label: 'Change Display Name...', onClick: () => openWin('profile') },
    { label: 'Open Chats...', onClick: () => openWin('chats') },
    { label: 'My Uploads...', onClick: () => openWin('uploads') },
    { label: 'Away Message...', onClick: () => openWin('away') },
    { label: 'Preferences...', onClick: () => openWin('prefs') },
    { label: 'Change Password...', onClick: () => openWin('password') },
    { sep: true },
    {
      label: mode.value === 'xp' ? 'Switch to MOL Messenger (touch)' : 'Switch to Windows XP desktop',
      onClick: () => setMode(mode.value === 'xp' ? 'messenger' : 'xp'),
    },
    { label: 'Admin...', onClick: () => openWin('admin'), hidden: !me.value?.isAdmin },
    { sep: true },
    { label: 'Sign Off', onClick: () => void signOff() },
  ].map((i) => ({ ...i, label: i.label?.replace('&&', '&') }));
}

function BuddyRow({
  u,
  selected,
  onSelect,
  arrived,
  offline,
}: {
  u: PublicUser;
  selected: boolean;
  onSelect: () => void;
  arrived: boolean;
  offline?: boolean;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const lp = useLongPress((x, y) => setMenu({ x, y }));
  const p = u.presence;
  const idle = !!p.idleSince;
  const blocked = blocks.value.has(u.id);
  const open = () => void openIM(u.id).catch((e) => openWin('alert', { title: 'MOL', text: errorText(e) }, { key: `alert:${Date.now()}` }));
  const alertErr = (e: unknown) => openWin('alert', { title: 'MOL', text: errorText(e) }, { key: `alert:${Date.now()}` });
  const sendFile = () => {
    // Open the picker straight from the click so the browser allows it, then open the IM and send.
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => {
      const files = input.files ? [...input.files] : [];
      if (files.length) void openIM(u.id).then((c) => sendFilesTo(c.id, files, false)).catch(alertErr);
    };
    input.click();
  };
  const warn = async (anonymous: boolean) => {
    try {
      const level = await warnUser(u.id, anonymous);
      const c = [...conversations.value.values()].find((x) => x.type === 'im' && x.members.includes(u.id));
      if (c) addSystemLine(c.id, `You warned ${u.displayName}${anonymous ? ' anonymously' : ''}. Their warning level is now ${level}%.`);
      else openWin('alert', { title: 'MOL', text: `You warned ${u.displayName}. Their warning level is now ${level}%.` }, { key: `alert:${Date.now()}` });
    } catch (e) {
      alertErr(e);
    }
  };
  const inList = vault.value.groups.some((g) => g.ids.includes(u.id));
  const items: MenuItem[] = [
    { label: 'Send Instant Message', onClick: open },
    { label: 'Send File...', disabled: blocked, onClick: sendFile },
    { label: 'Get Info', onClick: () => openWin('info', { userId: u.id }, { key: `info:${u.id}` }) },
    { label: 'Invite to Chat...', onClick: () => openWin('newroom', { inviteId: u.id }) },
    { sep: true },
    { label: 'Warn', onClick: () => void warn(false) },
    { label: 'Warn anonymously', onClick: () => void warn(true) },
    { label: blocked ? 'Unblock' : 'Block', onClick: () => void setBlocked(u.id, !blocked) },
    { sep: true },
    ...vault.value.groups.map((g) => ({
      label: `${inList ? 'Move' : 'Add'} to "${g.name}"`,
      hidden: g.ids.includes(u.id),
      onClick: () =>
        updateVault((v) => {
          v.groups.forEach((x) => (x.ids = x.ids.filter((id) => id !== u.id)));
          v.groups.find((x) => x.name === g.name)!.ids.push(u.id);
          return v;
        }),
    })),
    {
      label: 'Remove from Buddy List',
      hidden: !inList,
      onClick: () =>
        updateVault((v) => {
          v.groups.forEach((x) => (x.ids = x.ids.filter((id) => id !== u.id)));
          return v;
        }),
    },
  ];
  return (
    <>
      <button
        class={`buddy ${selected ? 'sel' : ''} ${idle ? 'idle' : ''} ${offline ? 'offline' : ''} ${arrived ? 'arrive' : ''}`}
        data-buddy={u.screenName}
        title={u.displayName !== u.screenName ? `${u.displayName} (${u.screenName})` : undefined}
        onClick={() => {
          if (lp.wasLong()) return;
          onSelect();
          if (isPhone()) open();
        }}
        onDblClick={open}
        onContextMenu={(e) => {
          e.preventDefault();
          onSelect();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        onPointerDown={lp.onPointerDown}
        onPointerUp={lp.onPointerUp}
        onPointerCancel={lp.onPointerCancel}
        onPointerMove={lp.onPointerMove}
      >
        <span class="bi-wrap">
          <BuddyIcon class="bi pixel" user={u} />
          {p.away && <img class="away-badge" src={ui('away')} alt="away" />}
        </span>
        <span class="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {u.displayName}
          {blocked && <span class="tag"> (blocked)</span>}
        </span>
        {p.away && <span class="tag">away</span>}
        {idle && <span class="tag">idle {idleText(p.idleSince)}</span>}
        {p.warning > 0 && <span class="tag">{p.warning}%</span>}
      </button>
      {menu && <ActionMenu at={menu} title={u.displayName !== u.screenName ? `${u.displayName} (${u.screenName})` : u.displayName} items={items} onClose={() => setMenu(null)} />}
    </>
  );
}

export function BuddyList() {
  const [tab, setTab] = useState<'online' | 'chats' | 'setup'>('online');
  const [sel, setSel] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set(['__offline']));
  const prevOnline = useRef<Set<string>>(new Set());
  const [arrived, setArrived] = useState<Set<string>>(new Set());
  const myId = me.value?.id;
  const all = users.value;

  const online = new Set([...all.values()].filter((u) => u.presence.online).map((u) => u.id));
  useEffect(() => {
    const fresh = [...online].filter((id) => !prevOnline.current.has(id));
    if (prevOnline.current.size && fresh.length) {
      setArrived(new Set(fresh));
      const t = setTimeout(() => setArrived(new Set()), 2600);
      prevOnline.current = online;
      return () => clearTimeout(t);
    }
    prevOnline.current = online;
  }, [[...online].sort().join()]);

  const groups = vault.value.groups;
  const listed = new Set(groups.flatMap((g) => g.ids));
  const toggle = (k: string) => {
    const n = new Set(collapsed);
    n.has(k) ? n.delete(k) : n.add(k);
    setCollapsed(n);
  };
  const offline = [...listed].map((id) => all.get(id)).filter((u): u is PublicUser => !!u && !u.presence.online && u.id !== myId);

  const selUser = sel ? all.get(sel) : undefined;
  const unread = [...conversations.value.values()].filter((c) => unreadCount(c) > 0).length + invites.value.length;
  const chatBadge = unread ? ` (${unread})` : '';
  const menus = [
    { label: 'My MOL', items: myMolMenu() },
    {
      label: 'People',
      items: [
        { label: 'Send Instant Message', disabled: !selUser, onClick: () => selUser && void openIM(selUser.id) },
        { label: 'Get Info', disabled: !selUser, onClick: () => selUser && openWin('info', { userId: selUser.id }, { key: `info:${selUser.id}` }) },
        { label: 'Add Buddy...', onClick: () => openWin('addbuddy') },
        { label: 'Add Group...', onClick: () => addGroup() },
        { sep: true },
        { label: 'Start a Chat Room...', onClick: () => openWin('newroom') },
        { label: 'Open Chats...', onClick: () => setTab('chats') },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Read Me', onClick: () => openWin('readme') },
        { label: 'About MOL', onClick: () => openWin('about') },
      ],
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <MenuBar menus={menus} />
      <div class="bl-banner">
        <img src="/app-icons/mol-icon-64.png" alt="" />
        <div class="word">
          MOL<small>{myAway.value ? 'You are away' : 'Max On Line'}</small>
        </div>
      </div>
      {isPhone() && (
        <div class="ph-actions">
          <button onClick={() => openWin('addbuddy')}>
            <img src={ui('addbuddy')} alt="" />
            Add Buddy
          </button>
          <button onClick={() => openWin('newroom')}>
            <img src={ui('chat')} alt="" />
            New Chat
          </button>
          <button onClick={() => addGroup()}>
            <img src={ui('setup')} alt="" />
            Add Group
          </button>
          <button onClick={() => openWin('profile', { tab: 'icon' })}>
            <img src={ui('expressions')} alt="" />
            My Icon
          </button>
        </div>
      )}
      <div class="tabs">
        <button class={tab === 'online' ? 'active' : ''} onClick={() => setTab('online')}>
          Online
        </button>
        {!isPhone() && (
          <button class={tab === 'chats' ? 'active' : ''} onClick={() => setTab('chats')}>
            Chats{chatBadge}
          </button>
        )}
        <button class={tab === 'setup' ? 'active' : ''} onClick={() => setTab('setup')}>
          List Setup
        </button>
      </div>
      <div class="tab-panel">
        {tab === 'online' ? (
          <div class={`tree ${vault.value.prefs.smallListIcons ? 'small-icons' : ''}`} role="tree">
            {groups.map((g) => {
              const members = g.ids.map((id) => all.get(id)).filter((u): u is PublicUser => !!u && u.id !== myId);
              const on = members.filter((u) => u.presence.online).sort((a, b) => a.displayName.localeCompare(b.displayName));
              return (
                <div key={g.name}>
                  <button class="grp" onClick={() => toggle(g.name)}>
                    <span class="tw">{collapsed.has(g.name) ? '▶' : '▼'}</span>
                    {g.name} ({on.length}/{members.length})
                  </button>
                  {!collapsed.has(g.name) &&
                    on.map((u) => (
                      <BuddyRow key={u.id} u={u} selected={sel === u.id} onSelect={() => setSel(u.id)} arrived={arrived.has(u.id)} />
                    ))}
                </div>
              );
            })}
            <button class="grp" onClick={() => toggle('__offline')}>
              <span class="tw">{collapsed.has('__offline') ? '▶' : '▼'}</span>
              Offline ({offline.length}/{listed.size})
            </button>
            {!collapsed.has('__offline') &&
              offline.map((u) => <BuddyRow key={u.id} u={u} selected={sel === u.id} onSelect={() => setSel(u.id)} arrived={false} offline />)}
          </div>
        ) : tab === 'chats' ? (
          <Chats />
        ) : (
          <ListSetup sel={sel} setSel={setSel} />
        )}
      </div>
      <div class="bl-buttons">
        <button class="tool-btn" title="Send Instant Message" disabled={!selUser} onClick={() => selUser && void openIM(selUser.id)}>
          <img src={ui('im')} alt="" />
          IM
        </button>
        <button class="tool-btn" title="Start a chat room" onClick={() => openWin('newroom', sel ? { inviteId: sel } : {})}>
          <img src={ui('chat')} alt="" />
          Chat
        </button>
        <button class="tool-btn" title="Get Info" disabled={!selUser} onClick={() => selUser && openWin('info', { userId: selUser.id }, { key: `info:${selUser.id}` })}>
          <img src={ui('info')} alt="" />
          Info
        </button>
        <button class="tool-btn" title="Preferences" onClick={() => openWin('prefs')}>
          <img src={ui('setup')} alt="" />
          Setup
        </button>
        <button class="tool-btn" title="Away Message" onClick={() => openWin('away')}>
          <img src={ui('away')} alt="" />
          Away
        </button>
      </div>
    </div>
  );
}

export function addGroup(): void {
  const name = prompt('Name for the new group:')?.trim();
  if (!name) return;
  updateVault((v) => {
    if (!v.groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) v.groups.push({ name: name.slice(0, 32), ids: [] });
    return v;
  });
}

function ListSetup({ sel, setSel }: { sel: string | null; setSel: (s: string | null) => void }) {
  const [selGroup, setSelGroup] = useState<string | null>(null);
  const all = users.value;
  const groups = vault.value.groups;
  const rename = () => {
    if (!selGroup) return;
    const name = prompt('Rename group:', selGroup)?.trim();
    if (!name) return;
    updateVault((v) => {
      const g = v.groups.find((x) => x.name === selGroup);
      if (g) g.name = name.slice(0, 32);
      return v;
    });
    setSelGroup(name);
  };
  const remove = () => {
    if (sel) {
      updateVault((v) => {
        v.groups.forEach((g) => (g.ids = g.ids.filter((id) => id !== sel)));
        return v;
      });
      setSel(null);
    } else if (selGroup) {
      const g = groups.find((x) => x.name === selGroup);
      if (g && g.ids.length && !confirm(`Delete "${selGroup}" and remove its ${g.ids.length} buddies from your list?`)) return;
      updateVault((v) => {
        v.groups = v.groups.filter((x) => x.name !== selGroup);
        return v;
      });
      setSelGroup(null);
    }
  };
  const move = (dir: -1 | 1) => {
    if (!selGroup) return;
    updateVault((v) => {
      const i = v.groups.findIndex((g) => g.name === selGroup);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= v.groups.length) return v;
      [v.groups[i], v.groups[j]] = [v.groups[j], v.groups[i]];
      return v;
    });
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div class="tree">
        {groups.map((g) => (
          <div key={g.name}>
            <button
              class="grp"
              style={selGroup === g.name && !sel ? { background: '#316ac5', color: '#fff' } : undefined}
              onClick={() => {
                setSelGroup(g.name);
                setSel(null);
              }}
            >
              <span class="tw">▼</span>
              {g.name}
            </button>
            {g.ids
              .map((id) => all.get(id))
              .filter((u): u is PublicUser => !!u)
              .map((u) => (
                <button
                  key={u.id}
                  class={`buddy ${sel === u.id ? 'sel' : ''} ${u.presence.online ? '' : 'offline'}`}
                  onClick={() => {
                    setSel(u.id);
                    setSelGroup(g.name);
                  }}
                >
                  <BuddyIcon class="bi pixel" user={u} />
                  {u.displayName}
                </button>
              ))}
          </div>
        ))}
      </div>
      <div class="row pad" style={{ flexWrap: 'wrap', padding: '4px', gap: '3px' }}>
        <button class="btn" style={{ minWidth: 0 }} onClick={() => openWin('addbuddy', { group: selGroup })}>
          Add Buddy
        </button>
        <button class="btn" style={{ minWidth: 0 }} onClick={addGroup}>
          Add Group
        </button>
        <button class="btn" style={{ minWidth: 0 }} disabled={!selGroup || !!sel} onClick={rename}>
          Rename
        </button>
        <button class="btn" style={{ minWidth: 0 }} disabled={!sel && !selGroup} onClick={remove}>
          Delete
        </button>
        <button class="btn" style={{ minWidth: 0 }} disabled={!selGroup || !!sel} onClick={() => move(-1)} title="Move group up">
          ▲
        </button>
        <button class="btn" style={{ minWidth: 0 }} disabled={!selGroup || !!sel} onClick={() => move(1)} title="Move group down">
          ▼
        </button>
      </div>
    </div>
  );
}
