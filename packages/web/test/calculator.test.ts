import { describe, expect, it } from 'vitest';
import { type CalcState, type Key, DIV_ZERO, display, hasMemory, initialState, OVERFLOW, paste, press } from '../src/ui/games/calc-logic.ts';

const run = (keys: string, s: CalcState = initialState) =>
  keys
    .split(' ')
    .filter(Boolean)
    .reduce((st, k) => press(st, k as Key), s);
const show = (keys: string) => display(run(keys));

describe('Calculator', () => {
  it('types numbers', () => {
    expect(show('0 0 1 . 5 .')).toBe('1.5');
    expect(show('1 2 3 back')).toBe('12');
    expect(show('5 neg')).toBe('-5');
  });

  it('chains operators left to right', () => {
    expect(show('2 + 3 * 4 =')).toBe('20');
    expect(show('2 + 3 *')).toBe('5');
    expect(show('9 - + 4 =')).toBe('13');
  });

  it('repeats the last operation on =', () => {
    expect(show('2 + 3 = =')).toBe('8');
    expect(show('2 + 3 = 7 =')).toBe('10');
    expect(show('3 + =')).toBe('6');
    expect(show('1 0 / 2 = = =')).toBe('1.25');
  });

  it('shows divide by zero until cleared', () => {
    const s = run('5 / 0 =');
    expect(display(s)).toBe(DIV_ZERO);
    expect(display(press(s, '7'))).toBe(DIV_ZERO);
    expect(display(run('7', press(s, 'C')))).toBe('7');
    expect(show('0 inv')).toBe(DIV_ZERO);
  });

  it('rounds away float noise', () => {
    expect(show('. 1 + . 2 =')).toBe('0.3');
    expect(show('1 / 3 * 3 =')).toBe('1');
    expect(show('1 . 1 * 3 =')).toBe('3.3');
  });

  it('remembers numbers', () => {
    let s = run('5 MS');
    expect(hasMemory(s)).toBe(true);
    s = run('3 M+ C 1 + MR =', s);
    expect(display(s)).toBe('9');
    expect(hasMemory(run('MC', s))).toBe(false);
    // Adding past the largest number shows Overflow and leaves memory as it was.
    let big = paste(initialState, '1e308');
    big = run('MS M+', big);
    expect(display(big)).toBe(OVERFLOW);
    expect(display(run('C MR', big))).toBe(display(paste(initialState, '1e308')));
  });

  it('handles percent, square root and paste', () => {
    expect(show('5 0 + 1 0 % =')).toBe('55');
    expect(show('9 sqrt')).toBe('3');
    expect(display(paste(initialState, ' 1,234.50 '))).toBe('1234.5');
    expect(display(paste(initialState, 'hello'))).toBe('0');
  });

  it('treats CE after an operator as entering 0', () => {
    expect(display(run('5 * CE + 1 ='))).toBe('1');
    expect(display(run('5 + CE 3 ='))).toBe('8');
    expect(display(run('5 * CE ='))).toBe('0');
    expect(display(run('9 - CE ='))).toBe('9');
  });
});
