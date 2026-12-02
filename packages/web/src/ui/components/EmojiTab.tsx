import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addRecentEmoji, EMOJI_GROUPS, type Emoji, loadEmoji, recentEmoji, searchEmoji } from './emoji.ts';

const PAGE = 120;
const RECENT = -1;

/** The Unicode emoji grid: categories, search results and recents, rendered a page at a time. */
export function EmojiTab({ query, clearQuery, onPick }: { query: string; clearQuery: () => void; onPick: (text: string) => void }) {
  const [list, setList] = useState<Emoji[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [recent, setRecent] = useState(recentEmoji);
  const [cat, setCat] = useState(() => (recent.length ? RECENT : 0));
  const [limit, setLimit] = useState(PAGE);
  const grid = useRef<HTMLDivElement>(null);
  const q = query.trim();

  useEffect(() => {
    let live = true;
    loadEmoji().then(
      (l) => live && setList(l),
      () => live && setFailed(true),
    );
    return () => void (live = false);
  }, []);

  useEffect(() => {
    setLimit(PAGE);
    if (grid.current) grid.current.scrollTop = 0;
  }, [cat, q]);

  const names = useMemo(() => new Map(list?.map((x) => [x.e, x.n])), [list]);
  const items = useMemo<{ e: string; n?: string }[]>(() => {
    if (q) return list ? searchEmoji(list, q) : [];
    if (cat === RECENT) return recent.map((e) => ({ e, n: names.get(e) }));
    return list ? list.filter((x) => x.g === cat) : [];
  }, [list, q, cat, recent, names]);

  const showCat = (c: number) => {
    // Recents are re-read here rather than on every pick, so the grid doesn't reshuffle under the pointer.
    if (c === RECENT) setRecent(recentEmoji());
    setCat(c);
    clearQuery();
  };

  const onScroll = (e: Event) => {
    const el = e.currentTarget as HTMLElement;
    if (limit < items.length && el.scrollTop + el.clientHeight > el.scrollHeight - 80) setLimit((n) => n + PAGE);
  };

  const empty =
    failed && !list
      ? "Couldn't load emoji. Check your connection."
      : !list && cat !== RECENT
        ? 'Loading…'
        : q && !items.length
          ? 'No emoji found.'
          : cat === RECENT && !q && !items.length
            ? 'Emoji you use show up here.'
            : '';

  return (
    <>
      <div class="emoji-grid" ref={grid} role="tabpanel" aria-label={q ? 'Search results' : cat === RECENT ? 'Recent' : EMOJI_GROUPS[cat].name} onScroll={onScroll} data-scroll>
        {empty ? (
          <div class="emoji-empty">{empty}</div>
        ) : (
          items.slice(0, limit).map((x) => (
            <button
              key={x.e}
              title={x.n}
              aria-label={x.n ?? x.e}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                addRecentEmoji(x.e);
                onPick(x.e);
              }}
            >
              {x.e}
            </button>
          ))
        )}
      </div>
      <div class="emoji-cats" role="toolbar" aria-label="Emoji categories" onMouseDown={(e) => e.preventDefault()}>
        {[{ name: 'Recent', icon: '🕘' }, ...EMOJI_GROUPS].map((g, i) => (
          <button key={g.name} title={g.name} aria-label={g.name} aria-pressed={!q && cat === i - 1} class={!q && cat === i - 1 ? 'active' : ''} onClick={() => showCat(i - 1)}>
            {g.icon}
          </button>
        ))}
      </div>
    </>
  );
}
