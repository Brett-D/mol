import './minesweeper.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { activeWin } from '../../state/windows.ts';
import { MenuBar, type MenuItem, isPhone, useClose, useWin } from '../components/common.tsx';
import { type Board, LEVELS, type LevelId, chord, createBoard, emptyBoard, minesLeft, mulberry32, reveal, toggleFlag } from './mines-logic.ts';

const BEST_KEY = 'mol.minehunt.best';
type Best = Partial<Record<LevelId, number>>;

function loadBest(): Best {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}');
    return v && typeof v === 'object' ? (v as Best) : {};
  } catch {
    return {};
  }
}
function saveBest(b: Best) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(b));
  } catch {
    /* storage full or blocked: best times just won't stick */
  }
}

const levelOf = (id: LevelId) => LEVELS.find((l) => l.id === id) ?? LEVELS[0];
const lcd = (n: number) => (n < 0 ? '-' + String(Math.min(99, -n)).padStart(2, '0') : String(Math.min(999, n)).padStart(3, '0'));
const LONG_PRESS_MS = 450;
const DESKTOP_CELL = 20;

const MineIcon = () => (
  <svg viewBox="0 0 16 16" class="ms-ico" aria-hidden="true">
    <path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" stroke="#000" stroke-width="1.4" />
    <circle cx="8" cy="8" r="4.6" fill="#000" />
    <rect x="5.6" y="5.6" width="2" height="2" fill="#fff" />
  </svg>
);
const FlagIcon = () => (
  <svg viewBox="0 0 16 16" class="ms-ico" aria-hidden="true">
    <path d="M4 13.5h8v1.5H4zM6 12h4v1.5H6z" fill="#000" />
    <rect x="8" y="2" width="1.4" height="10.5" fill="#000" />
    <path d="M9.4 2 3.5 5l5.9 3z" fill="#e00000" />
  </svg>
);
const WrongFlagIcon = () => (
  <svg viewBox="0 0 16 16" class="ms-ico" aria-hidden="true">
    <circle cx="8" cy="8" r="4.6" fill="#000" />
    <path d="M2 2l12 12M14 2 2 14" stroke="#e00000" stroke-width="2" />
  </svg>
);

type Mood = 'smile' | 'worried' | 'cool' | 'dizzy';
/** Our own reset face: a round button-face that reacts to the game. */
function Face({ mood }: { mood: Mood }) {
  return (
    <svg viewBox="0 0 24 24" class="ms-face-svg" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="#ffd83a" stroke="#000" stroke-width="1.2" />
      {mood === 'smile' && (
        <g>
          <ellipse cx="8.7" cy="9.5" rx="1.2" ry="1.6" fill="#000" />
          <ellipse cx="15.3" cy="9.5" rx="1.2" ry="1.6" fill="#000" />
          <path d="M7.5 14.2q4.5 4 9 0" fill="none" stroke="#000" stroke-width="1.3" stroke-linecap="round" />
        </g>
      )}
      {mood === 'worried' && (
        <g>
          <path d="M6.5 6.8l3.2 1M17.5 6.8l-3.2 1" stroke="#000" stroke-width="1.1" stroke-linecap="round" />
          <circle cx="8.7" cy="10" r="1.6" fill="#fff" stroke="#000" />
          <circle cx="15.3" cy="10" r="1.6" fill="#fff" stroke="#000" />
          <circle cx="8.7" cy="10" r="0.7" fill="#000" />
          <circle cx="15.3" cy="10" r="0.7" fill="#000" />
          <ellipse cx="12" cy="16" rx="1.8" ry="2.2" fill="#000" />
        </g>
      )}
      {mood === 'cool' && (
        <g>
          <path d="M4.5 8.6h15" stroke="#000" stroke-width="1.2" />
          <path d="M5.6 8.6h5l-.6 3.2q-2 1.2-3.8 0zM13.4 8.6h5l-.6 3.2q-2 1.2-3.8 0z" fill="#0a1a3a" stroke="#000" stroke-width=".6" />
          <path d="M6.6 9.4h1.3" stroke="#7fb0ff" stroke-width=".8" />
          <path d="M7 15.2q5 3.2 10-.8" fill="none" stroke="#000" stroke-width="1.3" stroke-linecap="round" />
        </g>
      )}
      {mood === 'dizzy' && (
        <g stroke="#000" stroke-width="1.2" stroke-linecap="round" fill="none">
          <path d="M7.3 8l2.8 2.8M10.1 8l-2.8 2.8M13.9 8l2.8 2.8M16.7 8l-2.8 2.8" />
          <path d="M7.5 16q1.1-1.4 2.2 0t2.3 0 2.3 0 2.2 0" />
        </g>
      )}
    </svg>
  );
}

