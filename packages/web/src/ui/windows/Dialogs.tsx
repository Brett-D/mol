import { useEffect, useRef, useState } from 'preact/hooks';
import { safetyNumber } from '@mol/shared/crypto';
import { fromB64 } from '@mol/shared/b64';
import type { PublicUser } from '@mol/shared/protocol';
import { plainToRich, type Rich, richToPlain } from '@mol/shared/rich';
import { api, del, errorText, get, put } from '../../lib/api.ts';
import { domToRich } from '../../lib/editor.ts';
import { prepareBuddyIcon } from '../../lib/images.ts';
import { playSound, type SoundName } from '../../lib/sounds.ts';
import { createRoom, inviteToRoom, openIM, setAway, setBlocked, acceptInvite, declineInvite, convWindowKey } from '../../state/chat.ts';
import { changePassword, enablePush, regenerateRecovery } from '../../state/session.ts';
import {
  blocks,
  conversations,
  getIdentity,
  invites,
  keyChanged,
  me,
  mode,
  myAway,
  setMode,
  userName,
  users,
  vault,
} from '../../state/store.ts';
import { acceptNewKey, updateVault } from '../../state/vault.ts';
import { closeWin, openWin } from '../../state/windows.ts';
import { BuddyIcon, fmtAgo, RichView, SmileyPicker, useClose, useWin } from '../components/common.tsx';
import { idleText } from './BuddyList.tsx';

// ---------------------------------------------------------------- Get Info

