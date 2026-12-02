import { useEffect, useRef, useState } from 'preact/hooks';
import { WallpaperPositions } from '@mol/shared/protocol';
import { type LibraryItem, libraryVersion, listLibrary, shareToLibrary, stripPhotoMetadata } from '../../lib/library.ts';
import { me, userName } from '../../state/store.ts';
import {
  adminWallpaper,
  BUILTIN_WALLPAPERS,
  changeWallpaper,
  DEFAULT_LOOK,
  loadWallpaper,
  restoreWallpaper,
  voteWallpaper,
  wallInfo,
  wallLook,
  type WallpaperLook,
  wallpaperError,
  wallpaperName,
  wallpaperStyle,
} from '../../state/wallpaper.ts';
import { fmtAgo, useClose } from '../components/common.tsx';

const POSITION_NAMES: Record<(typeof WallpaperPositions)[number], string> = { center: 'Center', tile: 'Tile', stretch: 'Stretch', fill: 'Fill' };
const ACTION_NAMES: Record<string, string> = { changed: 'changed', restored: 'restored', undone: 'undid', reverted: 'voted back', admin: 'admin' };

/** A tiny monitor that shows exactly what the desktop will look like (the real desktop size, scaled down). */
export function MonitorPreview({ look }: { look: WallpaperLook }) {
  const w = window.innerWidth;
  const h = Math.max(200, window.innerHeight - 30);
  const scale = 152 / w;
  return (
    <div class="monitor" aria-hidden="true">
      <div class="monitor-screen" style={{ width: '152px', height: `${Math.round(h * scale)}px` }}>
        <div style={{ ...wallpaperStyle(look), width: `${w}px`, height: `${h}px`, transform: `scale(${scale})`, transformOrigin: '0 0' }} />
      </div>
      <div class="monitor-stand" />
    </div>
  );
}

