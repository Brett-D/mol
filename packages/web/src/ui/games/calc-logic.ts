/**
 * The standard calculator as a tiny state machine, without any DOM: `press(state, key)` returns the next
 * state and `display(state)` the text for the LCD.
 */

export type Op = '+' | '-' | '*' | '/';
export type Key =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
  | '.'
  | Op
  | '='
  | '%'
  | 'sqrt'
  | 'inv'
  | 'neg'
  | 'back'
  | 'CE'
  | 'C'
  | 'MC'
  | 'MR'
  | 'MS'
  | 'M+';

export interface CalcState {
  /** Text on the display (what's being typed, or the last result). */
  entry: string;
  /** Left operand waiting for the pending operator. */
  acc: number;
  op: Op | null;
  /** The next digit starts a new number instead of extending this one. */
  fresh: boolean;
  /** A right operand has been given since the operator was pressed (typed, recalled, or from √ etc.). */
  ready: boolean;
  /** What '=' repeats. */
  lastOp: Op | null;
  lastArg: number;
  memory: number;
  error: string | null;
  /** Full-precision value behind a computed display (the display itself is rounded). */
  exact: number | null;
}

export const MAX_DIGITS = 16;
export const DIV_ZERO = 'Cannot divide by zero';
export const BAD_INPUT = 'Invalid input for function';
export const OVERFLOW = 'Overflow';

export const initialState: CalcState = {
  entry: '0',
  acc: 0,
  op: null,
  fresh: true,
  ready: false,
  lastOp: null,
  lastArg: 0,
  memory: 0,
  error: null,
  exact: null,
};

/** Rounds away float noise (15 significant digits) and drops trailing zeros: 0.1 + 0.2 → "0.3". */
export function format(n: number): string {
  const r = Number(n.toPrecision(15));
  return Object.is(r, -0) ? '0' : String(r);
}

const value = (s: CalcState) => s.exact ?? Number(s.entry);

function apply(a: number, op: Op, b: number): number | string {
  switch (op) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return b === 0 ? DIV_ZERO : a / b;
  }
}

/** A computed number becomes the shown result (or an error). */
function result(s: CalcState, r: number | string, extra: Partial<CalcState> = {}): CalcState {
  if (typeof r === 'string') return { ...s, ...extra, error: r };
  if (!Number.isFinite(r)) return { ...s, ...extra, error: OVERFLOW };
  return { ...s, ...extra, entry: format(r), exact: r, fresh: true };
}

function digit(s0: CalcState, d: string): CalcState {
  const s = { ...s0, exact: null };
  if (s.fresh) return { ...s, entry: d === '.' ? '0.' : d, fresh: false, ready: true };
  if (d === '.') return s.entry.includes('.') ? s0 : { ...s, entry: s.entry + '.' };
  if (s.entry.replace(/[-.]/g, '').length >= MAX_DIGITS) return s0;
  if (s.entry === '0') return { ...s, entry: d };
  if (s.entry === '-0') return { ...s, entry: '-' + d };
  return { ...s, entry: s.entry + d };
}

export function press(s: CalcState, key: Key): CalcState {
  if (key === 'C' || (key === 'CE' && s.error)) return { ...initialState, memory: s.memory };
  // CE right after an operator counts as entering 0 (5 × CE + 1 = 1), not as no number yet.
  if (key === 'CE') return { ...s, entry: '0', exact: null, fresh: true, ready: s.op ? true : s.ready };
  if (s.error) return s;

  switch (key) {
    case '.':
      return digit(s, key);
    case '+':
    case '-':
    case '*':
    case '/': {
      if (s.op && s.ready) {
        const r = apply(s.acc, s.op, value(s));
        const next = result(s, r, { op: key, ready: false });
        return next.error ? next : { ...next, acc: value(next) };
      }
      // A second operator in a row just replaces the first.
      return { ...s, acc: s.op ? s.acc : value(s), op: key, fresh: true, ready: false };
    }
    case '=': {
      if (s.op) {
        const arg = value(s);
        return result(s, apply(s.acc, s.op, arg), { op: null, ready: false, lastOp: s.op, lastArg: arg });
      }
      if (s.lastOp) return result(s, apply(value(s), s.lastOp, s.lastArg), { ready: false });
      return { ...s, entry: format(value(s)), exact: value(s), fresh: true };
    }
    case '%':
      // Classic behaviour: "a op b %" turns b into b percent of a; with nothing pending it gives 0.
      return result(s, s.op ? (s.acc * value(s)) / 100 : 0, { ready: true });
    case 'sqrt':
      return result(s, value(s) < 0 ? BAD_INPUT : Math.sqrt(value(s)), { ready: true });
    case 'inv':
      return result(s, value(s) === 0 ? DIV_ZERO : 1 / value(s), { ready: true });
    case 'neg':
      if (s.fresh) return result(s, -value(s), { ready: true });
      return { ...s, entry: s.entry.startsWith('-') ? s.entry.slice(1) : '-' + s.entry, exact: null };
    case 'back': {
      if (s.fresh) return s;
      const e = s.entry.slice(0, -1);
      return { ...s, entry: e === '' || e === '-' || e === '-0' ? '0' : e, exact: null };
    }
    case 'MC':
      return { ...s, memory: 0 };
    case 'MR':
      return { ...s, entry: format(s.memory), exact: s.memory, fresh: true, ready: true };
    case 'MS':
      return { ...s, memory: value(s), fresh: true };
    case 'M+': {
      // Memory never holds Infinity: an overflowing add shows Overflow and keeps the old memory.
      const m = s.memory + value(s);
      return Number.isFinite(m) ? { ...s, memory: m, fresh: true } : { ...s, error: OVERFLOW };
    }
    default:
      return digit(s, key);
  }
}

/** Text for the display. */
export function display(s: CalcState): string {
  return s.error ?? s.entry;
}

/** Whether the "M" indicator is lit. */
export const hasMemory = (s: CalcState) => s.memory !== 0;

/** Pastes a number into the display; anything that isn't a number is ignored. */
export function paste(s: CalcState, text: string): CalcState {
  const t = text.trim().replace(/,/g, '');
  if (s.error || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return s;
  const n = Number(t);
  if (!Number.isFinite(n)) return s;
  return { ...s, entry: format(n), exact: n, fresh: true, ready: true };
}
