import './solitaire.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { activeWin } from '../../state/windows.ts';
import { MenuBar, isPhone, useWin } from '../components/common.tsx';
import { CARD_RATIO, CardBack, CardFace, SUIT_CHARS } from './cards.tsx';
import {
  type Card,
  type DrawMode,
  type PileId,
  type State,
  autoFinishSteps,
  autoMove,
  canMove,
  canPick,
  deal,
  drawStock,
  isWon,
  move,
  pile,
  undo,
} from './patience-rules.ts';

const OPTS_KEY = 'mol.patience.opts';
interface Opts {
  draw: DrawMode;
}

function loadOpts(): Opts {
  try {
    const o = JSON.parse(localStorage.getItem(OPTS_KEY) ?? '{}') as Partial<Opts>;
    return { draw: o.draw === 3 ? 3 : 1 };
  } catch {
    return { draw: 1 };
  }
}

function saveOpts(o: Opts) {
  try {
    localStorage.setItem(OPTS_KEY, JSON.stringify(o));
  } catch {
    /* storage unavailable */
  }
}

const newSeed = () => (Math.random() * 2 ** 32) >>> 0;
const TARGETS: PileId[] = ['f0', 'f1', 'f2', 'f3', 't0', 't1', 't2', 't3', 't4', 't5', 't6'];

interface Pos {
  x: number;
  y: number;
  z: number;
  pile: PileId;
  index: number;
  card: Card;
}

interface Layout {
  cw: number;
  ch: number;
  compact: boolean;
  slots: Record<string, { x: number; y: number }>;
  /** Indexed by card id. */
  cards: Pos[];
}

function layout(s: State, W: number, H: number): Layout {
  const gap = Math.max(3, Math.min(12, Math.round(W * 0.012)));
  const maxCh = (H - gap * 3) / 2.7;
  const cw = Math.max(20, Math.floor(Math.min((W - gap * 8) / 7, maxCh / CARD_RATIO, 150)));
  const ch = Math.round(cw * CARD_RATIO);
  const compact = cw < 66;
  const x0 = (W - (cw * 7 + gap * 6)) / 2;
  const colX = (i: number) => Math.round(x0 + i * (cw + gap));
  const topY = gap;
  const tabY = topY + ch + gap * 2;
  const slots: Layout['slots'] = { s: { x: colX(0), y: topY }, w: { x: colX(1), y: topY } };
  for (let i = 0; i < 4; i++) slots[`f${i}`] = { x: colX(3 + i), y: topY };
  for (let i = 0; i < 7; i++) slots[`t${i}`] = { x: colX(i), y: tabY };

  const cards: Pos[] = [];
  s.stock.forEach((card, i) => (cards[card.id] = { x: colX(0) - Math.floor(i / 8), y: topY - Math.floor(i / 8), z: 1 + i, pile: 's', index: i, card }));
  const fanOff = compact ? Math.min(cw * 0.5, (cw + gap) / 2) : cw * 0.24;
  const fanFrom = s.waste.length - Math.min(s.fan, s.waste.length);
  s.waste.forEach((card, i) => {
    const k = Math.max(0, i - fanFrom);
    cards[card.id] = { x: colX(1) + Math.round(k * fanOff), y: topY, z: 100 + i, pile: 'w', index: i, card };
  });
  s.foundations.forEach((f, fi) => f.forEach((card, i) => (cards[card.id] = { x: colX(3 + fi), y: topY, z: 200 + i, pile: `f${fi}`, index: i, card })));
  const fd = Math.max(4, ch * 0.1);
  const fu = ch * (compact ? 0.36 : 0.28);
  const room = H - tabY - ch - gap;
  s.tableau.forEach((t, ti) => {
    // Squeeze long columns to fit: face-down cards first, then face-up ones.
    let nUp = 0;
    let nDown = 0;
    for (let i = 0; i < t.length - 1; i++) {
      if (t[i].up) nUp++;
      else nDown++;
    }
    let down = fd;
    let up = fu;
    if (nUp * up + nDown * down > room) {
      down = nDown ? Math.min(fd, Math.max(2, (room - nUp * up) / nDown)) : fd;
      if (nUp * up + nDown * down > room && nUp) up = Math.max(0, (room - nDown * down) / nUp);
    }
    let y = tabY;
    t.forEach((card, i) => {
      cards[card.id] = { x: colX(ti), y: Math.round(y), z: 300 + i, pile: `t${ti}`, index: i, card };
      y += card.up ? up : down;
    });
  });
  return { cw, ch, compact, slots, cards };
}