export default function Minesweeper() {
  const win = useWin();
  const close = useClose();
  const phone = isPhone();
  const [level, setLevel] = useState<LevelId>('beginner');
  const lv = levelOf(level);
  const [board, setBoard] = useState<Board>(() => emptyBoard(lv.w, lv.h, lv.mines));
  const [time, setTime] = useState(0);
  const [pressing, setPressing] = useState(false);
  const [flagMode, setFlagMode] = useState(false);
  const [best, setBest] = useState<Best>(loadBest);
  const [newBest, setNewBest] = useState(false);
  const [showBest, setShowBest] = useState(false);
  const [cell, setCell] = useState(DESKTOP_CELL);
  const startRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const press = useRef({ timer: 0, x: 0, y: 0, fired: false, type: 'mouse' });

  const elapsed = () => Math.min(999, Math.floor((Date.now() - startRef.current) / 1000) + 1);

  function newGame(id: LevelId = level) {
    const l = levelOf(id);
    setLevel(id);
    setBoard(emptyBoard(l.w, l.h, l.mines));
    setTime(0);
    setNewBest(false);
    setShowBest(false);
  }

  function commit(next: Board) {
    if (next === board) return;
    if (next.status === 'won' && board.status !== 'won') {
      const t = elapsed();
      setTime(t);
      const prev = best[level];
      if (prev === undefined || t < prev) {
        const b = { ...best, [level]: t };
        setBest(b);
        saveBest(b);
        setNewBest(true);
      }
    } else if (next.status === 'lost') {
      setTime(elapsed());
    }
    setBoard(next);
  }

  const xy = (i: number) => [i % board.w, Math.floor(i / board.w)] as const;

  function dig(i: number) {
    const [x, y] = xy(i);
    if (board.status === 'ready') {
      startRef.current = Date.now();
      setTime(1);
      commit(createBoard(board.w, board.h, board.mines, x, y, mulberry32((Math.random() * 2 ** 32) >>> 0)));
    } else if (board.cells[i].open) {
      commit(chord(board, x, y));
    } else {
      commit(reveal(board, x, y));
    }
  }
  function flag(i: number) {
    const [x, y] = xy(i);
    if (board.cells[i].open) commit(chord(board, x, y));
    else commit(toggleFlag(board, x, y));
  }

  // The clock ticks while playing.
  useEffect(() => {
    if (board.status !== 'playing') return;
    const t = setInterval(() => setTime(elapsed()), 250);
    return () => clearInterval(t);
  }, [board.status]);

  // Let go of the worried face (and any pending long-press) wherever the pointer is released.
  useEffect(() => {
    const up = () => {
      setPressing(false);
      clearTimeout(press.current.timer);
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  // F2 starts a new game.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || (!isPhone() && activeWin.value?.id !== win.id)) return;
      e.preventDefault();
      newGame();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // Phones: cells grow or shrink to fill the width (28px to 48px); past that the board scrolls.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!phone || !el) {
      setCell(DESKTOP_CELL);
      return;
    }
    const fit = () => setCell(Math.max(28, Math.min(48, Math.floor((el.clientWidth - 16) / board.w))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone, board.w]);

  const cellAt = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    return t ? Number(t.dataset.i) : -1;
  };
  const over = board.status === 'won' || board.status === 'lost';

  const onPointerDown = (e: PointerEvent) => {
    const i = cellAt(e);
    const p = press.current;
    p.type = e.pointerType;
    p.fired = false;
    clearTimeout(p.timer);
    p.timer = 0;
    if (i < 0 || over) return;
    if (e.button === 0 && !board.cells[i].open) setPressing(true);
    if (e.pointerType !== 'mouse') {
      p.x = e.clientX;
      p.y = e.clientY;
      p.timer = window.setTimeout(() => {
        p.fired = true;
        p.timer = 0;
        setPressing(false);
        navigator.vibrate?.(15);
        flag(i);
      }, LONG_PRESS_MS);
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = press.current;
    if (p.timer && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
      clearTimeout(p.timer);
      p.timer = 0;
      setPressing(false);
    }
  };
  const onClick = (e: MouseEvent) => {
    if (press.current.fired) {
      press.current.fired = false;
      return;
    }
    const i = cellAt(e);
    if (i < 0 || over) return;
    if (phone && flagMode) flag(i);
    else dig(i);
  };
  const onChord = (e: MouseEvent) => {
    const i = cellAt(e);
    if (i >= 0 && !over && board.cells[i].open) dig(i);
  };
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const i = cellAt(e);
    // Touch long-presses are handled by the timer above.
    if (i < 0 || over || press.current.type !== 'mouse') return;
    flag(i);
  };

  const mood: Mood = board.status === 'won' ? 'cool' : board.status === 'lost' ? 'dizzy' : pressing ? 'worried' : 'smile';
  const bestHere = best[level];
  const status =
    board.status === 'won'
      ? `You cleared it in ${time} s!${newBest ? ' New best time!' : bestHere !== undefined ? ` Best: ${bestHere} s` : ''}`
      : board.status === 'lost'
        ? `Boom! ${phone ? 'Tap' : 'Click'} the face to play again.`
        : bestHere !== undefined
          ? `${lv.name} best: ${bestHere} s`
          : phone
            ? 'Tap to dig. Hold a square (or switch to Flag) to flag it.'
            : 'Right-click to flag. Double-click a number to clear around it.';

  const check = (on: boolean, label: string) => `${on ? '\u2713' : '\u2002\u2002'} ${label}`;
  const gameMenu: MenuItem[] = [
    { label: 'New\u2003F2', onClick: () => newGame() },
    { sep: true },
    ...LEVELS.map((l) => ({ label: check(l.id === level, l.name), onClick: () => newGame(l.id) })),
    { sep: true },
    { label: 'Best Times...', onClick: () => setShowBest(true) },
    { sep: true },
    { label: 'Exit', onClick: close },
  ];

  return (
    <div class={`ms ${phone ? 'ms-phone' : ''}`}>
      <MenuBar menus={[{ label: 'Game', items: gameMenu }]} />
      {phone && (
        <div class="ms-phonebar">
          <select class="ms-level" value={level} aria-label="Level" onChange={(e) => newGame((e.target as HTMLSelectElement).value as LevelId)}>
            {LEVELS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.w}x{l.h})
              </option>
            ))}
          </select>
          <button class={`btn ms-mode ${flagMode ? 'on' : ''}`} aria-pressed={flagMode} onClick={() => setFlagMode(!flagMode)}>
            {flagMode ? <FlagIcon /> : <MineIcon />}
            {flagMode ? 'Flag' : 'Dig'}
          </button>
          <button class="btn ms-bestbtn" onClick={() => setShowBest(true)}>
            Best
          </button>
        </div>
      )}
      <div class="ms-body">
        <div class="ms-header">
          <div class="ms-lcd" title="Mines left">
            {lcd(minesLeft(board))}
          </div>
          <button class="ms-face" title="New game" aria-label="New game" onClick={() => newGame()}>
            <Face mood={mood} />
          </button>
          <div class="ms-lcd" title="Seconds">
            {lcd(time)}
          </div>
        </div>
        <div class="ms-scroll" ref={scrollRef}>
          <div
            class={`ms-grid ${over ? 'over' : ''}`}
            style={{ gridTemplateColumns: `repeat(${board.w}, ${cell}px)`, gridAutoRows: `${cell}px`, fontSize: `${Math.round(cell * 0.62)}px` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onClick={onClick}
            onDblClick={onChord}
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && onChord(e)}
            onContextMenu={onContextMenu}
          >
            {board.cells.map((c, i) => {
              const lost = board.status === 'lost';
              let cls = 'ms-cell';
              let body = null;
              if (c.open) {
                cls += ' open';
                if (c.mine) {
                  if (i === board.exploded) cls += ' boom';
                  body = <MineIcon />;
                } else if (c.adj) {
                  cls += ` n${c.adj}`;
                  body = c.adj;
                }
              } else if (c.flag) {
                if (lost && !c.mine) {
                  cls += ' open';
                  body = <WrongFlagIcon />;
                } else body = <FlagIcon />;
              } else if (lost && c.mine) {
                cls += ' open';
                body = <MineIcon />;
              }
              return (
                <div key={i} data-i={i} class={cls}>
                  {body}
                </div>
              );
            })}
          </div>
        </div>
        <div class="ms-status">{status}</div>
      </div>
      {showBest && (
        <div class="ms-dialog-wrap" onClick={(e) => e.target === e.currentTarget && setShowBest(false)}>
          <div class="ms-dialog" role="dialog" aria-label="Best times">
            <b>Best Times</b>
            <table>
              <tbody>
                {LEVELS.map((l) => (
                  <tr key={l.id}>
                    <td>{l.name}:</td>
                    <td>{best[l.id] !== undefined ? `${best[l.id]} seconds` : '\u2014'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div class="ms-dialog-btns">
              <button
                class="btn"
                onClick={() => {
                  setBest({});
                  saveBest({});
                }}
              >
                Reset Scores
              </button>
              <button class="btn" onClick={() => setShowBest(false)}>
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