export function GetInfo() {
  const win = useWin();
  const close = useClose();
  const u = users.value.get(win.props.userId);
  const [profile, setProfile] = useState<Rich | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!u) return;
    void get<{ profile: Rich | null }>(`/api/users/${u.id}/profile`)
      .then((r) => setProfile(r.profile))
      .finally(() => setLoaded(true));
  }, [u?.id]);
  if (!u) return <div class="pad">Unknown user.</div>;
  const isMe = u.id === me.value?.id;
  const changed = keyChanged.value.has(u.id);
  const blocked = blocks.value.has(u.id);
  const p = u.presence;
  return (
    <div class="pad scroll" style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div class="row" style={{ alignItems: 'flex-start' }}>
        <BuddyIcon user={u} size={64} class="pixel" />
        <div class="grow">
          <div style={{ fontSize: '18px', fontWeight: 'bold' }}>{u.screenName}</div>
          <div>{p.online ? (p.away ? 'Away' : p.idleSince ? `Idle for ${idleText(p.idleSince)}` : 'Online') : 'Offline'}</div>
          <div class="muted">Warning level: {p.warning}%</div>
          <div class="muted">Member since {new Date(u.createdAt).toLocaleDateString()}</div>
        </div>
      </div>
      {p.away && (
        <fieldset class="group">
          <legend>Away message</legend>
          <RichView rich={p.away} />
        </fieldset>
      )}
      <fieldset class="group">
        <legend>Profile</legend>
        {loaded ? profile && profile.runs.length ? <RichView rich={profile} /> : <span class="muted">No profile yet.</span> : 'Loading...'}
      </fieldset>
      <fieldset class="group">
        <legend>Security</legend>
        <div>Safety number{isMe ? ' (yours)' : ''}:</div>
        <div class="safety">{safetyNumber(fromB64(u.signPk), fromB64(u.boxPk))}</div>
        {!isMe && (
          <div class="muted" style={{ fontSize: '11px', marginTop: '4px' }}>
            To be sure nobody is in the middle, check that {u.screenName} sees the same number on their Get Info for themselves.
          </div>
        )}
        {changed && (
          <div class="banner-warn" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
            <span>⚠ {u.screenName}'s security key changed since you first saw them (usually after a password reset).</span>
            <button class="btn" onClick={() => acceptNewKey(u)}>
              Trust the new key
            </button>
          </div>
        )}
      </fieldset>
      <div class="row end" style={{ marginTop: 'auto', flexWrap: 'wrap' }}>
        {!isMe && (
          <>
            <button class="btn" onClick={() => void openIM(u.id)}>
              Send IM
            </button>
            <button class="btn" onClick={() => void setBlocked(u.id, !blocked)}>
              {blocked ? 'Unblock' : 'Block'}
            </button>
          </>
        )}
        {isMe && (
          <button class="btn" onClick={() => openWin('profile')}>
            Edit Profile
          </button>
        )}
        <button class="btn" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Away

export function AwayWindow() {
  const close = useClose();
  const saved = vault.value.away;
  const [sel, setSel] = useState(0);
  const [title, setTitle] = useState(saved[0]?.title ?? '');
  const [text, setText] = useState(saved[0] ? richToPlain(saved[0].rich) : '');
  const pick = (i: number) => {
    setSel(i);
    setTitle(saved[i]?.title ?? '');
    setText(saved[i] ? richToPlain(saved[i].rich) : '');
  };
  const save = () => {
    updateVault((v) => {
      const item = { title: title.trim() || 'Away', rich: plainToRich(text) };
      if (sel >= 0 && sel < v.away.length) v.away[sel] = item;
      else v.away.push(item);
      return v;
    });
  };
  const goAway = () => {
    save();
    setAway(plainToRich(text));
    close();
  };
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '6px', height: '100%' }}>
      {myAway.value && (
        <div class="banner-warn">
          <span class="grow">You are away: "{richToPlain(myAway.value).slice(0, 60)}"</span>
          <button class="btn primary" onClick={() => setAway(null)}>
            I'm Back
          </button>
        </div>
      )}
      <div class="row" style={{ alignItems: 'stretch', flex: 1, minHeight: 0 }}>
        <div class="list" style={{ width: '40%' }}>
          {saved.map((a, i) => (
            <div key={i} class={`item ${sel === i ? 'sel' : ''}`} onClick={() => pick(i)}>
              {a.title}
            </div>
          ))}
          <div class={`item ${sel === saved.length ? 'sel' : ''}`} onClick={() => pick(saved.length)}>
            <i>(New message)</i>
          </div>
        </div>
        <div class="grow" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <input class="input" placeholder="Title" value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
          <textarea
            class="input grow"
            style={{ resize: 'none', minHeight: '90px' }}
            value={text}
            onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          />
          <span class="muted" style={{ fontSize: '11px' }}>
            %n = their screen name, %d = date, %t = time
          </span>
        </div>
      </div>
      <div class="row end" style={{ flexWrap: 'wrap' }}>
        {sel < saved.length && (
          <button
            class="btn"
            onClick={() => {
              updateVault((v) => {
                v.away.splice(sel, 1);
                return v;
              });
              pick(0);
            }}
          >
            Delete
          </button>
        )}
        <button class="btn" onClick={save}>
          Save
        </button>
        <button class="btn primary" disabled={!text.trim()} onClick={goAway}>
          I'm Away
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Profile & buddy icon

