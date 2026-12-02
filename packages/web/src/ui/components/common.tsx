import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import type { PublicUser } from '@mol/shared/protocol';
import { FONT_SIZES, type Rich, SMILEYS } from '@mol/shared/rich';
import { runCss } from '../../lib/editor.ts';
import { runColors } from '../../lib/contrast.ts';
import { theme } from '../../lib/theme.ts';
import { iconUrl, mode } from '../../state/store.ts';
import { closeWin, type Win } from '../../state/windows.ts';

export const WinCtx = createContext<Win | null>(null);

export function useWin(): Win {
  const w = useContext(WinCtx);
  if (!w) throw new Error('useWin outside a window');
  return w;
}

export function useClose(): () => void {
  const w = useWin();
  return () => closeWin(w.id);
}

export const isPhone = () => mode.value === 'messenger';

export const APP_ICON = '/app-icons/mol-icon-64.png';
export const ui = (name: string) => `/ui/${name}.png`;

export function BuddyIcon({ user, class: cls, size }: { user?: PublicUser; class?: string; size?: number }) {
  const src = iconUrl(user);
  const style = size ? { width: `${size}px`, height: `${size}px` } : undefined;
  return <img class={cls} style={style} src={src ?? APP_ICON} alt="" draggable={false} />;
}

/** Renders the rich-text AST with Preact elements (never innerHTML). */
export function RichView({ rich }: { rich: Rich }) {
  const t = theme.value;
  return (
    <span style={rich.bg ? { backgroundColor: rich.bg } : undefined}>
      {rich.runs.map((r, i) => {
        if (r.smiley) {
          const s = SMILEYS.find((x) => x.id === r.smiley);
          return <img key={i} class="smiley" src={`/smileys/${r.smiley}.png`} alt={s?.codes[0] ?? ''} title={s?.name} />;
        }
        const style = { ...runCss(r), ...runColors(r, rich.bg, t) };
        if (r.href) {
          return (
            <a key={i} href={r.href} target="_blank" rel="noopener noreferrer nofollow" style={style}>
              {r.text}
            </a>
          );
        }
        return (
          <span key={i} style={style}>
            {linkify(r.text ?? '')}
          </span>
        );
      })}
    </span>
  );
}

function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s<]+[^\s<.,!?)])/g);
  if (parts.length === 1) return text;
  return parts.map((p, i) =>
    i % 2 ? (
      <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow">
        {p}
      </a>
    ) : (
      p
    ),
  );
}

export interface MenuItem {
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  sep?: boolean;
  hidden?: boolean;
  /** Submenu (shown with ▸ in XP mode, flattened on the phone). */
  items?: MenuItem[];
}

export function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    setTimeout(() => document.addEventListener('pointerdown', h), 0);
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('pointerdown', h);
      document.removeEventListener('keydown', k);
    };
  }, [open]);
  return ref;
}

export function MenuBar({ menus, right }: { menus: { label: string; items: MenuItem[] }[]; right?: ComponentChildren }) {
  const [open, setOpen] = useState<number | null>(null);
  const ref = useOutsideClose(open !== null, () => setOpen(null));
  return (
    <div class="menubar" ref={ref}>
      {menus.map((m, i) => (
        <div class={`menu-item ${open === i ? 'open' : ''}`} key={m.label}>
          <button
            onClick={() => setOpen(open === i ? null : i)}
            onPointerEnter={() => open !== null && setOpen(i)}
          >
            <u>{m.label[0]}</u>
            {m.label.slice(1)}
          </button>
          {open === i && (
            <MenuList
              items={m.items}
              onPick={() => setOpen(null)}
            />
          )}
        </div>
      ))}
      {right && <div class="right">{right}</div>}
    </div>
  );
}

export function MenuList({ items, onPick, style }: { items: MenuItem[]; onPick: () => void; style?: Record<string, string> }) {
  const [sub, setSub] = useState<number | null>(null);
  return (
    <div class="dropdown" style={style} role="menu">
      {items
        .filter((it) => !it.hidden)
        .map((it, j) =>
          it.sep ? (
            <div class="sep" key={j} />
          ) : it.items ? (
            <div class="has-sub" key={j} onPointerEnter={() => setSub(j)} onPointerLeave={() => setSub(null)}>
              <button role="menuitem" aria-haspopup="menu" disabled={it.disabled} onClick={() => setSub(sub === j ? null : j)}>
                {it.label}
                <span class="sub-arrow">▸</span>
              </button>
              {sub === j && <MenuList items={it.items} onPick={onPick} style={{ position: 'absolute', left: '100%', top: '-3px' }} />}
            </div>
          ) : (
            <button
              role="menuitem"
              key={j}
              disabled={it.disabled}
              onClick={() => {
                onPick();
                it.onClick?.();
              }}
            >
              {it.label}
            </button>
          ),
        )}
    </div>
  );
}

