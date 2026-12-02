import { useEffect, useRef, useState } from 'preact/hooks';
import { safetyNumber } from '@mol/shared/crypto';
import { fromB64 } from '@mol/shared/b64';
import type { PublicUser } from '@mol/shared/protocol';
import { plainToRich, type Rich, richToPlain } from '@mol/shared/rich';
import { api, del, errorText, get, put } from '../../lib/api.ts';
import { domToRich } from '../../lib/editor.ts';
import { hasBuiltIn, playSrc, recordVoice, serverSounds, SOUND_SLOTS, type SoundName, soundSrc } from '../../lib/sounds.ts';
import { theme, xpScheme } from '../../lib/theme.ts';
import {
  deleteLibraryItem,
  type LibraryItem,
  libraryUrl,
  libraryVersion,
  listLibrary,
  MAX_SOUND_SECONDS,
  setLibraryShared,
  shareToLibrary,
  soundDuration,
} from '../../lib/library.ts';
import { confirmVisibility } from './Uploads.tsx';
import { NamesEditor } from './Names.tsx';
import { createRoom, inviteToRoom, openIM, setAway, setBlocked, acceptInvite, declineInvite, convWindowKey } from '../../state/chat.ts';
import { changePassword, regenerateRecovery } from '../../state/session.ts';
import { NotifyHelper } from './Notify.tsx';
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
import { IconPicker } from './IconPicker.tsx';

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
        <BuddyIcon user={u} size={96} class="pixel big-icon" />
        <div class="grow">
          <div style={{ fontSize: '18px', fontWeight: 'bold' }}>{u.displayName}</div>
          <div class="screen-name">
            Screen name: <b>{u.screenName}</b>
          </div>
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
            To be sure nobody is in the middle, check that {u.displayName} sees the same number on their Get Info for themselves.
          </div>
        )}
        {changed && (
          <div class="banner-warn" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
            <span>⚠ {u.displayName} ({u.screenName})'s security key changed since you first saw them (usually after a password reset).</span>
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
  const [msg, setMsg] = useState('');
  const [smiley, setSmiley] = useState(false);
  const ed = useRef<HTMLDivElement>(null);
  const meUser = me.value ? users.value.get(me.value.id) : undefined;

  useEffect(() => {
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
            <NamesEditor />
            <div>Tell your buddies about yourself. Everyone on MOL can read your profile.</div>
            <div style={{ position: 'relative', flex: 1, display: 'flex' }}>
              <div ref={ed} class="editor sunken grow" contentEditable role="textbox" aria-label="Profile" style={{ minHeight: '120px' }} />
              {smiley && (
                <SmileyPicker
                  onPick={(id) => {
                    ed.current?.focus();
                    document.execCommand('insertHTML', false, `<img class="smiley" data-smiley="${id}" src="/smileys/${id}.png">`);
                  }}
                  onEmoji={(e) => {
                    ed.current?.focus();
                    document.execCommand('insertText', false, e);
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
              <BuddyIcon user={meUser} size={96} class="pixel big-icon" />
              <div class="grow">Your current buddy icon. Click any icon below to use it.</div>
            </div>
            <IconPicker onMessage={setMsg} />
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

function SoundsTab() {
  const prefs = vault.value.prefs;
  const [lib, setLib] = useState<LibraryItem[]>([]);
  const [msg, setMsg] = useState('');
  const [share, setShare] = useState(false);
  const [recording, setRecording] = useState<{ slot: SoundName; left: number } | null>(null);
  const [showExtras, setShowExtras] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<SoundName>('door-open');
  const reload = () => void listLibrary('sound').then(setLib).catch(() => undefined);
  useEffect(reload, [libraryVersion.value]);
  const set = (fn: (p: typeof prefs) => void) =>
    updateVault((v) => {
      fn(v.prefs);
      return v;
    });
  const choose = (slot: SoundName, id: string | undefined) => set((p) => (p.soundChoice = { ...(p.soundChoice ?? {}), [slot]: id }));
  const save = async (slot: SoundName, blob: Blob, name: string) => {
    setMsg('');
    try {
      const secs = await soundDuration(blob);
      if (secs > MAX_SOUND_SECONDS + 0.5) throw new Error(`Sounds can be up to ${MAX_SOUND_SECONDS} seconds long.`);
      const item = await shareToLibrary('sound', blob, name, { shared: share });
      choose(slot, item.id);
      setMsg(share ? `Shared "${item.name}" with everyone and set it.` : `Saved "${item.name}" (only you can use it) and set it.`);
      reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const record = async (slot: SoundName) => {
    try {
      const blob = await recordVoice(5, (left) => setRecording({ slot, left }));
      setRecording(null);
      await save(slot, blob, `${SOUND_SLOTS.find((s) => s.id === slot)!.label.split(' (')[0]} (my voice)`);
    } catch (e) {
      setRecording(null);
      setMsg(e instanceof DOMException ? 'MOL needs microphone permission to record.' : errorText(e));
    }
  };
  const slots = SOUND_SLOTS.filter((s) => showExtras || !s.extra);
  return (
    <>
      <div class="muted" style={{ fontSize: '11px', marginBottom: '6px' }}>
        Pick a sound for each event, press Test to hear it, or load your own file. Your own sounds are private unless you choose to share
        them.
      </div>
      {slots.map(({ id, label, voice }) => {
        const choice = prefs.soundChoice?.[id] ?? '';
        const src = soundSrc(id, choice || undefined);
        return (
          <div class="row sound-row" key={id} data-slot={id}>
            <label class="check grow" style={{ minWidth: '190px' }}>
              <input type="checkbox" checked={prefs.sounds[id] !== false} onChange={(e) => set((p) => (p.sounds[id] = (e.target as HTMLInputElement).checked))} />
              {label}
            </label>
            <select class="input" style={{ width: '150px' }} aria-label={`Sound for ${label}`} value={choice} onChange={(e) => choose(id, (e.target as HTMLSelectElement).value || undefined)}>
              <option value="">
                {serverSounds.value[id] ? `Server default (${serverSounds.value[id]!.name})` : hasBuiltIn(id) ? 'MOL default' : '(none)'}
              </option>
              {lib.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.ownerId === me.value?.id ? (s.shared ? ' (mine, shared)' : ' (mine)') : ` (${userName(s.ownerId)})`}
                </option>
              ))}
            </select>
            <button class="btn" style={{ minWidth: 0 }} disabled={!src} aria-label={`Test ${label}`} onClick={() => playSrc(src)}>
              ▶ Test
            </button>
            {choice && (serverSounds.value[id] || hasBuiltIn(id)) && (
              <button class="btn" style={{ minWidth: 0 }} title="Drop your own sound for this event" onClick={() => choose(id, undefined)}>
                Use {serverSounds.value[id] ? 'server' : 'MOL'} default
              </button>
            )}
            <button
              class="btn"
              style={{ minWidth: 0 }}
              title="Load a sound file for this event"
              onClick={() => {
                target.current = id;
                fileRef.current?.click();
              }}
            >
              Load...
            </button>
            {voice && (
              <button class="btn" style={{ minWidth: 0 }} disabled={!!recording} onClick={() => void record(id)}>
                {recording?.slot === id ? `● ${recording.left}s` : '● Record'}
              </button>
            )}
          </div>
        );
      })}
      <div class="row" style={{ marginTop: '6px', flexWrap: 'wrap' }}>
        <label class="check">
          <input type="checkbox" checked={showExtras} onChange={(e) => setShowExtras((e.target as HTMLInputElement).checked)} />
          Show extra sounds
        </label>
        <label class="check">
          <input type="checkbox" checked={share} onChange={(e) => setShare((e.target as HTMLInputElement).checked)} />
          Share sounds I load or record with everyone on MOL
        </label>
      </div>
      <div class="muted" style={{ fontSize: '11px' }}>
        WAV, MP3 or OGG, up to 10 seconds and 1 MB. Voice lines record up to 5 seconds.
      </div>
      {lib.some((s) => s.ownerId === me.value?.id || me.value?.isAdmin) && (
        <fieldset class="group" style={{ marginTop: '6px' }}>
          <legend>Your sounds</legend>
          {lib
            .filter((s) => s.ownerId === me.value?.id || me.value?.isAdmin)
            .map((s) => (
              <div class="row" key={s.id}>
                <span class="grow">
                  {s.name} <span class="muted">({s.shared ? 'shared' : 'only you'}{s.ownerId !== me.value?.id ? `, ${userName(s.ownerId)}` : ''})</span>
                </span>
                <button class="btn" style={{ minWidth: 0 }} onClick={() => playSrc(libraryUrl(s.id))}>
                  ▶
                </button>
                <button
                  class="btn"
                  style={{ minWidth: 0 }}
                  aria-label={`${s.shared ? 'Make private' : 'Share'} ${s.name}`}
                  onClick={() =>
                    confirmVisibility([s.name], !s.shared) &&
                    void setLibraryShared([s.id], !s.shared)
                      .then(() => setMsg(s.shared ? `"${s.name}" is private now.` : `"${s.name}" is shared with everyone.`))
                      .catch((e) => setMsg(errorText(e)))
                  }
                >
                  {s.shared ? 'Make private' : 'Share'}
                </button>
                <button class="btn" style={{ minWidth: 0 }} onClick={() => void deleteLibraryItem(s.id).then(reload)}>
                  Delete
                </button>
              </div>
            ))}
          <button class="link" onClick={() => openWin('uploads', { kind: 'sound' })}>
            My Uploads...
          </button>
        </fieldset>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.wav,.mp3,.ogg"
        hidden
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          const f = t.files?.[0];
          t.value = '';
          if (f) void save(target.current, f, f.name.replace(/\.[^.]+$/, ''));
        }}
      />
      <div class="ok">{msg}</div>
    </>
  );
}
interface SessionRow {
  id: string;
  device: string;
  lastSeen: number;
  current: boolean;
}

export function Prefs() {
  const win = useWin();
  const close = useClose();
  const [tab, setTab] = useState<'general' | 'appearance' | 'sounds' | 'privacy' | 'security'>(win.props.tab ?? 'general');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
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
        {(['general', 'appearance', 'sounds', 'privacy', 'security'] as const).map((t) => (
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
                <input
                  type="checkbox"
                  checked={!!prefs.smallListIcons}
                  onChange={(e) => set((p) => (p.smallListIcons = (e.target as HTMLInputElement).checked))}
                />
                Small buddy icons in the Buddy List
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
              <NotifyHelper />
            </fieldset>
          </>
        )}
        {tab === 'appearance' && (
          <>
            <fieldset class="group">
              <legend>Theme</legend>
              {(
                [
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                  ['system', 'Match device'],
                ] as const
              ).map(([v, label]) => (
                <label class="check" key={v}>
                  <input type="radio" name="theme" checked={(prefs.theme ?? theme.value) === v} onChange={() => set((p) => (p.theme = v))} />
                  {label}
                </label>
              ))}
              <div class="muted" style={{ fontSize: '11px' }}>
                Saved with your account, so it follows you to every device. In Dark, hard-to-read message colors are shown lighter.
              </div>
            </fieldset>
            <fieldset class="group">
              <legend>Color scheme</legend>
              {(
                [
                  ['blue', 'Blue (default)'],
                  ['olive', 'Olive Green'],
                  ['silver', 'Silver'],
                ] as const
              ).map(([v, label]) => (
                <label class="check" key={v}>
                  <input
                    type="radio"
                    name="xp-scheme"
                    checked={(prefs.xpScheme ?? xpScheme.value) === v}
                    disabled={theme.value === 'dark'}
                    onChange={() => set((p) => (p.xpScheme = v))}
                  />
                  {label}
                </label>
              ))}
              <div class="muted" style={{ fontSize: '11px' }}>
                Title bars, taskbar and Start menu colors for the Light theme.
              </div>
            </fieldset>
          </>
        )}
        {tab === 'sounds' && <SoundsTab />}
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
    .filter((u) => `${u.displayName} ${u.screenName}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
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
            <span class="grow" title={u.screenName}>
              {u.displayName}
            </span>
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
  const [name, setName] = useState(`${me.value?.displayName ?? 'My'}'s Chat`);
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
    .sort((a, b) => Number(b.presence.online) - Number(a.presence.online) || a.displayName.localeCompare(b.displayName));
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
            <span class="grow" title={u.screenName}>
              {u.displayName}
            </span>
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
        <BuddyIcon user={users.value.get(inv.inviterId)} size={48} class="pixel big-icon" />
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
