import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { activeWin, closeWin, focusWin, minimizeWin, toggleMax, updateWin, type Win } from '../../state/windows.ts';

const Glyph = {
  min: (
    <svg viewBox="0 0 12 12">
      <rect x="2" y="8" width="6" height="2.4" />
    </svg>
  ),
  max: (
    <svg viewBox="0 0 12 12">
      <rect x="1.5" y="1.5" width="9" height="9" fill="none" stroke-width="1.6" />
      <rect x="1.5" y="1.5" width="9" height="2.5" />
    </svg>
  ),
  close: (
    <svg viewBox="0 0 12 12">
      <path d="M2 2 L10 10 M10 2 L2 10" stroke-width="2.2" fill="none" />
    </svg>
  ),
};

function capture(e: PointerEvent) {
  try {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
}

/**
 * Tabbing into a window behind others brings it to the front, like clicking it. Focus that a window
 * gives itself (without the Tab key) doesn't, so a window opening in the background can't jump in front.
 */
let lastKeyAt = 0;
if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => e.key === 'Tab' && (lastKeyAt = Date.now()), true);
const keyboardRecently = () => Date.now() - lastKeyAt < 500;
export function XPWindow({
  win,
  title,
  icon,
  resizable = true,
  minimizable = true,
  onClose,
  children,
}: {
  win: Win;
  title: string;
  icon: string;
  resizable?: boolean;
  minimizable?: boolean;
  onClose?: () => void;
  children: ComponentChildren;
}) {
  const active = activeWin.value?.id === win.id;
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const size = useRef<{ x: number; y: number; w: number; h: number; mode: string } | null>(null);
  const close = onClose ?? (() => closeWin(win.id));

  // A native dialog (like the file picker) can swallow the mouse-up. Never leave a drag or resize stuck.
  const endAll = () => {
    drag.current = null;
    size.current = null;
  };
  useEffect(() => {
    window.addEventListener('blur', endAll);
    return () => window.removeEventListener('blur', endAll);
  }, []);

  // Minimized games stay mounted (just hidden), so a round in progress isn't lost.
  if (win.min && win.kind !== 'game') return null;

  const style = win.max
    ? { left: '0px', top: '0px', width: '100%', height: '100%', zIndex: win.z }
    : { left: `${win.x}px`, top: `${win.y}px`, width: `${win.w}px`, height: `${win.h}px`, zIndex: win.z };

  const onTitleDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button') || win.max) return;
    focusWin(win.id);
    drag.current = { dx: e.clientX - win.x, dy: e.clientY - win.y };
    capture(e);
  };
  const onTitleMove = (e: PointerEvent) => {
    if (!drag.current) return;
    if (e.buttons === 0) return endAll();
    const maxX = window.innerWidth - 60;
    const maxY = window.innerHeight - 64;
    updateWin(win.id, {
      x: Math.min(maxX, Math.max(-win.w + 80, e.clientX - drag.current.dx)),
      y: Math.min(maxY, Math.max(0, e.clientY - drag.current.dy)),
    });
  };
  const onTitleUp = () => {
    drag.current = null;
  };

  const onResizeDown = (mode: string) => (e: PointerEvent) => {
    e.stopPropagation();
    focusWin(win.id);
    size.current = { x: e.clientX, y: e.clientY, w: win.w, h: win.h, mode };
    capture(e);
  };
  const onResizeMove = (e: PointerEvent) => {
    const s = size.current;
    if (!s) return;
    if (e.buttons === 0) return endAll();
    updateWin(win.id, {
      w: s.mode.includes('r') ? Math.max(220, s.w + e.clientX - s.x) : win.w,
      h: s.mode.includes('b') ? Math.max(140, s.h + e.clientY - s.y) : win.h,
    });
  };
  const onResizeUp = () => {
    size.current = null;
  };

  return (
    <div
      class={`xp-window ${active ? '' : 'inactive'} ${win.max ? 'maximized' : ''}`}
      style={win.min ? { ...style, display: 'none' } : style}
      aria-hidden={win.min || undefined}
      onPointerDown={() => !active && focusWin(win.id)}
      onFocusIn={() => !active && keyboardRecently() && focusWin(win.id)}
      role="dialog"
      aria-label={title}
      data-win={win.kind}
    >
      <div
        class="xp-title"
        onPointerDown={onTitleDown}
        onPointerMove={onTitleMove}
        onPointerUp={onTitleUp}
        onPointerCancel={endAll}
        onLostPointerCapture={onTitleUp}
        onDblClick={() => resizable && toggleMax(win.id)}
      >
        <img class="icon" src={icon} alt="" draggable={false} />
        <span class="text">{title}</span>
        {minimizable && (
          <button class="xp-tbtn" aria-label="Minimize" onClick={() => minimizeWin(win.id)}>
            {Glyph.min}
          </button>
        )}
        {resizable && (
          <button class="xp-tbtn" aria-label="Maximize" onClick={() => toggleMax(win.id)}>
            {Glyph.max}
          </button>
        )}
        <button class="xp-tbtn close" aria-label="Close" onClick={close}>
          {Glyph.close}
        </button>
      </div>
      <div class="xp-body">{children}</div>
      {resizable && !win.max && (
        <>
          <div class="xp-resize-r" onPointerDown={onResizeDown('r')} onPointerMove={onResizeMove} onPointerUp={onResizeUp} onPointerCancel={endAll} onLostPointerCapture={onResizeUp} />
          <div class="xp-resize-b" onPointerDown={onResizeDown('b')} onPointerMove={onResizeMove} onPointerUp={onResizeUp} onPointerCancel={endAll} onLostPointerCapture={onResizeUp} />
          <div class="xp-resize" onPointerDown={onResizeDown('rb')} onPointerMove={onResizeMove} onPointerUp={onResizeUp} onPointerCancel={endAll} onLostPointerCapture={onResizeUp} />
        </>
      )}
    </div>
  );
}
