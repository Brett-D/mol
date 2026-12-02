import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { errorText, get } from '../../lib/api.ts';
import { type LibraryItem, libraryUrl, libraryVersion, listLibrary, shareToLibrary, stripPhotoMetadata } from '../../lib/library.ts';
import { me } from '../../state/store.ts';
import { isPhone, useOutsideClose } from '../components/common.tsx';
import { IconBrowser, notePick, useIconEntries } from './IconBrowser.tsx';

/**
 * The GIF picker: recent picks, buddy icons, the shared library, your own GIFs and (if the server has
 * a GIPHY key) GIPHY search. Whatever you pick is fetched once and sent end-to-end encrypted like any
 * other picture, so the people you send it to never contact GIPHY.
 */
type Tab = 'recent' | 'icons' | 'library' | 'mine' | 'search';

interface Pickable {
  /** Same-origin URL of the file to send. */
  src: string;
  /** Smaller preview for the grid (defaults to src). */
  preview?: string;
  name: string;
  /** Pick-count key for buddy icons and library items. */
  key?: string;
}

interface GifPage {
  items: { id: string; title: string; w: number; h: number; preview: string; full: string }[];
  next: number | null;
  busy?: true;
}

/** Per account, so people sharing a browser don't see each other's picks. */
const recentKey = () => `mol.gif.recent.${me.value?.id ?? ''}`;
const RECENT_MAX = 24;

function loadRecent(): Pickable[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey()) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.src === 'string' && x.src.startsWith('/')).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function remember(p: Pickable) {
  const list = [p, ...loadRecent().filter((x) => x.src !== p.src)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(recentKey(), JSON.stringify(list));
  } catch {
    /* storage full or blocked */
  }
}

let searchConfig: Promise<boolean> | null = null;
const searchAvailable = () => (searchConfig ??= get<{ search: boolean }>('/api/gifs/config').then((c) => c.search, () => false));

function Grid({ items, onPick, empty }: { items: Pickable[] | null; onPick: (p: Pickable) => void; empty: string }) {
  if (items === null) return <div class="muted gp-note">Loading...</div>;
  if (!items.length) return <div class="muted gp-note">{empty}</div>;
  return (
    <div class="gp-grid">
      {items.map((p) => (
        <button key={p.src} title={p.name} onClick={() => onPick(p)}>
          <img src={p.preview ?? p.src} alt={p.name} loading="lazy" />
        </button>
      ))}
    </div>
  );
}

function GiphySearch({ onPick }: { onPick: (p: Pickable) => void }) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<GifPage['items'] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 450);
    return () => clearTimeout(t);
  }, [typed]);
  const load = async (offset: number) => {
    const mySeq = ++seq.current;
    setLoading(true);
    try {
      const page = await get<GifPage>(q ? `/api/gifs/search?q=${encodeURIComponent(q)}&offset=${offset}` : `/api/gifs/trending?offset=${offset}`);
      if (mySeq !== seq.current) return;
      setItems((cur) => (offset && cur ? [...cur, ...page.items] : page.items));
      setNext(page.next);
      setNote(page.busy ? 'GIF search is busy right now, so here are some popular ones. Try again in a few minutes.' : '');
    } catch (e) {
      if (mySeq === seq.current) setNote(errorText(e));
    } finally {
      if (mySeq === seq.current) setLoading(false);
    }
  };
  useEffect(() => {
    setItems(null);
    void load(0);
  }, [q]);
  return (
    <>
      <input
        type="search"
        class="gp-search"
        placeholder="Search GIPHY"
        aria-label="Search GIPHY"
        value={typed}
        autoFocus={!isPhone()}
        onInput={(e) => setTyped((e.target as HTMLInputElement).value)}
      />
      {note && <div class="muted gp-note">{note}</div>}
      <Grid
        items={items && items.map((g) => ({ src: g.full, preview: g.preview, name: g.title || 'GIF' }))}
        onPick={onPick}
        empty={q ? `No GIFs found for "${q}".` : 'Nothing to show right now.'}
      />
      {next !== null && (
        <button class="link gp-more" disabled={loading} onClick={() => void load(next)}>
          {loading ? 'Loading...' : 'More GIFs'}
        </button>
      )}
      <div class="gp-giphy">
        <span class="muted">Search words go to GIPHY. The GIF you pick is sent end-to-end encrypted.</span>
        <b class="gp-powered">Powered by GIPHY</b>
      </div>
    </>
  );
}