/** Right-click menu in XP mode, bottom action sheet in Messenger mode. */
export function ActionMenu({
  at,
  title,
  items,
  onClose,
}: {
  at: { x: number; y: number };
  title?: string;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useOutsideClose(true, onClose);
  if (isPhone()) {
    return (
      <div class="ph-sheet-backdrop" onClick={onClose}>
        <div class="ph-sheet" ref={ref} onClick={(e) => e.stopPropagation()}>
          {title && <div class="sheet-title">{title}</div>}
          {items
            .flatMap((i) => (i.items ? i.items.filter((s) => !s.hidden).map((s) => ({ ...s, label: `${i.label}: ${s.label}` })) : [i]))
            .filter((i) => !i.hidden && !i.sep)
            .map((i, k) => (
              <button
                key={k}
                disabled={i.disabled}
                onClick={() => {
                  onClose();
                  i.onClick?.();
                }}
              >
                {i.label}
              </button>
            ))}
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    );
  }
  const x = Math.min(at.x, window.innerWidth - 200);
  const y = Math.min(at.y, window.innerHeight - 40 - items.length * 26);
  return (
    <div class="ctx-menu" ref={ref} style={{ left: `${x}px`, top: `${y}px` }}>
      <MenuList items={items} onPick={onClose} style={{ position: 'static' }} />
    </div>
  );
}

/** On phones, pickers close when swiped down. */
function useSwipeDown(onClose: () => void) {
  const start = useRef<number | null>(null);
  return {
    onTouchStart: (e: TouchEvent) => void (start.current = e.touches[0].clientY),
    onTouchEnd: (e: TouchEvent) => {
      if (start.current !== null && isPhone() && e.changedTouches[0].clientY - start.current > 60) onClose();
      start.current = null;
    },
  };
}

export function SmileyPicker({ onPick, onClose, style }: { onPick: (id: string) => void; onClose: () => void; style?: Record<string, string> }) {
  const ref = useOutsideClose(true, onClose);
  const swipe = useSwipeDown(onClose);
  return (
    <div class="picker smileys" ref={ref} style={style} role="dialog" aria-label="Smileys" {...swipe}>
      {SMILEYS.map((s) => (
        <button
          key={s.id}
          title={`${s.name}  ${s.codes[0]}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onPick(s.id);
            onClose();
          }}
        >
          <img src={`/smileys/${s.id}.png`} alt={s.codes[0]} />
        </button>
      ))}
    </div>
  );
}

export const PALETTE = [
  '#000000', '#808080', '#800000', '#808000', '#008000', '#008080', '#000080', '#800080',
  '#ffffff', '#c0c0c0', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff',
  '#ff8000', '#804000', '#ff80c0', '#80ff80', '#80ffff', '#8080ff', '#c080ff', '#ffe0a0',
];

export function ColorPicker({ onPick, onClose, style }: { onPick: (c: string) => void; onClose: () => void; style?: Record<string, string> }) {
  const ref = useOutsideClose(true, onClose);
  const swipe = useSwipeDown(onClose);
  return (
    <div class="picker colors" ref={ref} style={style} {...swipe}>
      {PALETTE.map((c) => (
        <button
          key={c}
          title={c}
          style={{ background: c }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onPick(c);
            onClose();
          }}
        />
      ))}
    </div>
  );
}

export function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function fmtAgo(ts: number): string {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr`;
  return new Date(ts).toLocaleDateString();
}

export { FONT_SIZES };

/** Long-press acts as right-click on touch screens. */
export function useLongPress(onLong: (x: number, y: number) => void) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      fired.current = false;
      const { clientX, clientY } = e;
      t.current = setTimeout(() => {
        fired.current = true;
        onLong(clientX, clientY);
      }, 500);
    },
    onPointerUp: () => t.current && clearTimeout(t.current),
    onPointerCancel: () => t.current && clearTimeout(t.current),
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && Math.abs(e.movementX) + Math.abs(e.movementY) > 6 && t.current) clearTimeout(t.current);
    },
    wasLong: () => fired.current,
  };
}