export function ProfileWindow() {
  const win = useWin();
  const close = useClose();
  const [tab, setTab] = useState<'profile' | 'icon'>(win.props.tab ?? 'profile');
  const [icons, setIcons] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const [smiley, setSmiley] = useState(false);
  const ed = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const meUser = me.value ? users.value.get(me.value.id) : undefined;

  useEffect(() => {
    void fetch('/buddyicons/index.json')
      .then((r) => r.json())
      .then((j) => setIcons(j.icons));
    if (me.value) {
      void get<{ profile: Rich | null }>(`/api/users/${me.value.id}/profile`).then((r) => {
        if (ed.current && r.profile) ed.current.textContent = richToPlain(r.profile);
      });
    }
  }, []);

  const saveProfile = async () => {
    try {
      await put('/api/profile', { profile: domToRich(ed.current!) });
      setMsg('Profile saved.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const upload = async (blob: Blob) => {
    try {
      await api('PUT', '/api/icon', blob);
      setMsg('Buddy icon updated.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const pickStarter = async (name: string) => {
    const blob = await (await fetch(`/buddyicons/${name}.gif`)).blob();
    await upload(new Blob([blob], { type: 'image/gif' }));
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="tabs">
        <button class={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>
          Profile
        </button>
        <button class={tab === 'icon' ? 'active' : ''} onClick={() => setTab('icon')}>
          Buddy Icon
        </button>
      </div>
      <div class="tab-panel pad" style={{ gap: '6px', overflow: 'auto' }}>
        {tab === 'profile' ? (
          <>
            <div>Tell your buddies about yourself. Everyone on MOL can read your profile.</div>
            <div style={{ position: 'relative', flex: 1, display: 'flex' }}>
              <div ref={ed} class="editor sunken grow" contentEditable role="textbox" aria-label="Profile" style={{ minHeight: '120px' }} />
              {smiley && (
                <SmileyPicker
                  onPick={(id) => {
                    ed.current?.focus();
                    document.execCommand('insertHTML', false, `<img class="smiley" data-smiley="${id}" src="/smileys/${id}.png">`);
                  }}
                  onClose={() => setSmiley(false)}
                  style={{ bottom: '0', right: '0' }}
                />
              )}
            </div>
            <div class="row end">
              <button class="btn" onClick={() => setSmiley(true)}>
                Smiley
              </button>
              <button class="btn primary" onClick={() => void saveProfile()}>
                Save Profile
              </button>
            </div>
          </>
        ) : (
          <>
            <div class="row">
              <BuddyIcon user={meUser} size={48} class="pixel" />
              <div class="grow">Pick a starter icon or upload your own (GIF, PNG, JPEG; animated GIFs up to 256 KB stay animated).</div>
            </div>
            <div class="icon-grid">
              {icons.map((n) => (
                <button key={n} title={n} onClick={() => void pickStarter(n)}>
                  <img src={`/buddyicons/${n}.gif`} alt={n} />
                </button>
              ))}
            </div>
            <div class="row">
              <button class="btn" onClick={() => fileRef.current?.click()}>
                Upload my own...
              </button>
              <button class="btn" onClick={() => void del('/api/icon').then(() => setMsg('Buddy icon removed.'))}>
                Remove icon
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                if (!f) return;
                try {
                  await upload(await prepareBuddyIcon(f));
                } catch (err) {
                  setMsg(errorText(err));
                }
              }}
            />
          </>
        )}
        <div class="ok">{msg}</div>
      </div>
      <div class="row end pad" style={{ padding: '6px' }}>
        <button class="btn" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Preferences

const SOUND_LABELS: [SoundName, string][] = [
  ['door-open', 'Buddy signs on (door opens)'],
  ['door-close', 'Buddy signs off (door closes)'],
  ['im-receive', 'IM received'],
  ['im-send', 'IM sent'],
  ['invite', 'Chat invitation'],
  ['file', 'File received'],
  ['warn', 'You are warned'],
];

interface SessionRow {
  id: string;
  device: string;
  lastSeen: number;
  current: boolean;
}

export function Prefs() {
  const close = useClose();
  const [tab, setTab] = useState<'general' | 'sounds' | 'privacy' | 'security'>('general');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [pushMsg, setPushMsg] = useState('');
  const prefs = vault.value.prefs;
  const set = (fn: (p: typeof prefs) => void) =>
    updateVault((v) => {
      fn(v.prefs);
      return v;
    });
  useEffect(() => {
    if (tab === 'security') void get<SessionRow[]>('/api/sessions').then(setSessions);
  }, [tab]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="tabs">
        {(['general', 'sounds', 'privacy', 'security'] as const).map((t) => (
          <button key={t} class={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      <div class="tab-panel pad" style={{ overflow: 'auto' }}>
        {tab === 'general' && (
          <>
            <fieldset class="group">
              <legend>Look</legend>
              <label class="check">
                <input type="radio" name="mode" checked={mode.value === 'xp'} onChange={() => setMode('xp')} />
                Windows XP desktop
              </label>
              <label class="check">
                <input type="radio" name="mode" checked={mode.value === 'messenger'} onChange={() => setMode('messenger')} />
                MOL Messenger (touch-friendly)
              </label>
              <div class="muted" style={{ fontSize: '11px' }}>
                Saved on this device as your default.
              </div>
            </fieldset>
            <fieldset class="group">
              <legend>Messages</legend>
              <label class="check">
                <input type="checkbox" checked={prefs.timestamps} onChange={(e) => set((p) => (p.timestamps = (e.target as HTMLInputElement).checked))} />
                Show timestamps
              </label>
              <label class="check">
                <input type="checkbox" checked={prefs.autoAddNew} onChange={(e) => set((p) => (p.autoAddNew = (e.target as HTMLInputElement).checked))} />
                Add new MOL members to my Buddy List automatically
              </label>
              <div class="row" style={{ marginTop: '6px' }}>
                <span>My font:</span>
                <select
                  class="input"
                  style={{ width: 'auto' }}
                  value={prefs.font.font ?? ''}
                  onChange={(e) => set((p) => (p.font.font = ((e.target as HTMLSelectElement).value || undefined) as typeof p.font.font))}
                >
                  <option value="">Default</option>
                  {['Arial', 'Comic Sans MS', 'Courier New', 'Georgia', 'Impact', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'].map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <input
                  type="color"
                  value={prefs.font.color ?? '#000000'}
                  onInput={(e) => set((p) => (p.font.color = (e.target as HTMLInputElement).value))}
                  title="My text color"
                />
              </div>
            </fieldset>
            <fieldset class="group">
              <legend>Notifications</legend>
              <label class="check">
                <input type="checkbox" checked={prefs.notify} onChange={(e) => set((p) => (p.notify = (e.target as HTMLInputElement).checked))} />
                Pop up a notification for new IMs when MOL is in the background
              </label>
              <button
                class="btn"
                onClick={async () => {
                  try {
                    const ok = await enablePush();
                    setPushMsg(ok ? 'Notifications are on for this device.' : 'Notifications were not allowed. On iPhone, add MOL to your Home Screen first.');
                  } catch (e) {
                    setPushMsg(errorText(e));
                  }
                }}
              >
                Turn on notifications for this device
              </button>
              <div class="muted" style={{ fontSize: '11px', marginTop: '4px' }}>
                {pushMsg || 'Notifications never include the message text; they only say you have a new message.'}
              </div>
            </fieldset>
          </>
        )}
        {tab === 'sounds' &&
          SOUND_LABELS.map(([id, label]) => (
            <div class="row" key={id}>
              <label class="check grow">
                <input type="checkbox" checked={prefs.sounds[id]} onChange={(e) => set((p) => (p.sounds[id] = (e.target as HTMLInputElement).checked))} />
                {label}
              </label>
              <button class="btn" style={{ minWidth: 0 }} onClick={() => playSound(id)}>
                ▶
              </button>
            </div>
          ))}
        {tab === 'privacy' && (
          <>
            <div>People you have blocked can't see you online or send you IMs.</div>
            <div class="list" style={{ minHeight: '120px', marginTop: '6px' }}>
              {[...blocks.value].map((id) => (
                <div class="item" key={id}>
                  <span class="grow">{userName(id)}</span>
                  <button class="btn" style={{ minWidth: 0 }} onClick={() => void setBlocked(id, false)}>
                    Unblock
                  </button>
                </div>
              ))}
              {!blocks.value.size && <div class="item muted">Nobody is blocked.</div>}
            </div>
          </>
        )}
        {tab === 'security' && (
          <>
            <fieldset class="group">
              <legend>Signed-in devices</legend>
              {sessions.map((s) => (
                <div class="row" key={s.id} style={{ marginBottom: '4px' }}>
                  <span class="grow">
                    {s.device} {s.current && <b>(this device)</b>}
                    <br />
                    <span class="muted">Last seen {fmtAgo(s.lastSeen)}</span>
                  </span>
                  {!s.current && (
                    <button class="btn" style={{ minWidth: 0 }} onClick={() => void del(`/api/sessions/${s.id}`).then(() => setSessions(sessions.filter((x) => x.id !== s.id)))}>
                      Sign out
                    </button>
                  )}
                </div>
              ))}
            </fieldset>
            <fieldset class="group">
              <legend>Password and recovery</legend>
              <div class="row" style={{ flexWrap: 'wrap' }}>
                <button class="btn" onClick={() => openWin('password')}>
                  Change password...
                </button>
                <button class="btn" onClick={() => openWin('password', { recovery: true }, { key: 'password-recovery' })}>
                  New recovery code...
                </button>
              </div>
            </fieldset>
            <fieldset class="group">
              <legend>Your safety number</legend>
              <div class="safety">{safetyNumber(getIdentity().signPk, getIdentity().boxPk)}</div>
            </fieldset>
          </>
        )}
      </div>
      <div class="row end pad" style={{ padding: '6px' }}>
        <button class="btn" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Password / recovery code

export function PasswordWindow() {
  const win = useWin();
  const close = useClose();
  const recovery = !!win.props.recovery;
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      if (recovery) {
        const code = await regenerateRecovery(old);
        closeWin(win.id);
        openWin('recovery-code', { code });
        return;
      }
      if (pw.length < 8) throw new Error('Use at least 8 characters.');
      if (pw !== pw2) throw new Error('The new passwords do not match.');
      await changePassword(old, pw);
      setMsg('Password changed. Other devices were signed out.');
      setOld('');
      setPw('');
      setPw2('');
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="pad" onSubmit={submit}>
      <label class="field">
        <span>Current password</span>
        <input class="input" type="password" autoComplete="current-password" value={old} onInput={(e) => setOld((e.target as HTMLInputElement).value)} />
      </label>
      {!recovery && (
        <>
          <label class="field">
            <span>New password</span>
            <input class="input" type="password" autoComplete="new-password" value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">
            <span>Confirm new password</span>
            <input class="input" type="password" autoComplete="new-password" value={pw2} onInput={(e) => setPw2((e.target as HTMLInputElement).value)} />
          </label>
        </>
      )}
      {recovery && <p>This makes a new recovery code. Your old code will stop working.</p>}
      <div class="stage">{msg}</div>
      <div class="row end">
        <button type="button" class="btn" onClick={close}>
          Close
        </button>
        <button class="btn primary" disabled={busy}>
          {recovery ? 'Make new code' : 'Change'}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- Add buddy

export function AddBuddy() {
  const win = useWin();
  const close = useClose();
  const groups = vault.value.groups;
  const [group, setGroup] = useState<string>(win.props.group ?? groups[0]?.name ?? 'Buddies');
  const [filter, setFilter] = useState('');
  const listed = new Set(groups.flatMap((g) => g.ids));
  const people = [...users.value.values()]
    .filter((u) => u.id !== me.value?.id && !listed.has(u.id))
    .filter((u) => u.screenName.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.screenName.localeCompare(b.screenName));
  const add = (u: PublicUser) =>
    updateVault((v) => {
      let g = v.groups.find((x) => x.name === group);
      if (!g) {
        g = { name: group, ids: [] };
        v.groups.push(g);
      }
      g.ids.push(u.id);
      return v;
    });
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '6px', height: '100%' }}>
      <div class="row">
        <span>Add to group:</span>
        <select class="input grow" value={group} onChange={(e) => setGroup((e.target as HTMLSelectElement).value)}>
          {groups.map((g) => (
            <option key={g.name}>{g.name}</option>
          ))}
        </select>
      </div>
      <input class="input" placeholder="Search screen names" value={filter} onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
      <div class="list grow">
        {people.map((u) => (
          <div class="item" key={u.id}>
            <BuddyIcon user={u} size={24} class="pixel" />
            <span class="grow">{u.screenName}</span>
            <button class="btn" style={{ minWidth: 0 }} onClick={() => add(u)}>
              Add
            </button>
          </div>
        ))}
        {!people.length && <div class="item muted">Everyone on MOL is already on your list.</div>}
      </div>
      <div class="row end">
        <button class="btn" onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Chat rooms

export function NewRoom() {
  const win = useWin();
  const close = useClose();
  const [name, setName] = useState(`${me.value?.screenName ?? 'My'}'s Chat`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const c = await createRoom(name.trim());
      closeWin(win.id);
      openWin('room', { convId: c.id }, { key: convWindowKey(c) });
      openWin('invite', { convId: c.id, preselect: win.props.inviteId }, { key: `invite:${c.id}` });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="pad" onSubmit={submit}>
      <label class="field">
        <span>Chat room name</span>
        <input class="input" value={name} maxLength={48} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </label>
      <p class="muted">Only people you invite can join. Messages are end-to-end encrypted, and new members can read the room's history.</p>
      <div class="stage">{error && <span class="err">{error}</span>}</div>
      <div class="row end">
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        <button class="btn primary" disabled={busy}>
          Create
        </button>
      </div>
    </form>
  );
}

export function InviteOut() {
  const win = useWin();
  const close = useClose();
  const c = conversations.value.get(win.props.convId);
  const [sel, setSel] = useState<Set<string>>(new Set(win.props.preselect ? [win.props.preselect] : []));
  const [message, setMessage] = useState('Join me in this chat room.');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  if (!c) return <div class="pad">That room is gone.</div>;
  const candidates = [...users.value.values()]
    .filter((u) => !c.members.includes(u.id) && !c.pending.includes(u.id) && u.id !== me.value?.id)
    .sort((a, b) => Number(b.presence.online) - Number(a.presence.online) || a.screenName.localeCompare(b.screenName));
  const send = async () => {
    setBusy(true);
    const failed: string[] = [];
    for (const id of sel) {
      try {
        await inviteToRoom(c.id, id, message);
      } catch (e) {
        failed.push(`${userName(id)}: ${errorText(e)}`);
      }
    }
    setBusy(false);
    if (failed.length) setStatus(failed.join('\n'));
    else close();
  };
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '6px', height: '100%' }}>
      <b>Invite buddies to "{c.name}"</b>
      <div class="list grow">
        {candidates.map((u) => (
          <label class="item check" key={u.id}>
            <input
              type="checkbox"
              checked={sel.has(u.id)}
              onChange={(e) => {
                const n = new Set(sel);
                (e.target as HTMLInputElement).checked ? n.add(u.id) : n.delete(u.id);
                setSel(n);
              }}
            />
            <BuddyIcon user={u} size={20} class="pixel" />
            <span class="grow">{u.screenName}</span>
            <span class="muted">{u.presence.online ? 'online' : ''}</span>
          </label>
        ))}
        {!candidates.length && <div class="item muted">Everyone is already here.</div>}
      </div>
      <input class="input" value={message} maxLength={300} onInput={(e) => setMessage((e.target as HTMLInputElement).value)} />
      <div class="err" style={{ whiteSpace: 'pre-wrap' }}>
        {status}
      </div>
      <div class="row end">
        <button class="btn" onClick={close}>
          Cancel
        </button>
        <button class="btn primary" disabled={busy || !sel.size} onClick={() => void send()}>
          Send Invite
        </button>
      </div>
    </div>
  );
}

export function InviteIn() {
  const win = useWin();
  const inv = invites.value.find((i) => i.convId === win.props.convId);
  const [busy, setBusy] = useState(false);
  if (!inv) return <div class="pad">This invitation is no longer valid.</div>;
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '8px', height: '100%' }}>
      <div class="row">
        <BuddyIcon user={users.value.get(inv.inviterId)} size={40} class="pixel" />
        <div>
          <b>{userName(inv.inviterId)}</b> invited you to the chat room <b>{inv.name}</b>.
        </div>
      </div>
      {inv.message && <div class="sunken pad">{inv.message}</div>}
      <div class="row end" style={{ marginTop: 'auto' }}>
        <button class="btn" disabled={busy} onClick={() => void declineInvite(inv.convId)}>
          Decline
        </button>
        <button
          class="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await acceptInvite(inv.convId).catch(() => setBusy(false));
          }}
        >
          Accept
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Alert

export function Alert() {
  const win = useWin();
  const close = useClose();
  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '10px', height: '100%' }}>
      <div class="row" style={{ alignItems: 'flex-start' }}>
        <img src="/ui/info.png" width={32} height={32} alt="" />
        <div style={{ whiteSpace: 'pre-wrap' }}>{win.props.text}</div>
      </div>
      <div class="row end" style={{ marginTop: 'auto' }}>
        <button class="btn primary" onClick={close} autoFocus>
          OK
        </button>
      </div>
    </div>
  );
}