interface Ptr {
  id: number;
  from: PileId;
  index: number;
  x: number;
  y: number;
  dragging: boolean;
}

/** Patience: Klondike solitaire. */
export default function Solitaire() {
  const win = useWin();
  const phone = isPhone();
  const [opts, setOpts] = useState<Opts>(loadOpts);
  const [state, setState] = useState<State>(() => deal(newSeed(), opts.draw));
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [sel, setSel] = useState<{ from: PileId; index: number } | null>(null);
  const [drag, setDrag] = useState<{ from: PileId; index: number } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  const ptr = useRef<Ptr | null>(null);
  const lastTap = useRef<{ from: PileId; index: number; t: number } | null>(null);
  const startAt = useRef<number | null>(null);
  const finishTimer = useRef<number | undefined>(undefined);

  const won = isWon(state);
  const L = useMemo(() => (size.w ? layout(state, size.w, size.h) : null), [state, size.w, size.h]);
  const finishable = useMemo(() => !won && !finishing && autoFinishSteps(state).length > 0, [state, won, finishing]);

  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Timer: starts with the first move, stops on a win.
  const started = state.moves > 0;
  useEffect(() => {
    if (started && startAt.current === null && !won) startAt.current = Date.now();
    if (won || startAt.current === null) return;
    const tick = () => startAt.current !== null && setElapsed(Math.floor((Date.now() - startAt.current) / 1000));
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [started, won]);

  useEffect(() => () => window.clearTimeout(finishTimer.current), []);

  function stopFinish() {
    window.clearTimeout(finishTimer.current);
    setFinishing(false);
  }

  function commit(n: State | null) {
    if (!n) return false;
    setState(n);
    setSel(null);
    return true;
  }

  function newGame(draw: DrawMode = opts.draw) {
    stopFinish();
    startAt.current = null;
    setElapsed(0);
    setSel(null);
    setDrag(null);
    ptr.current = null;
    setState(deal(newSeed(), draw));
  }

  function setDraw(draw: DrawMode) {
    const o = { ...opts, draw };
    setOpts(o);
    saveOpts(o);
    newGame(draw);
  }

  function doUndo() {
    stopFinish();
    setSel(null);
    setState(undo);
  }

  function autoFinish() {
    const steps = autoFinishSteps(state);
    if (!steps.length) return;
    setSel(null);
    setFinishing(true);
    let i = 0;
    const next = () => {
      setState(steps[i++]);
      if (i < steps.length) finishTimer.current = window.setTimeout(next, 90);
      else setFinishing(false);
    };
    next();
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (activeWin.value?.id !== win.id) return;
    if (e.key === 'F2') {
      e.preventDefault();
      newGame();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      doUndo();
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  /** Click/tap: draw from the stock, move a selection, auto-move (tap on phones, double-click on desktop) or select. */
  function tap(from: PileId, index: number) {
    if (from === 's') {
      setSel(null);
      commit(drawStock(state));
      return;
    }
    let hadSel = false;
    if (sel && sel.from !== from) {
      hadSel = true;
      setSel(null);
      if (commit(move(state, sel.from, sel.index, from))) return;
    }
    if (index < 0 || !canPick(state, from, index)) {
      setSel(null);
      return;
    }
    const now = Date.now();
    const lt = lastTap.current;
    const dbl = !!lt && lt.from === from && lt.index === index && now - lt.t < 400;
    lastTap.current = { from, index, t: now };
    if ((phone && !hadSel) || dbl) {
      if (commit(autoMove(state, from, index))) {
        lastTap.current = null;
        return;
      }
    }
    const same = !!sel && sel.from === from && sel.index === index;
    setSel(same && !dbl ? null : { from, index });
  }

  function targetRect(lay: Layout, to: PileId) {
    const p = pile(state, to);
    const t = p[p.length - 1];
    return t ? lay.cards[t.id] : lay.slots[to];
  }

  /** Drops the dragged run on the legal target it overlaps most (or the nearest one close by). */
  function drop(p: Ptr, dx: number, dy: number) {
    if (!L) return;
    const first = L.cards[pile(state, p.from)[p.index].id];
    const rx = first.x + dx;
    const ry = first.y + dy;
    let best: PileId | null = null;
    let bestScore = -Infinity;
    for (const to of TARGETS) {
      if (!canMove(state, p.from, p.index, to)) continue;
      const tr = targetRect(L, to);
      const ox = Math.min(rx, tr.x) + L.cw - Math.max(rx, tr.x);
      const oy = Math.min(ry, tr.y) + L.ch - Math.max(ry, tr.y);
      const score = ox > 0 && oy > 0 ? ox * oy : -Math.hypot(rx - tr.x, ry - tr.y);
      if (score > bestScore && (score > 0 || -score < L.cw * 1.2)) {
        best = to;
        bestScore = score;
      }
    }
    if (best) commit(move(state, p.from, p.index, best));
  }

  function resetDrag() {
    tableRef.current?.style.setProperty('--dx', '0px');
    tableRef.current?.style.setProperty('--dy', '0px');
    setDrag(null);
  }

  function onDown(e: PointerEvent) {
    if ((e.pointerType === 'mouse' && e.button !== 0) || finishing || ptr.current || won) return;
    const el = (e.target as Element).closest<HTMLElement>('[data-pile]');
    if (!el) {
      setSel(null);
      return;
    }
    const from = el.dataset.pile as PileId;
    let index = Number(el.dataset.index);
    if (from === 'w' || from[0] === 'f') index = pile(state, from).length - 1;
    ptr.current = { id: e.pointerId, from, index, x: e.clientX, y: e.clientY, dragging: false };
    try {
      tableRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    e.preventDefault();
  }

  function onMove(e: PointerEvent) {
    const p = ptr.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.dragging) {
      if (Math.hypot(dx, dy) < (phone ? 8 : 4) || !canPick(state, p.from, p.index)) return;
      p.dragging = true;
      setSel(null);
      setDrag({ from: p.from, index: p.index });
    }
    tableRef.current?.style.setProperty('--dx', `${dx}px`);
    tableRef.current?.style.setProperty('--dy', `${dy}px`);
  }

  function onUp(e: PointerEvent) {
    const p = ptr.current;
    if (!p || p.id !== e.pointerId) return;
    ptr.current = null;
    if (p.dragging) {
      drop(p, e.clientX - p.x, e.clientY - p.y);
      resetDrag();
    } else {
      tap(p.from, p.index);
    }
  }

  function onCancel(e: PointerEvent) {
    if (ptr.current?.id !== e.pointerId) return;
    ptr.current = null;
    resetDrag();
  }

  const confetti = useMemo(
    () =>
      won
        ? Array.from({ length: 48 }, (_, i) => ({
            ch: SUIT_CHARS[i % 4],
            red: i % 4 === 1 || i % 4 === 2,
            left: Math.random() * 100,
            delay: Math.random() * 2.5,
            dur: 2.5 + Math.random() * 2.5,
            size: 14 + Math.random() * 22,
            spin: Math.random() < 0.5 ? -540 : 540,
          }))
        : [],
    [won],
  );

  const check = (on: boolean) => (on ? '✓ ' : '\u2003 ');
  const at = (p: { x: number; y: number }) => ({ transform: `translate(${p.x}px, ${p.y}px)` });

  return (
    <div class={`sol${phone ? ' sol-phone' : ''}`}>
      <MenuBar
        menus={[
          {
            label: 'Game',
            items: [
              { label: 'Deal (F2)', onClick: () => newGame() },
              { label: 'Undo (Ctrl+Z)', onClick: doUndo, disabled: !state.prev },
              { label: 'Auto finish', onClick: autoFinish, disabled: !finishable },
              { sep: true },
              { label: `${check(opts.draw === 1)}Draw one`, onClick: () => setDraw(1) },
              { label: `${check(opts.draw === 3)}Draw three`, onClick: () => setDraw(3) },
            ],
          },
        ]}
      />
      {phone && (
        <div class="sol-toolbar">
          <button class="btn" onClick={() => newGame()}>
            New
          </button>
          <button class="btn" onClick={doUndo} disabled={!state.prev}>
            Undo
          </button>
          <button class="btn" onClick={() => setDraw(opts.draw === 1 ? 3 : 1)} title="Switch draw mode (starts a new game)">
            Draw {opts.draw}
          </button>
          <span class="sol-tb-stats">
            {state.score} pts · {elapsed}s
          </span>
        </div>
      )}
      <div
        class={`sol-table${drag ? ' sol-dragging' : ''}`}
        ref={tableRef}
        style={L ? { '--cw': `${L.cw}px`, '--ch': `${L.ch}px` } : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {L && (
          <>
            <div class="sol-slot sol-slot-stock" data-pile="s" data-index="-1" style={at(L.slots.s)}>
              {!state.stock.length && <span>{state.waste.length ? '↻' : ''}</span>}
            </div>
            {[0, 1, 2, 3].map((i) => (
              <div key={`f${i}`} class="sol-slot" data-pile={`f${i}`} data-index="-1" style={at(L.slots[`f${i}`])}>
                <span>A</span>
              </div>
            ))}
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={`t${i}`} class="sol-slot" data-pile={`t${i}`} data-index="-1" style={at(L.slots[`t${i}`])} />
            ))}
            {L.cards.map((p) => {
              const dragging = !!drag && p.pile === drag.from && p.index >= drag.index;
              const selected = !!sel && p.pile === sel.from && p.index >= sel.index;
              return (
                <div
                  key={p.card.id}
                  class={`sol-card${dragging ? ' sol-drag' : ''}${selected ? ' sol-sel' : ''}`}
                  data-pile={p.pile}
                  data-index={p.index}
                  style={{
                    transform: dragging ? `translate(calc(${p.x}px + var(--dx, 0px)), calc(${p.y}px + var(--dy, 0px)))` : `translate(${p.x}px, ${p.y}px)`,
                    zIndex: dragging ? 1000 + p.z : p.z,
                  }}
                >
                  {p.card.up ? <CardFace card={p.card} compact={L.compact} /> : <CardBack />}
                </div>
              );
            })}
          </>
        )}
        {finishable && (
          <button class="btn sol-finish" onPointerDown={(e) => e.stopPropagation()} onClick={autoFinish}>
            Auto finish
          </button>
        )}
        {won && (
          <div class="sol-win" onPointerDown={(e) => e.stopPropagation()}>
            {confetti.map((c, i) => (
              <span
                key={i}
                class={`sol-confetti${c.red ? ' sol-red' : ''}`}
                style={{
                  left: `${c.left}%`,
                  fontSize: `${c.size}px`,
                  animationDelay: `${c.delay}s`,
                  animationDuration: `${c.dur}s`,
                  '--spin': `${c.spin}deg`,
                }}
              >
                {c.ch}
              </span>
            ))}
            <div class="sol-win-box">
              <b>You won!</b>
              <div>
                Score {state.score} · Time {elapsed}s
              </div>
              <button class="btn" onClick={() => newGame()}>
                Deal again
              </button>
            </div>
          </div>
        )}
      </div>
      {!phone && (
        <div class="sol-status">
          <span>Game #{state.seed}</span>
          <span>Draw {opts.draw}</span>
          <span>Score: {state.score}</span>
          <span>Time: {elapsed}</span>
        </div>
      )}
    </div>
  );
}
