import { useEffect, useState } from 'preact/hooks';
import type { SignupMode } from '@mol/shared/protocol';
import { api, del, errorText, get, post, put } from '../../lib/api.ts';
import { formatBytes } from '../../lib/files.ts';
import { me, userName } from '../../state/store.ts';
import { addEveryone } from '../../state/chat.ts';
import { fmtAgo, useClose } from '../components/common.tsx';
import { WallpaperAdmin } from './Display.tsx';
import { AdminSounds } from './AdminSounds.tsx';

interface AdminUser {
  id: string;
  screenName: string;
  displayName: string | null;
  isAdmin: boolean;
  disabled: boolean;
  createdAt: number;
  lastSeen: number | null;
  online: boolean;
}
interface Invite {
  code: string;
  maxUses: number;
  uses: number;
  expiresAt: number;
  note: string;
  revoked: boolean;
  link: string;
}

const copy = (s: string) => void navigator.clipboard?.writeText(s).catch(() => undefined);

export function Admin() {
  const close = useClose();
  const [tab, setTab] = useState<'users' | 'invites' | 'signup' | 'rooms' | 'library' | 'sounds' | 'wallpaper' | 'storage'>('users');
  const [lib, setLib] = useState<{ id: string; kind: string; name: string; ownerId: string; size: number; mime: string }[]>([]);
  const [rooms, setRooms] = useState<{ id: string; name: string; members: number; autoJoin: boolean }[]>([]);
  const [list, setList] = useState<AdminUser[]>([]);
  const [inv, setInv] = useState<Invite[]>([]);
  const [settings, setSettings] = useState<{
    signupMode: SignupMode;
    signupLink: string;
    gifSearch: boolean;
    gifSearchAvailable: boolean;
    gifRating: string;
  } | null>(null);
  const [stats, setStats] = useState<Record<string, number | string> | null>(null);
  const [msg, setMsg] = useState('');
  const [newInv, setNewInv] = useState({ maxUses: 1, expiresDays: 14, note: '' });
  const [purgeDays, setPurgeDays] = useState(365);

  const load = async () => {
    try {
      if (tab === 'users') setList(await get('/api/admin/users'));
      if (tab === 'invites') setInv(await get('/api/admin/invites'));
      if (tab === 'signup') setSettings(await get('/api/admin/settings'));
      if (tab === 'storage') setStats(await get('/api/admin/stats'));
      if (tab === 'rooms') setRooms(await get('/api/admin/rooms'));
      if (tab === 'library') setLib(await get('/api/library'));
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  useEffect(() => {
    setMsg('');
    void load();
  }, [tab]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) setMsg(ok);
      await load();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="tabs">
        {(['users', 'invites', 'signup', 'rooms', 'library', 'sounds', 'wallpaper', 'storage'] as const).map((t) => (
          <button key={t} class={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {{ users: 'Users', invites: 'Invites', signup: 'Sign-up', rooms: 'Rooms', library: 'Library', sounds: 'Sounds', wallpaper: 'Wallpaper', storage: 'Storage' }[t]}
          </button>
        ))}
      </div>
      <div class="tab-panel pad" style={{ overflow: 'auto', gap: '6px' }}>
        {tab === 'users' && (
          <table class="grid">
            <thead>
              <tr>
                <th>Screen name</th>
                <th>Last seen</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td>
                    <b>{u.screenName}</b>
                    {u.isAdmin && <span class="muted"> (admin)</span>}
                    {u.displayName && <div class="muted">shows as "{u.displayName}"</div>}
                  </td>
                  <td>{u.online ? 'online' : u.lastSeen ? fmtAgo(u.lastSeen) : '-'}</td>
                  <td>{u.disabled ? <span class="err">disabled</span> : 'active'}</td>
                  <td>
                    {u.id !== me.value?.id && (
                      <div class="row" style={{ flexWrap: 'wrap', gap: '3px' }}>
                        <button class="btn" style={{ minWidth: 0 }} onClick={() => void act(() => api('PATCH', `/api/admin/users/${u.id}`, { disabled: !u.disabled }))}>
                          {u.disabled ? 'Enable' : 'Disable'}
                        </button>
                        <button class="btn" style={{ minWidth: 0 }} onClick={() => void act(() => api('PATCH', `/api/admin/users/${u.id}`, { isAdmin: !u.isAdmin }))}>
                          {u.isAdmin ? 'Remove admin' : 'Make admin'}
                        </button>
                        <button
                          class="btn"
                          style={{ minWidth: 0 }}
                          onClick={() => {
                            if (!confirm(`Make a password reset link for ${u.screenName}? They'll get new keys and lose old message history unless they use their recovery code instead.`)) return;
                            void act(async () => {
                              const r = await post<{ link: string }>(`/api/admin/users/${u.id}/reset`);
                              copy(r.link);
                              setMsg(`Reset link copied (valid 7 days): ${r.link}`);
                            });
                          }}
                        >
                          Reset password
                        </button>
                        {u.displayName && (
                          <button
                            class="btn"
                            style={{ minWidth: 0 }}
                            onClick={() => void act(() => post(`/api/admin/users/${u.id}/reset-name`), `Display name reset to ${u.screenName}.`)}
                          >
                            Reset name
                          </button>
                        )}
                        <button
                          class="btn"
                          style={{ minWidth: 0 }}
                          onClick={() => confirm(`Delete ${u.screenName} permanently?`) && void act(() => del(`/api/admin/users/${u.id}`), 'User deleted.')}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'users' && <NameHistory />}
        {tab === 'invites' && (
          <>
            <fieldset class="group">
              <legend>New invite</legend>
              <div class="row" style={{ flexWrap: 'wrap' }}>
                <label class="row">
                  Uses
                  <input class="input" type="number" min={1} max={100} style={{ width: '70px' }} value={newInv.maxUses} onInput={(e) => setNewInv({ ...newInv, maxUses: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <label class="row">
                  Days
                  <input class="input" type="number" min={1} max={365} style={{ width: '70px' }} value={newInv.expiresDays} onInput={(e) => setNewInv({ ...newInv, expiresDays: Number((e.target as HTMLInputElement).value) })} />
                </label>
                <input class="input grow" placeholder="Note (who is it for?)" value={newInv.note} onInput={(e) => setNewInv({ ...newInv, note: (e.target as HTMLInputElement).value })} />
                <button
                  class="btn primary"
                  onClick={() =>
                    void act(async () => {
                      const r = await post<{ link: string }>('/api/admin/invites', newInv);
                      copy(r.link);
                      setMsg(`Invite link copied: ${r.link}`);
                    })
                  }
                >
                  Create
                </button>
              </div>
            </fieldset>
            <table class="grid">
              <thead>
                <tr>
                  <th>Note</th>
                  <th>Used</th>
                  <th>Expires</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {inv.map((i) => {
                  const dead = i.revoked || i.uses >= i.maxUses || i.expiresAt < Date.now();
                  return (
                    <tr key={i.code} style={dead ? { color: '#999' } : undefined}>
                      <td>{i.note || <span class="muted">{i.code}</span>}</td>
                      <td>
                        {i.uses}/{i.maxUses}
                      </td>
                      <td>{i.revoked ? 'revoked' : new Date(i.expiresAt).toLocaleDateString()}</td>
                      <td>
                        {!dead && (
                          <div class="row" style={{ gap: '3px' }}>
                            <button class="btn" style={{ minWidth: 0 }} onClick={() => (copy(i.link), setMsg(`Copied: ${i.link}`))}>
                              Copy link
                            </button>
                            <button class="btn" style={{ minWidth: 0 }} onClick={() => void act(() => del(`/api/admin/invites/${i.code}`))}>
                              Revoke
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
        {tab === 'signup' && settings && (
          <>
            <fieldset class="group">
              <legend>Who can sign up?</legend>
              {(
                [
                  ['invite', 'Invite codes only'],
                  ['open', 'Anyone with the sign-up link'],
                  ['both', 'Invite codes or the sign-up link'],
                  ['closed', 'Nobody (sign-ups closed)'],
                ] as [SignupMode, string][]
              ).map(([m, label]) => (
                <label class="check" key={m}>
                  <input type="radio" name="signup" checked={settings.signupMode === m} onChange={() => void act(() => put('/api/admin/settings', { signupMode: m }), 'Saved.')} />
                  {label}
                </label>
              ))}
            </fieldset>
            <fieldset class="group">
              <legend>Sign-up link</legend>
              <div class="sunken pad" style={{ wordBreak: 'break-all', userSelect: 'all' }}>
                {settings.signupLink}
              </div>
              <div class="row" style={{ marginTop: '6px' }}>
                <button class="btn" onClick={() => (copy(settings.signupLink), setMsg('Link copied.'))}>
                  Copy
                </button>
                <button
                  class="btn"
                  onClick={() => confirm('Make a new link? The old one stops working.') && void act(() => post('/api/admin/settings/regenerate-link'), 'New link created.')}
                >
                  New link
                </button>
              </div>
              {(settings.signupMode === 'invite' || settings.signupMode === 'closed') && (
                <div class="muted" style={{ marginTop: '4px' }}>
                  The link only works when sign-up is set to allow it.
                </div>
              )}
            </fieldset>
            <fieldset class="group" data-admin="gifs">
              <legend>GIF search (GIPHY)</legend>
              {settings.gifSearchAvailable ? (
                <>
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={settings.gifSearch}
                      onChange={(e) => void act(() => put('/api/admin/settings', { gifSearch: (e.target as HTMLInputElement).checked }), 'Saved.')}
                    />
                    Let people search GIPHY from the GIF picker
                  </label>
                  <label class="row" style={{ gap: '6px', marginTop: '4px' }}>
                    Rating
                    <select value={settings.gifRating} onChange={(e) => void act(() => put('/api/admin/settings', { gifRating: (e.target as HTMLSelectElement).value }), 'Saved.')}>
                      <option value="g">G</option>
                      <option value="pg">PG</option>
                      <option value="pg-13">PG-13</option>
                      <option value="r">R</option>
                    </select>
                  </label>
                  <div class="muted" style={{ marginTop: '4px' }}>
                    Search words go to GIPHY (through this server); picked GIFs are sent end-to-end encrypted.
                  </div>
                </>
              ) : (
                <div class="muted">
                  Off: the server has no GIPHY API key. Set the <code>GIPHY_API_KEY</code> app setting to turn it on.
                </div>
              )}
            </fieldset>
          </>
        )}
        {tab === 'rooms' && (
          <>
            <div>
              Everyone who signs up joins <b>auto-join</b> rooms automatically. A member's MOL lets them in (with the room's history) the next
              time a member is online. "Add everyone now" adds existing members from your browser (you need to be in the room). Only room names and member counts are visible here; messages stay encrypted.
            </div>
            <table class="grid">
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Members</th>
                  <th>Auto-join</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rooms.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.members}</td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Auto-join ${r.name}`}
                        checked={r.autoJoin}
                        onChange={(e) => void act(() => api('PATCH', `/api/admin/rooms/${r.id}`, { autoJoin: (e.target as HTMLInputElement).checked }))}
                      />
                    </td>
                    <td>
                      <button class="btn" style={{ minWidth: 0 }} onClick={() =>
                          void act(async () => {
                            const res = await addEveryone(r.id);
                            setMsg(`Added ${res.added} people${res.failed ? `; ${res.failed} could not be added` : ''}.`);
                          })
                        }>
                        Add everyone now
                      </button>
                    </td>
                  </tr>
                ))}
                {!rooms.length && (
                  <tr>
                    <td colSpan={4} class="muted">
                      No chat rooms yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </>
        )}
        {tab === 'library' && (
          <table class="grid">
            <thead>
              <tr>
                <th />
                <th>Name</th>
                <th>Type</th>
                <th>From</th>
                <th>Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lib.map((i) => (
                <tr key={i.id}>
                  <td>{i.kind !== 'sound' ? <img src={`/api/library/${i.id}/data`} width={32} height={32} style={{ objectFit: 'cover' }} alt="" /> : '♪'}</td>
                  <td>{i.name}</td>
                  <td>{i.kind}</td>
                  <td>{userName(i.ownerId)}</td>
                  <td>{formatBytes(i.size)}</td>
                  <td>
                    <button class="btn" style={{ minWidth: 0 }} onClick={() => confirm(`Remove "${i.name}" for everyone?`) && void act(() => del(`/api/library/${i.id}`), 'Removed.')}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
              {!lib.length && (
                <tr>
                  <td colSpan={6} class="muted">
                    Nothing has been shared yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        {tab === 'sounds' && <AdminSounds />}
        {tab === 'wallpaper' && <WallpaperAdmin />}
        {tab === 'storage' && stats && (
          <>
            <fieldset class="group">
              <legend>Usage</legend>
              <div>Members: {stats.users} (online: {stats.online})</div>
              <div>Conversations: {stats.conversations}</div>
              <div>Messages: {stats.messages}</div>
              <div>
                Files: {stats.files} ({formatBytes(Number(stats.fileBytes))}) in {stats.storage === 'blob' ? 'Azure Blob Storage' : 'local disk'}
              </div>
              <div>Database: {formatBytes(Number(stats.dbBytes))}</div>
            </fieldset>
            <fieldset class="group">
              <legend>Clean up</legend>
              <div class="row">
                Delete messages and files older than
                <input class="input" type="number" min={1} style={{ width: '80px' }} value={purgeDays} onInput={(e) => setPurgeDays(Number((e.target as HTMLInputElement).value))} />
                days
                <button
                  class="btn"
                  onClick={() =>
                    confirm(`Permanently delete everything older than ${purgeDays} days for everyone?`) &&
                    void act(async () => {
                      const r = await post<{ messages: number; files: number }>('/api/admin/purge', { before: Date.now() - purgeDays * 86400000, files: true });
                      setMsg(`Deleted ${r.messages} messages and ${r.files} files.`);
                    })
                  }
                >
                  Purge
                </button>
              </div>
            </fieldset>
          </>
        )}
        <div class="ok" style={{ wordBreak: 'break-all' }}>
          {msg}
        </div>
      </div>
      <div class="row end pad" style={{ padding: '6px' }}>
        <button class="btn" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

interface NameChange {
  id: number;
  userId: string;
  screenName: string;
  kind: 'display' | 'format' | 'reset';
  oldName: string | null;
  newName: string | null;
  changedBy: string | null;
  createdAt: number;
}

/** Recent display-name changes, so admins can spot impersonation. */
function NameHistory() {
  const [rows, setRows] = useState<NameChange[]>([]);
  useEffect(() => {
    void get<NameChange[]>('/api/admin/name-changes').then(setRows).catch(() => undefined);
  }, []);
  if (!rows.length) return null;
  return (
    <fieldset class="group">
      <legend>Name changes</legend>
      <table class="grid name-history">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{fmtAgo(r.createdAt)}</td>
              <td>
                <b>{r.screenName}</b>
              </td>
              <td>
                {r.kind === 'reset' ? `reset by ${r.changedBy ? userName(r.changedBy) : 'admin'}: ` : r.kind === 'format' ? 'formatted: ' : ''}
                {r.oldName ?? '-'} → {r.newName ?? r.screenName}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </fieldset>
  );
}