export function DisplayProperties() {
  const close = useClose();
  const [tab, setTab] = useState<'desktop' | 'history'>('desktop');
  const [draft, setDraftState] = useState<WallpaperLook>(wallLook.value);
  // Once the user picks something, a slow load of the current wallpaper must not overwrite it.
  const touched = useRef(false);
  const setDraft: typeof setDraftState = (v) => {
    touched.current = true;
    setDraftState(v);
  };
  const [pics, setPics] = useState<LibraryItem[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const info = wallInfo.value;
  const signedIn = !!me.value;
  const locked = !!info?.locked && !me.value?.isAdmin;
  const waitMin = info && info.nextChangeAt > Date.now() ? Math.ceil((info.nextChangeAt - Date.now()) / 60000) : 0;
  const cur = wallLook.value;
  const dirty = draft.source !== cur.source || draft.position !== cur.position || draft.color.toLowerCase() !== cur.color.toLowerCase();

  useEffect(() => {
    if (!signedIn) return;
    void loadWallpaper()
      .then((s) => !touched.current && setDraftState(s.current ?? DEFAULT_LOOK))
      .catch((e) => setMsg(wallpaperError(e)));
  }, [signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    void listLibrary('picture')
      .then((l) => setPics(l.filter((p) => p.shared)))
      .catch(() => undefined);
  }, [signedIn, libraryVersion.value]);

  const run = async (fn: () => Promise<void>, ok = '') => {
    setBusy(true);
    setMsg('');
    try {
      await fn();
      if (ok) setMsg(ok);
      return true;
    } catch (e) {
      setMsg(wallpaperError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const apply = () => (dirty ? run(() => changeWallpaper(draft), 'Everyone on MOL now sees this wallpaper.') : Promise.resolve(true));

  const browse = async (f: File | undefined) => {
    if (!f) return;
    await run(async () => {
      const clean = await stripPhotoMetadata(f);
      const item = await shareToLibrary('picture', clean, f.name.replace(/\.[^.]+$/, '') || 'Wallpaper', { shared: true, category: 'Wallpaper' });
      setPics((p) => [item, ...p.filter((x) => x.id !== item.id)]);
      setDraft((d) => ({ ...d, source: `lib:${item.id}`, position: 'fill' }));
    }, 'Uploaded. Press Apply to make it the wallpaper.');
  };

  if (!signedIn) {
    return (
      <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'center' }}>
        <MonitorPreview look={cur} />
        <div>The MOL desktop wallpaper is shared by everyone. Sign on to MOL to change it.</div>
        <button class="btn" onClick={close}>
          OK
        </button>
      </div>
    );
  }

  const options = [
    ...BUILTIN_WALLPAPERS.map((b) => ({ id: b.id, name: b.name })),
    ...pics.map((p) => ({ id: `lib:${p.id}`, name: `${p.name} (from ${userName(p.ownerId)})` })),
  ];
  if (!options.some((o) => o.id === draft.source)) options.push({ id: draft.source, name: wallpaperName(draft.source) });

  return (
    <div class="display-props" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="tabs">
        <button class={tab === 'desktop' ? 'active' : ''} onClick={() => setTab('desktop')}>
          Desktop
        </button>
        <button class={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
          History
        </button>
      </div>
      <div class="tab-panel pad" style={{ overflow: 'auto', gap: '6px' }}>
        {tab === 'desktop' && (
          <>
            <MonitorPreview look={locked ? cur : draft} />
            <div class="muted" style={{ textAlign: 'center' }}>
              Everyone on the MOL desktop shares one wallpaper.
              {info?.current && (
                <>
                  {' '}
                  {info.current.changedBy ? userName(info.current.changedBy) : 'MOL'} {ACTION_NAMES[info.current.action] ?? 'changed'} it {fmtAgo(info.current.createdAt)}.
                </>
              )}
            </div>
            {locked && (
              <div class="locked-note" role="status">
                🔒 Locked by admin
              </div>
            )}
            <fieldset class="group" disabled={locked || busy}>
              <legend>Background</legend>
              <select
                class="wall-list"
                size={6}
                aria-label="Background"
                value={locked ? cur.source : draft.source}
                onChange={(e) => setDraft({ ...draft, source: (e.target as HTMLSelectElement).value })}
              >
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              <div class="row" style={{ marginTop: '6px', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                <button class="btn" onClick={() => fileRef.current?.click()}>
                  Browse...
                </button>
                <label>
                  Position:{' '}
                  <select
                    aria-label="Position"
                    value={draft.position}
                    onChange={(e) => setDraft({ ...draft, position: (e.target as HTMLSelectElement).value as WallpaperLook['position'] })}
                  >
                    {WallpaperPositions.map((p) => (
                      <option key={p} value={p}>
                        {POSITION_NAMES[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Color:{' '}
                  <input
                    type="color"
                    aria-label="Background color"
                    value={draft.color}
                    onInput={(e) => setDraft({ ...draft, color: (e.target as HTMLInputElement).value })}
                  />
                </label>
              </div>
              <div class="muted" style={{ marginTop: '4px' }}>
                Pictures you upload here go into the shared MOL library. Everyone on MOL can see and use them.
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                hidden
                onChange={(e) => {
                  const input = e.target as HTMLInputElement;
                  void browse(input.files?.[0]);
                  input.value = '';
                }}
              />
            </fieldset>
            {waitMin > 0 && !locked && (
              <div class="muted">You can change the wallpaper again in {waitMin} minute{waitMin === 1 ? '' : 's'}.</div>
            )}
            {info?.current && info.current.changedBy !== me.value?.id && !info.locked && (
              <div class="row" style={{ alignItems: 'center', gap: '6px' }}>
                <button class="btn" disabled={busy || info.myVote} onClick={() => void run(voteWallpaper, 'Thanks, your vote counted.')}>
                  👎 Thumbs down
                </button>
                <span class="muted">
                  {info.votes} of {info.threshold} votes change it back.
                </span>
              </div>
            )}
            {msg && <div role="status">{msg}</div>}
          </>
        )}
        {tab === 'history' && (
          <table class="grid wall-history">
            <thead>
              <tr>
                <th />
                <th>Wallpaper</th>
                <th>Who</th>
                <th>When</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(info?.history ?? []).map((h, i) => (
                <tr key={h.id}>
                  <td>
                    <div class="wall-thumb" style={wallpaperStyle({ ...h, position: h.position === 'tile' ? 'tile' : 'fill' })} />
                  </td>
                  <td>{wallpaperName(h.source)}</td>
                  <td>
                    {h.changedBy ? userName(h.changedBy) : 'Votes'} <span class="muted">({ACTION_NAMES[h.action] ?? h.action})</span>
                  </td>
                  <td>{fmtAgo(h.createdAt)}</td>
                  <td>
                    {i === 0 ? (
                      <i>Current</i>
                    ) : (
                      <button class="btn" disabled={locked || busy} onClick={() => void run(() => restoreWallpaper(h.id), 'Restored.')}>
                        Restore
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!info?.history.length && (
                <tr>
                  <td colSpan={5}>Nobody has changed the wallpaper yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        {tab === 'history' && msg && <div role="status">{msg}</div>}
      </div>
      <div class="row pad" style={{ justifyContent: 'flex-end', gap: '6px' }}>
        <button class="btn" disabled={busy} onClick={() => void apply().then((ok) => ok && close())}>
          OK
        </button>
        <button class="btn" onClick={close}>
          Cancel
        </button>
        <button class="btn" disabled={!dirty || locked || busy} onClick={() => void apply()}>
          Apply
        </button>
      </div>
    </div>
  );
}

/** Admin controls (Admin → Wallpaper). */
export function WallpaperAdmin() {
  const [msg, setMsg] = useState('');
  const info = wallInfo.value;
  useEffect(() => {
    void loadWallpaper().catch((e) => setMsg(wallpaperError(e)));
  }, []);
  if (!info) return <div>{msg || 'Loading...'}</div>;
  const save = (b: Parameters<typeof adminWallpaper>[0]) =>
    adminWallpaper(b)
      .then(() => setMsg('Saved.'))
      .catch((e) => setMsg(wallpaperError(e)));
  const prev = info.history[1];
  return (
    <>
      <div>Everyone in Windows XP mode shares one desktop wallpaper. Anyone can change it from Display Properties.</div>
      <MonitorPreview look={wallLook.value} />
      <fieldset class="group">
        <legend>Rules</legend>
        <label class="check">
          <input type="checkbox" checked={info.locked} onChange={(e) => void save({ locked: (e.target as HTMLInputElement).checked })} />
          Lock the wallpaper (only admins can change it)
        </label>
        <label class="row" style={{ gap: '6px', alignItems: 'center' }}>
          Each person can change it once every
          <input
            type="number"
            min={0}
            max={1440}
            style={{ width: '56px' }}
            value={info.cooldownMin}
            onChange={(e) => void save({ cooldownMin: Number((e.target as HTMLInputElement).value) })}
          />
          minutes
        </label>
        <label class="row" style={{ gap: '6px', alignItems: 'center', whiteSpace: 'nowrap' }}>
          Change it back after
          <input
            type="number"
            min={1}
            max={100}
            style={{ width: '56px' }}
            aria-label="Thumbs-down votes needed"
            onChange={(e) => void save({ threshold: Number((e.target as HTMLInputElement).value) })}
            value={info.voteSetting}
          />
          thumbs-downs
        </label>
        <div class="muted">Or a majority of people online, whichever is smaller. Right now it takes {info.threshold}.</div>
      </fieldset>
      <div class="row" style={{ gap: '6px' }}>
        <button class="btn" disabled={!prev} onClick={() => prev && void restoreWallpaper(prev.id).then(() => setMsg('Reverted.')).catch((e) => setMsg(wallpaperError(e)))}>
          Revert to the previous wallpaper
        </button>
      </div>
      <div class="muted">Uploaded wallpapers are pictures in the shared library; remove them on the Library tab.</div>
      {msg && <div role="status">{msg}</div>}
    </>
  );
}
