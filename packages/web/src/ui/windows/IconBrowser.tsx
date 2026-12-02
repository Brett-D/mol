import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { api, get } from '../../lib/api.ts';
import { type LibraryItem, libraryUrl, libraryVersion, listLibrary } from '../../lib/library.ts';
import { me, userName } from '../../state/store.ts';
import './gif-picker.css';
import { chipsFor, EMPTY_QUERY, filterIcons, highlight, type IconEntry, type IconQuery, isAnimatedImage } from './icon-search.ts';

interface BuiltinIndex {
  categories: { id: string; title: string }[];
  icons: { id: string; caption: string; category: string; popular?: boolean }[];
}

const categoryName = (title: string) => title.replace(/ Buddy Icons$/, '');

/** All buddy icons: built-ins, mine and everyone's shared ones, plus pick counts. */
export function useIconEntries(): { entries: IconEntry[] | null; index: BuiltinIndex | null; library: LibraryItem[]; popularity: Record<string, number>; reload: () => void } {
  const [index, setIndex] = useState<BuiltinIndex | null>(null);
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [popularity, setPopularity] = useState<Record<string, number>>({});
  const reload = () => void listLibrary('icon').then(setLibrary).catch(() => setLibrary([]));
  useEffect(() => {
    void fetch('/buddyicons/index.json')
      .then((r) => r.json())
      .then(setIndex)
      .catch(() => setIndex({ categories: [], icons: [] }));
    void get<Record<string, number>>('/api/icons/popular').then(setPopularity, () => undefined);
  }, []);
  useEffect(reload, [libraryVersion.value]);
  const entries = useMemo(() => {
    if (!index || !library) return null;
    const cat = new Map(index.categories.map((c) => [c.id, categoryName(c.title)]));
    const myId = me.value?.id;
    return [
      ...index.icons.map(
        (i): IconEntry => ({
          key: `b:${i.id}`,
          src: `/buddyicons/${i.id}.gif`,
          caption: i.caption,
          file: i.id,
          category: cat.get(i.category) ?? i.category,
          source: 'builtin',
          createdAt: 0,
          popular: i.popular,
          mime: 'image/gif',
        }),
      ),
      ...library.map(
        (s): IconEntry => ({
          key: `lib:${s.id}`,
          src: libraryUrl(s.id),
          caption: s.ownerId === myId ? s.name : `${s.name}`,
          file: s.name,
          category: s.category ?? '',
          uploader: userName(s.ownerId),
          ownerId: s.ownerId,
          source: s.ownerId === myId ? 'mine' : 'community',
          createdAt: s.createdAt,
          libraryId: s.id,
          mime: s.mime,
          title: s.ownerId === myId ? (s.shared ? 'Yours, shared with everyone' : 'Only you can see this one') : `${s.name}, shared by ${userName(s.ownerId)}`,
        }),
      ),
    ];
  }, [index, library, me.value?.id]);
  return { entries, index, library: library ?? [], popularity, reload };
}

/** Remembers a pick so "Popular" reflects what people really use. */
export const notePick = (key: string) => void api('POST', '/api/icons/pick', { key }).catch(() => undefined);

// Whether each library picture is animated (built-ins all are). Filled in on demand.
const animatedKnown = signal<Map<string, boolean>>(new Map());
const checking = new Set<string>();
async function checkAnimated(list: IconEntry[]) {
  const todo = list.filter((e) => e.source !== 'builtin' && !animatedKnown.value.has(e.key) && !checking.has(e.key));
  todo.forEach((e) => checking.add(e.key));
  const workers = Array.from({ length: 6 }, async () => {
    for (let e = todo.shift(); e; e = todo.shift()) {
      const r = await fetch(e.src, { credentials: 'same-origin' }).catch(() => null);
      const buf = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
      const next = new Map(animatedKnown.value);
      next.set(e.key, !!buf && isAnimatedImage(buf));
      animatedKnown.value = next;
    }
  });
  await Promise.all(workers);
}
const animatedOf = (e: IconEntry) => (e.source === 'builtin' ? true : animatedKnown.value.get(e.key));

function Caption({ text, q }: { text: string; q: string }) {
  return (
    <>
      {highlight(text, q).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}
    </>
  );
}

/**
 * The search box, filter chips, "Animated only", sort and a paged grid. When nothing is typed or
 * filtered, `idle` is shown instead (the classic sectioned page), if given.
 */
