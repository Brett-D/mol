import { useRef, useState } from 'preact/hooks';
import { api, errorText } from '../../lib/api.ts';
import { prepareBuddyIcon } from '../../lib/images.ts';
import { deleteLibraryItem, type LibraryItem, libraryUrl, shareToLibrary } from '../../lib/library.ts';
import { openWin } from '../../state/windows.ts';
import { me, userName } from '../../state/store.ts';
import { BatchIconUpload } from './BatchIconUpload.tsx';
import { IconBrowser, notePick, useIconEntries } from './IconBrowser.tsx';

interface IconInfo {
  id: string;
  caption: string;
  category: string;
  popular?: boolean;
}
interface IconIndex {
  categories: { id: string; title: string }[];
  icons: IconInfo[];
}

/** The six classics shown first in "All Buddy Icons", in this order. */
const TOP_ROW = ['paintball-buddy', 'can-man', 'add', 'spaz', 'pothead', 'punk-band'];
const PER_PAGE = 6;

interface Tile {
  key: string;
  src: string;
  caption: string;
  title?: string;
  libraryId?: string;
  ownerId?: string;
}

function Section({ title, tiles, onPick, onDelete }: { title: string; tiles: Tile[]; onPick: (t: Tile) => void; onDelete?: (t: Tile) => void }) {
  const [page, setPage] = useState(0);
  if (!tiles.length) return null;
  const pages = Math.ceil(tiles.length / PER_PAGE);
  // Deleting the last icon on the last page shrinks the list; stay on a page that still exists.
  const cur = Math.min(page, pages - 1);
  const shown = tiles.slice(cur * PER_PAGE, cur * PER_PAGE + PER_PAGE);
  return (
    <section class="bi-section" data-section={title}>
      <h3>{title}</h3>
      <div class="bi-row">
        {shown.map((t) => (
          <div class="bi-tile-wrap" key={t.key}>
            <button class="bi-tile" title={t.title ?? t.caption} onClick={() => onPick(t)} data-icon={t.key}>
              <img src={t.src} alt="" width={48} height={48} loading="lazy" />
              <span class="bi-caption">{t.caption}</span>
            </button>
            {onDelete && t.libraryId && (t.ownerId === me.value?.id || me.value?.isAdmin) && (
              <button class="bi-del" title="Remove from the library" onClick={() => onDelete(t)}>
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      {pages > 1 && (
        <button class="link bi-more" onClick={() => setPage((cur + 1) % pages)}>
          {cur + 1 < pages ? 'Click for more' : 'Back to the start'} ({cur + 1}/{pages})
        </button>
      )}
    </section>
  );
}

export function IconPicker({ onMessage }: { onMessage: (m: string) => void }) {
  const { entries, index, library: shared, popularity, reload: loadShared } = useIconEntries();
  const [share, setShare] = useState(false);
  const [batch, setBatch] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const setIcon = async (blob: Blob, label: string): Promise<boolean> => {
    try {
      await api('PUT', '/api/icon', blob);
      onMessage(`Your buddy icon is now "${label}".`);
      return true;
    } catch (e) {
      onMessage(errorText(e));
      return false;
    }
  };
  const pick = async (t: Tile) => {
    const blob = await (await fetch(t.src, { credentials: 'same-origin' })).blob();
    if (await setIcon(blob, t.caption)) notePick(t.libraryId ? `lib:${t.libraryId}` : `b:${t.key}`);
  };
  const pickEntry = (e: { key: string; src: string; caption: string; libraryId?: string }) => void pick({ key: e.libraryId ? `lib-${e.libraryId}` : e.key.slice(2), src: e.src, caption: e.caption, libraryId: e.libraryId });
  const upload = async (f: File) => {
    try {
      const icon = await prepareBuddyIcon(f);
      await setIcon(icon, f.name);
      if (share) {
        await shareToLibrary('icon', icon, f.name.replace(/\.[^.]+$/, ''), { shared: true });
        loadShared();
        onMessage('Buddy icon updated and shared with everyone.');
      }
    } catch (e) {
      onMessage(errorText(e));
    }
  };

  const builtIn = (i: IconInfo): Tile => ({ key: i.id, src: `/buddyicons/${i.id}.gif`, caption: i.caption });
  const all = index
    ? [...TOP_ROW.map((id) => index.icons.find((i) => i.id === id)).filter((i): i is IconInfo => !!i), ...index.icons.filter((i) => !TOP_ROW.includes(i.id))]
    : [];
  const myId = me.value?.id;
  const libTile = (s: LibraryItem, caption: string): Tile => ({
    key: `lib-${s.id}`,
    src: libraryUrl(s.id),
    caption,
    title: s.shared ? `Shared by ${userName(s.ownerId)}` : 'Only you can see this one',
    libraryId: s.id,
    ownerId: s.ownerId,
  });
  const mine = shared.filter((s) => s.ownerId === myId);
  const myCats = [...new Set(mine.map((s) => s.category ?? ''))].sort();
  const allCats = [...new Set([...(index?.categories.filter((c) => c.id !== 'popular').map((c) => c.title.replace(/ Buddy Icons$/, '')) ?? []), ...shared.map((s) => s.category).filter((c): c is string => !!c)])];
  const community: Tile[] = shared.filter((s) => s.ownerId !== myId).map((s) => ({
    key: `lib-${s.id}`,
    src: libraryUrl(s.id),
    caption: userName(s.ownerId),
    title: `${s.name}, shared by ${userName(s.ownerId)}`,
    libraryId: s.id,
    ownerId: s.ownerId,
  }));
  const del = (t: { libraryId?: string }) => void deleteLibraryItem(t.libraryId!).then(loadShared);

  const sections = (
    <>
      {!index && <div class="muted">Loading...</div>}
      <Section title="All Buddy Icons" tiles={all.map(builtIn)} onPick={(t) => void pick(t)} />
      {index?.categories
        .filter((c) => c.id !== 'popular')
        .map((c) => (
          <Section key={c.id} title={c.title} tiles={index.icons.filter((i) => i.category === c.id).map(builtIn)} onPick={(t) => void pick(t)} />
        ))}
      {myCats.map((c) => (
        <Section
          key={`mine-${c}`}
          title={c ? `My Icons: ${c}` : 'My Icons'}
          tiles={mine.filter((s) => (s.category ?? '') === c).map((s) => libTile(s, s.name))}
          onPick={(t) => void pick(t)}
          onDelete={del}
        />
      ))}
      <Section title="Uploaded by Friends" tiles={community} onPick={(t) => void pick(t)} onDelete={del} />
    </>
  );

  return (
    <div class="bi-page">
      <h2>Most Popular Buddy Icons</h2>
      <IconBrowser entries={entries} popularity={popularity} onPick={pickEntry} onDelete={del} idle={sections} />
      <fieldset class="group">
        <legend>Your own icon</legend>
        <div class="row" style={{ flexWrap: 'wrap' }}>
          <button class="btn" onClick={() => fileRef.current?.click()}>
            Upload my own...
          </button>
          <button class="btn" onClick={() => setBatch(true)}>
            Batch upload...
          </button>
          <button class="btn" onClick={() => openWin('uploads', { kind: 'icon' })}>
            My Uploads...
          </button>
          <button class="btn" onClick={() => void api('DELETE', '/api/icon').then(() => onMessage('Buddy icon removed.'))}>
            Remove icon
          </button>
        </div>
        <label class="check" style={{ marginTop: '4px' }}>
          <input type="checkbox" checked={share} onChange={(e) => setShare((e.target as HTMLInputElement).checked)} />
          Also share it in "Uploaded by Friends" (everyone on MOL can see and use it)
        </label>
        <div class="muted" style={{ fontSize: '11px' }}>
          GIF, PNG or JPEG. Animated GIFs up to 256 KB stay animated.
        </div>
      </fieldset>
      {batch && <BatchIconUpload categories={allCats} onDone={loadShared} onClose={() => setBatch(false)} />}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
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
