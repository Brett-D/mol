import { describe, expect, it } from 'vitest';
import { type Board, chord, createBoard, emptyBoard, minesLeft, mulberry32, neighbours, reveal, toggleFlag } from '../src/ui/games/mines-logic.ts';

const mineCount = (b: Board) => b.cells.filter((c) => c.mine).length;

/** A hand-made board: '*' is a mine. */
function boardOf(rows: string[]): Board {
  const b = emptyBoard(rows[0].length, rows.length, 0);
  rows.forEach((r, y) => [...r].forEach((ch, x) => (b.cells[y * b.w + x].mine = ch === '*')));
  b.mines = mineCount(b);
  b.cells.forEach((c, i) => (c.adj = neighbours(b, i).filter((n) => b.cells[n].mine).length));
  b.status = 'playing';
  return b;
}

describe('Mine Hunt', () => {
  it('never puts a mine on or around the first click, and lays the right number', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const b = createBoard(9, 9, 10, 4, 4, mulberry32(seed));
      expect(mineCount(b)).toBe(10);
      const safe = 4 * 9 + 4;
      for (const i of [safe, ...neighbours(b, safe)]) expect(b.cells[i].mine).toBe(false);
      expect(b.cells[safe].open).toBe(true);
      expect(b.status === 'playing' || b.status === 'won').toBe(true);
    }
    // Crowded corner: still exact mine count, still safe.
    const full = createBoard(3, 3, 8, 0, 0, mulberry32(7));
    expect(mineCount(full)).toBe(8);
    expect(full.cells[0].mine).toBe(false);
    expect(full.status).toBe('won');
  });

  it('gives the same board for the same seed', () => {
    const a = createBoard(30, 16, 99, 3, 5, mulberry32(1234));
    const b = createBoard(30, 16, 99, 3, 5, mulberry32(1234));
    const c = createBoard(30, 16, 99, 3, 5, mulberry32(1235));
    expect(a.cells.map((x) => x.mine)).toEqual(b.cells.map((x) => x.mine));
    expect(a.cells.map((x) => x.mine)).not.toEqual(c.cells.map((x) => x.mine));
  });

  it('flood-reveals zeros up to the numbers', () => {
    const b = reveal(boardOf(['....', '....', '...*']), 0, 0);
    const open = b.cells.map((c) => (c.open ? 'o' : '.')).join('');
    expect(open).toBe('oooo' + 'oooo' + 'ooo.');
    expect(b.status).toBe('won');
    expect(b.cells[11].flag).toBe(true);
  });

  it('flags block digging and count down mines left', () => {
    let b = boardOf(['*..', '...', '..*']);
    b = toggleFlag(b, 1, 1);
    expect(minesLeft(b)).toBe(1);
    expect(reveal(b, 1, 1)).toBe(b);
    b = toggleFlag(b, 1, 1);
    expect(minesLeft(b)).toBe(2);
  });

  it('chords when the flags match, and loses on a wrong flag', () => {
    let b = boardOf(['*..', '...', '...']);
    b = reveal(b, 1, 1);
    expect(chord(b, 1, 1)).toBe(b); // no flags yet
    const good = chord(toggleFlag(b, 0, 0), 1, 1);
    expect(good.status).toBe('won');

    const wrong = chord(toggleFlag(b, 2, 2), 1, 1);
    expect(wrong.status).toBe('lost');
    expect(wrong.exploded).toBe(0);
  });

  it('loses on a mine and wins when every safe cell is open', () => {
    const b = boardOf(['*.', '..']);
    const lost = reveal(b, 0, 0);
    expect(lost.status).toBe('lost');
    expect(lost.exploded).toBe(0);
    expect(reveal(lost, 1, 1)).toBe(lost);

    let w = reveal(b, 1, 0);
    w = reveal(w, 0, 1);
    expect(w.status).toBe('playing');
    w = reveal(w, 1, 1);
    expect(w.status).toBe('won');
  });
});
