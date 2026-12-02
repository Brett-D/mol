import { useEffect, useState } from 'preact/hooks';
import { richToPlain } from '@mol/shared/rich';
import { get } from '../../lib/api.ts';
import { formatBytes } from '../../lib/files.ts';
import { convTitle, convWindowKey, unreadCount } from '../../state/chat.ts';
import { conversations, convMessages, invites, me, myJoins, userName, users } from '../../state/store.ts';
import { openWin } from '../../state/windows.ts';
import { BuddyIcon, fmtAgo, ui, useClose } from '../components/common.tsx';

export const README = `MOL Instant Messenger (Max On Line)
=====================================

Welcome to MOL! A few tips:

* Double-click a buddy to send an Instant Message (IM).
  In MOL Messenger mode, just tap them.
* Right-click (or long-press) a buddy for more: Get Info,
  Block, move them to another group.
* Start a Chat Room from the Buddy List (Chat button) and
  invite as many buddies as you like.
* Set an Away Message so friends know where you are.
  Use %n for their name, %t for the time.
* Warn someone who is being a pest. Warnings slow them down
  and fade over time.

Privacy
-------
Every IM, chat message, picture and file is end-to-end
encrypted on your device. The MOL server only ever stores
scrambled data and never sees your password.

Your profile, buddy icon and away message are public to
everyone on MOL.

Save your recovery code! If you forget your password, it is
the only way to keep reading your old messages.

Switching looks
---------------
Start menu > "Switch to MOL Messenger (touch)", or
My MOL > Preferences > Look.
`;

export function ReadMe() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '2px' }}>
      <pre class="notepad">{README}</pre>
    </div>
  );
}

export function About() {
  const close = useClose();
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', height: '100%', textAlign: 'center' }}>
      <img src="/app-icons/mol-logo-256.png" alt="MOL" style={{ width: '150px', height: '150px' }} />
      <b>MOL Instant Messenger (Max On Line)</b>
      <div>Version 1.0</div>
      <div class="muted">Private, end-to-end encrypted chat for friends.</div>
      <button class="btn primary" style={{ marginTop: 'auto' }} onClick={close}>
        OK
      </button>
    </div>
  );
}

export function MyComputer() {
  const [stats, setStats] = useState<Record<string, number | string> | null>(null);
  useEffect(() => {
    if (me.value?.isAdmin) void get('/api/admin/stats').then(setStats).catch(() => undefined);
  }, []);
  const online = [...users.value.values()].filter((u) => u.presence.online).length;
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div class="row">
        <img src="/ui/desk-computer.png" width={48} height={48} alt="" />
        <div>
          <b>This MOL computer</b>
          <div class="muted">{navigator.userAgent.includes('Windows') ? 'Running on Windows' : 'Running in your browser'}</div>
        </div>
      </div>
      <fieldset class="group">
        <legend>MOL network</legend>
        <div>Members: {users.value.size}</div>
        <div>Online now: {online}</div>
        <div>Your conversations: {conversations.value.size}</div>
        {stats && (
          <>
            <div>Messages stored (encrypted): {stats.messages}</div>
            <div>Files stored (encrypted): {stats.files} ({formatBytes(Number(stats.fileBytes))})</div>
            <div>Database size: {formatBytes(Number(stats.dbBytes))}</div>
          </>
        )}
      </fieldset>
    </div>
  );
}

export function RecycleBin() {
  return (
    <div class="pad row" style={{ alignItems: 'flex-start' }}>
      <img src="/ui/desk-recycle.png" width={48} height={48} alt="" />
      <div>
        <b>The Recycle Bin is empty.</b>
        <p class="muted">MOL keeps your messages until an admin cleans up. There's nothing to throw away here.</p>
      </div>
    </div>
  );
}

/** Conversation list, used as the "Chats" tab in Messenger mode and from the Start menu. */
/** Makes a list row behave like a button for keyboard users. */
const rowButton = (fn: () => void) => ({
  role: 'button' as const,
  tabIndex: 0,
  onClick: fn,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  },
});

export function Chats() {
  const list = [...conversations.value.values()].sort((a, b) => b.lastSeq - a.lastSeq);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="row" style={{ padding: '8px', gap: '8px' }}>
        <button class="btn grow" onClick={() => openWin('newroom')}>
          <img src={ui('chat')} width={18} height={18} alt="" style={{ verticalAlign: '-4px' }} /> New chat room
        </button>
      </div>
      <div class="list grow ph-chats" style={{ border: 0 }}>
        {myJoins.value.map((j) => (
          <div class="item" key={`join-${j.convId}`}>
            <img src={ui('chat')} width={32} height={32} alt="" />
            <div class="grow">
              <b>Joining {j.name}...</b>
              <div class="muted">Waiting for a member to come online and let you in.</div>
            </div>
          </div>
        ))}
        {invites.value.map((i) => (
          <div class="item" key={`inv-${i.convId}`} {...rowButton(() => openWin('invite-in', { convId: i.convId }, { key: `invite-in:${i.convId}` }))}>
            <img src={ui('chat')} width={32} height={32} alt="" />
            <div class="grow">
              <b>Invitation: {i.name}</b>
              <div class="muted">from {userName(i.inviterId)}</div>
            </div>
          </div>
        ))}
        {list.map((c) => {
          const msgs = convMessages(c.id).value;
          const last = [...msgs].reverse().find((m) => !m.system);
          const preview =
            last?.content?.type === 'text'
              ? richToPlain(last.content.rich)
              : last?.content?.type === 'file'
                ? `📎 ${last.content.file.name}`
                : '';
          const other = c.type === 'im' ? users.value.get(c.members.find((m) => m !== me.value?.id) ?? '') : undefined;
          return (
            <div
              class="item"
              key={c.id}
              data-conv={convTitle(c)}
              {...rowButton(() => openWin(c.type === 'im' ? 'im' : 'room', { convId: c.id }, { key: convWindowKey(c) }))}
            >
              {c.type === 'im' ? <BuddyIcon user={other} size={48} class="pixel big-icon" /> : <img src={ui('chat')} width={48} height={48} alt="" />}
              <div class="grow" style={{ minWidth: 0 }}>
                <b>{convTitle(c)}</b>
                {c.type === 'room' && <span class="muted"> ({c.members.length})</span>}
                <div class="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {preview || (other?.presence.online ? 'Online' : '')}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                {last && <span class="when">{fmtAgo(last.createdAt)}</span>}
                {unreadCount(c) > 0 && <span class="unread" />}
              </div>
            </div>
          );
        })}
        {!list.length && !invites.value.length && !myJoins.value.length && <div class="item muted">No conversations yet. Tap a buddy to say hi!</div>}
      </div>
    </div>
  );
}