/** `onSend` resolves to how many files were really sent (0 if the upload failed). */
export function GifPicker({ onSend, onClose }: { onSend: (file: File) => Promise<number>; onClose: () => void }) {
  const ref = useOutsideClose(true, onClose);
  const [tab, setTab] = useState<Tab>(() => (loadRecent().length ? 'recent' : 'icons'));
  const [canSearch, setCanSearch] = useState(false);
  const [pictures, setPictures] = useState<LibraryItem[] | null>(null);
  const [msg, setMsg] = useState('');
  const [shareUpload, setShareUpload] = useState(false);
  const [busy, setBusy] = useState(false);
  const up = useRef<HTMLInputElement>(null);
  const icons = useIconEntries();
  const swipeStart = useRef<number | null>(null);
  useEffect(() => void searchAvailable().then(setCanSearch), []);
  // On the desktop the picker opens upward inside the window: fit it in the space above the message box.
  const [maxH, setMaxH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current as HTMLElement | null;
    if (!el || isPhone()) return;
    const fit = () => {
      const anchor = el.parentElement?.getBoundingClientRect();
      const box = (el.closest('.xp-body, .xp-window') as HTMLElement | null)?.getBoundingClientRect();
      if (anchor && box) setMaxH(Math.max(160, Math.min(420, anchor.top - box.top - 4)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    const win = el.closest('.xp-window');
    if (win) ro.observe(win);
    return () => ro.disconnect();
  }, []);
  const reload = () => void listLibrary('picture').then(setPictures).catch((e) => setMsg(errorText(e)));
  useEffect(reload, [libraryVersion.value]);

  const send = async (p: Pickable) => {
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch(p.src, { credentials: 'same-origin' });
      if (!r.ok) throw new Error('That GIF could not be loaded. Try another one.');
      const blob = await r.blob();
      const ext = (blob.type.split('/')[1] ?? 'gif').replace('jpeg', 'jpg');
      const base = p.name.replace(/[\\/:*?"<>|]+/g, '').slice(0, 40).trim() || 'GIF';
      onClose();
      // Only a GIF that was really sent counts as recent and towards Popular.
      const sent = await onSend(new File([blob], `${base}.${ext}`, { type: blob.type || 'image/gif' }));
      if (sent) {
        remember({ src: p.src, preview: p.preview, name: p.name, key: p.key });
        if (p.key) notePick(p.key);
      }
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = async (f: File) => {
    setMsg('');
    try {
      const clean = await stripPhotoMetadata(f);
      await shareToLibrary('picture', clean, f.name.replace(/\.[^.]+$/, ''), { shared: shareUpload });
      reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  const myId = me.value?.id;
  const libPick = (it: LibraryItem): Pickable => ({ src: libraryUrl(it.id), name: it.name, key: `lib:${it.id}` });
  const shared = pictures && pictures.filter((it) => it.shared).map(libPick);
  const mine = pictures && pictures.filter((it) => it.ownerId === myId).map(libPick);
  const tabs: [Tab, string][] = [
    ['recent', 'Recent'],
    ['icons', 'Buddy Icons'],
    ['library', 'Library'],
    ['mine', 'My GIFs'],
    ...(canSearch ? [['search', 'Search'] as [Tab, string]] : []),
  ];

  return (
    <div
      class="picker gifs"
      ref={ref}
      role="dialog"
      aria-label="GIFs and pictures"
      style={{ bottom: '100%', left: '4px', ...(maxH ? { maxHeight: `${maxH}px` } : {}) }}
      onTouchStart={(e) => void (swipeStart.current = (e.target as HTMLElement).closest('.gp-tabs') ? e.touches[0].clientY : null)}
      onTouchEnd={(e) => {
        if (swipeStart.current !== null && e.changedTouches[0].clientY - swipeStart.current > 60) onClose();
        swipeStart.current = null;
      }}
    >
      <div class="gp-tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} class={`gp-tab ${tab === id ? 'on' : ''}`} data-gif-tab={id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div class="gp-body">
        {tab === 'recent' && <Grid items={loadRecent()} onPick={(p) => void send(p)} empty="GIFs and icons you send show up here." />}
        {tab === 'icons' && (
          <IconBrowser
            entries={icons.entries}
            popularity={icons.popularity}
            perPage={isPhone() ? 12 : 15}
            onPick={(e) => void send({ src: e.src, name: e.caption, key: e.key })}
          />
        )}
        {tab === 'library' && (
          <>
            <Grid items={shared} onPick={(p) => void send(p)} empty="Nothing shared yet. Be the first!" />
            <div class="row gp-actions">
              <button
                class="btn"
                onClick={() => {
                  setShareUpload(true);
                  up.current?.click();
                }}
              >
                Share a picture...
              </button>
              <span class="muted">Everyone on MOL can see and use it.</span>
            </div>
          </>
        )}
        {tab === 'mine' && (
          <>
            <Grid items={mine} onPick={(p) => void send(p)} empty="Upload GIFs to keep them handy here." />
            <div class="row gp-actions">
              <button
                class="btn"
                onClick={() => {
                  setShareUpload(false);
                  up.current?.click();
                }}
              >
                Upload a GIF...
              </button>
              <span class="muted">Only you can see these (share them from My Uploads).</span>
            </div>
          </>
        )}
        {tab === 'search' && canSearch && <GiphySearch onPick={(p) => void send(p)} />}
      </div>
      {busy && <div class="muted gp-note">Getting it ready...</div>}
      {msg && <div class="err">{msg}</div>}
      <input
        ref={up}
        type="file"
        accept="image/gif,image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          const f = t.files?.[0];
          t.value = '';
          if (f) void upload(f);
        }}
      />
    </div>
  );
}
