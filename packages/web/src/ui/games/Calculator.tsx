import './calculator.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { activeWin } from '../../state/windows.ts';
import { MenuBar, isPhone, useClose, useWin } from '../components/common.tsx';
import { type CalcState, type Key, display, hasMemory, initialState, paste, press } from './calc-logic.ts';

interface Btn {
  key: Key;
  label: string;
  kind: 'digit' | 'op' | 'mem' | 'fn';
  title?: string;
}

const b = (key: Key, label: string, kind: Btn['kind'], title?: string): Btn => ({ key, label, kind, title });
/** The keypad, row by row: memory column, then digits and operators. */
const PAD: Btn[][] = [
  [b('MC', 'MC', 'mem', 'Memory clear'), b('7', '7', 'digit'), b('8', '8', 'digit'), b('9', '9', 'digit'), b('/', '\u00f7', 'op', 'Divide'), b('sqrt', '\u221a', 'fn', 'Square root (@)')],
  [b('MR', 'MR', 'mem', 'Memory recall'), b('4', '4', 'digit'), b('5', '5', 'digit'), b('6', '6', 'digit'), b('*', '\u00d7', 'op', 'Multiply'), b('%', '%', 'fn', 'Percent')],
  [b('MS', 'MS', 'mem', 'Memory store'), b('1', '1', 'digit'), b('2', '2', 'digit'), b('3', '3', 'digit'), b('-', '\u2212', 'op', 'Subtract'), b('inv', '1/x', 'fn', 'Reciprocal (R)')],
  [b('M+', 'M+', 'mem', 'Memory add'), b('0', '0', 'digit'), b('neg', '\u00b1', 'digit', 'Change sign (F9)'), b('.', '.', 'digit'), b('+', '+', 'op', 'Add'), b('=', '=', 'op', 'Equals (Enter)')],
];
const TOP: Btn[] = [b('back', 'Backspace', 'fn'), b('CE', 'CE', 'fn', 'Clear entry (Del)'), b('C', 'C', 'fn', 'Clear (Esc)')];

const KEYMAP: Record<string, Key> = {
  '+': '+',
  '-': '-',
  '*': '*',
  x: '*',
  X: '*',
  '/': '/',
  '=': '=',
  Enter: '=',
  '%': '%',
  '.': '.',
  ',': '.',
  Backspace: 'back',
  Escape: 'C',
  Delete: 'CE',
  '@': 'sqrt',
  r: 'inv',
  R: 'inv',
  F9: 'neg',
};

export default function Calculator() {
  const win = useWin();
  const close = useClose();
  const phone = isPhone();
  const [s, setS] = useState<CalcState>(initialState);
  const [lit, setLit] = useState<Key | null>(null);
  const litTimer = useRef(0);

  const hit = (key: Key) => {
    setS((st) => press(st, key));
    setLit(key);
    clearTimeout(litTimer.current);
    litTimer.current = window.setTimeout(() => setLit(null), 120);
  };

  const copy = () => {
    void navigator.clipboard?.writeText(display(s)).catch(() => {});
  };
  const pasteIn = () => {
    navigator.clipboard
      ?.readText()
      .then((t) => setS((st) => paste(st, t)))
      .catch(() => {});
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!isPhone() && activeWin.value?.id !== win.id) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select') || t.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const c = e.key.toLowerCase();
        if (c === 'c') copy();
        else if (c === 'v') pasteIn();
        else return;
        e.preventDefault();
        return;
      }
      if (e.altKey) return;
      const key: Key | undefined = /^[0-9]$/.test(e.key) ? (e.key as Key) : KEYMAP[e.key];
      if (!key) return;
      e.preventDefault();
      hit(key);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  useEffect(() => () => clearTimeout(litTimer.current), []);

  const text = display(s);
  const key = (x: Btn) => (
    <button
      key={x.key}
      class={`calc-key calc-k-${x.kind} ${lit === x.key ? 'lit' : ''}`}
      title={phone ? undefined : x.title}
      aria-label={x.title}
      onClick={() => hit(x.key)}
    >
      {x.label}
    </button>
  );

  return (
    <div class={`calc ${phone ? 'calc-phone' : ''}`}>
      <MenuBar
        menus={[
          {
            label: 'Edit',
            items: [
              { label: 'Copy\u2003Ctrl+C', onClick: copy },
              { label: 'Paste\u2003Ctrl+V', onClick: pasteIn },
              { sep: true },
              { label: 'Exit', onClick: close },
            ],
          },
        ]}
      />
      <div class="calc-body">
        <div class={`calc-display ${text.length > 16 ? 'long' : ''}`} aria-live="polite" role="status">
          {text}
        </div>
        {phone && (
          <div class="calc-edit">
            <button class="btn" onClick={copy}>
              Copy
            </button>
            <button class="btn" onClick={pasteIn}>
              Paste
            </button>
          </div>
        )}
        <div class="calc-pad">
          <div class="calc-mem" title="Memory">
            {hasMemory(s) ? 'M' : ''}
          </div>
          <div class="calc-top">{TOP.map(key)}</div>
          {PAD.map((row) => row.map(key))}
        </div>
      </div>
    </div>
  );
}