export function IconBrowser({
  entries,
  popularity,
  onPick,
  onDelete,
  perPage = 12,
  idle,
  autoFocus,
}: {
  entries: IconEntry[] | null;
  popularity: Record<string, number>;
  onPick: (e: IconEntry) => void;
  onDelete?: (e: IconEntry) => void;
  perPage?: number;
  idle?: ComponentChildren;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState<IconQuery>(idle ? { ...EMPTY_QUERY, sort: 'classic' } : EMPTY_QUERY);
  const [typed, setTyped] = useState('');
  const [page, setPage] = useState(0);
  // Debounce typing a little so big lists stay smooth.
  useEffect(() => {
    const t = setTimeout(() => setQ((x) => ({ ...x, text: typed })), 150);
    return () => clearTimeout(t);
  }, [typed]);
  useEffect(() => setPage(0), [q]);
  useEffect(() => {
    if (q.animatedOnly && entries) void checkAnimated(entries);
  }, [q.animatedOnly, entries]);
  const chips = useMemo(() => (entries ? chipsFor(entries) : []), [entries]);
  const results = useMemo(
    () => (entries ? filterIcons(entries, q, { popularity, animated: animatedOf }) : []),
    [entries, q, popularity, animatedKnown.value],
  );
  const showIdle = idle && !q.text.trim() && q.chip === 'all' && !q.animatedOnly && q.sort === 'classic';
  const pages = Math.max(1, Math.ceil(results.length / perPage));
  const cur = Math.min(page, pages - 1);
  const shown = results.slice(cur * perPage, cur * perPage + perPage);
  const myId = me.value?.id;
  return (
    <div class="icon-browser">
      <div class="ib-bar">
        <input
          type="search"
          class="ib-search"
          placeholder="Search buddy icons"
          aria-label="Search buddy icons"
          value={typed}
          autoFocus={autoFocus}
          onInput={(e) => setTyped((e.target as HTMLInputElement).value)}
        />
        <select aria-label="Sort" value={q.sort} onChange={(e) => setQ({ ...q, sort: (e.target as HTMLSelectElement).value as IconQuery['sort'] })}>
          {idle && <option value="classic">Classic</option>}
          <option value="popular">Popular</option>
          <option value="newest">Newest</option>
          <option value="az">A–Z</option>
        </select>
        <label class="check ib-anim">
          <input type="checkbox" checked={q.animatedOnly} onChange={(e) => setQ({ ...q, animatedOnly: (e.target as HTMLInputElement).checked })} />
          Animated only
        </label>
      </div>
      <div class="ib-chips" role="tablist" aria-label="Categories">
        {chips.map((c) => (
          <button key={c.id} role="tab" aria-selected={q.chip === c.id} class={`ib-chip ${q.chip === c.id ? 'on' : ''}`} onClick={() => setQ({ ...q, chip: c.id })}>
            {c.label}
          </button>
        ))}
      </div>
      {showIdle ? (
        idle
      ) : !entries ? (
        <div class="muted">Loading...</div>
      ) : (
        <section class="bi-section" data-section="results">
          <h3>
            {results.length} {results.length === 1 ? 'icon' : 'icons'}
            {q.text.trim() ? ` matching "${q.text.trim()}"` : ''}
          </h3>
          {!results.length && <div class="muted">Nothing matches. Try another word or filter.</div>}
          <div class="bi-row ib-grid">
            {shown.map((t) => (
              <div class="bi-tile-wrap" key={t.key}>
                <button class="bi-tile" title={t.title ?? (t.uploader ? `${t.caption}, shared by ${t.uploader}` : t.caption)} onClick={() => onPick(t)} data-icon={t.key}>
                  <img src={t.src} alt="" width={48} height={48} loading="lazy" />
                  <span class="bi-caption">
                    <Caption text={t.caption} q={q.text} />
                  </span>
                </button>
                {onDelete && t.libraryId && (t.ownerId === myId || me.value?.isAdmin) && (
                  <button class="bi-del" title="Remove from the library" onClick={() => onDelete(t)}>
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          {pages > 1 && (
            <div class="row ib-pager">
              <button class="link" disabled={cur === 0} onClick={() => setPage(cur - 1)}>
                ‹ Back
              </button>
              <span class="muted">
                {cur + 1}/{pages}
              </span>
              <button class="link" disabled={cur + 1 >= pages} onClick={() => setPage(cur + 1)}>
                Click for more ›
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
