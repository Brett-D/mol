import { describe, expect, it } from 'vitest';
import {
  type Card,
  type State,
  SCORE,
  autoFinishSteps,
  autoMove,
  autoTarget,
  canMove,
  deal,
  drawStock,
  isWon,
  move,
  undo,
} from '../src/ui/games/patience-rules.ts';

const c = (suit: 0 | 1 | 2 | 3, rank: number, up = true): Card => ({ id: suit * 13 + rank - 1, suit, rank, up });

/** A hand-built position (cards not listed are simply absent). */
function board(p: Partial<Pick<State, 'tableau' | 'foundations' | 'stock' | 'waste' | 'draw' | 'score' | 'fan'>>): State {
  return {
    seed: 1,
    draw: 1,
    tableau: [[], [], [], [], [], [], []],
    foundations: [[], [], [], []],
    stock: [],
    waste: [],
    fan: 0,
    score: 0,
    redeals: 0,
    moves: 0,
    prev: null,
    ...p,
  };
}

describe('deal', () => {
  it('lays out 7 piles of 1..7 with only the top card up, and 24 in the stock', () => {
    const s = deal(42);
    expect(s.tableau.map((t) => t.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const t of s.tableau) expect(t.map((x) => x.up)).toEqual(t.map((_, i) => i === t.length - 1));
    expect(s.stock).toHaveLength(24);
    expect(s.stock.every((x) => !x.up)).toBe(true);
    const ids = [...s.tableau.flat(), ...s.stock].map((x) => x.id).sort((a, b) => a - b);
    expect(ids).toEqual(Array.from({ length: 52 }, (_, i) => i));
  });

  it('is deterministic per seed', () => {
    expect(deal(7)).toEqual(deal(7));
    expect(deal(7).stock).not.toEqual(deal(8).stock);
  });
});

describe('moves', () => {
  it('builds down in alternating colours on the tableau', () => {
    const s = board({ tableau: [[c(1, 9)], [c(0, 8)], [c(3, 8)], [c(2, 8)], [], [], []] });
    expect(canMove(s, 't1', 0, 't0')).toBe(true); // black 8 on red 9
    expect(canMove(s, 't3', 0, 't0')).toBe(false); // red on red
    expect(canMove(s, 't0', 0, 't1')).toBe(false); // 9 on 8
    expect(canMove(s, 't1', 0, 't4')).toBe(false); // only Kings to empty columns
    expect(canMove(board({ tableau: [[c(0, 13)], [c(1, 3)], [], [], [], [], []] }), 't0', 0, 't2')).toBe(true);
  });

  it('moves face-up runs and flips the uncovered card for +5', () => {
    const s = board({ tableau: [[c(3, 2, false), c(1, 9), c(0, 8)], [c(3, 10)], [], [], [], [], []] });
    expect(canMove(s, 't0', 0, 't1')).toBe(false); // face-down card can't be picked
    const n = move(s, 't0', 1, 't1')!;
    expect(n.tableau[1].map((x) => x.rank)).toEqual([10, 9, 8]);
    expect(n.tableau[0]).toEqual([c(3, 2, true)]);
    expect(n.score).toBe(SCORE.flip);
  });

  it('builds foundations up by suit from the Ace, one card at a time', () => {
    const s = board({ tableau: [[c(1, 1)], [c(1, 3), c(1, 2)], [c(2, 2)], [], [], [], []] });
    expect(canMove(s, 't2', 0, 'f0')).toBe(false); // 2 on empty foundation
    const a = move(s, 't0', 0, 'f0')!;
    expect(a.score).toBe(10);
    expect(canMove(a, 't2', 0, 'f0')).toBe(false); // wrong suit
    expect(canMove(a, 't1', 0, 'f0')).toBe(false); // runs can't go to a foundation
    expect(move(a, 't1', 1, 'f0')!.foundations[0]).toHaveLength(2);
  });

  it('auto-moves to a foundation first, else to a tableau pile', () => {
    const s = board({ tableau: [[c(1, 1)], [c(0, 9)], [c(1, 8)], [], [], [], []] });
    expect(autoTarget(s, 't0', 0)).toBe('f0');
    expect(autoTarget(s, 't2', 0)).toBe('t1');
    expect(autoMove(s, 't1', 0)).toBeNull();
  });
});

describe('stock', () => {
  it('draws three at a time, then redeals the waste in order', () => {
    const stock = [c(0, 1, false), c(0, 2, false), c(0, 3, false), c(0, 4, false), c(0, 5, false)];
    let s = board({ draw: 3, stock });
    s = drawStock(s)!;
    expect(s.waste.map((x) => x.rank)).toEqual([5, 4, 3]);
    expect(s.waste.every((x) => x.up)).toBe(true);
    expect(s.fan).toBe(3);
    s = drawStock(s)!;
    expect(s.waste.map((x) => x.rank)).toEqual([5, 4, 3, 2, 1]);
    expect(s.fan).toBe(2);
    s = drawStock(s)!;
    expect(s.stock.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(s.stock.every((x) => !x.up)).toBe(true);
    expect(s.waste).toHaveLength(0);
    expect(s.redeals).toBe(1);
    expect(drawStock(board({}))).toBeNull();
  });

  it('charges -100 per redeal after the free passes, never below zero', () => {
    const one = board({ draw: 1, waste: [c(0, 1)], score: 150 });
    expect(drawStock(one)!.score).toBe(50);
    expect(drawStock({ ...one, score: 30 })!.score).toBe(0);
    let three = board({ draw: 3, waste: [c(0, 1)], score: 150 });
    const scores: number[] = [];
    for (let i = 0; i < 4; i++) {
      three = drawStock(three)!; // redeal
      scores.push(three.score);
      three = drawStock(three)!; // draw the card again
    }
    expect(scores).toEqual([150, 150, 50, 0]);
  });
});

describe('scoring and undo', () => {
  it('scores waste and foundation moves', () => {
    const s = board({ waste: [c(1, 8)], tableau: [[c(0, 9)], [], [], [], [], [], []], foundations: [[c(3, 1)], [], [], []], score: 20 });
    expect(move(s, 'w', 0, 't0')!.score).toBe(25);
    const back = board({ tableau: [[c(1, 2)], [], [], [], [], [], []], foundations: [[c(3, 1)], [], [], []], score: 20 });
    expect(move(back, 'f0', 0, 't0')!.score).toBe(5);
  });

  it('undoes several moves back to the deal', () => {
    const s0 = deal(3);
    const s1 = drawStock(s0)!;
    const s2 = drawStock(s1)!;
    expect(undo(s2)).toBe(s1);
    expect(undo(undo(s2))).toBe(s0);
    expect(undo(s0)).toBe(s0);
  });
});

describe('end of game', () => {
  const full = (suit: 0 | 1 | 2 | 3, upTo: number) => Array.from({ length: upTo }, (_, i) => c(suit, i + 1));

  it('detects a win', () => {
    expect(isWon(board({ foundations: [full(0, 13), full(1, 13), full(2, 13), full(3, 13)] }))).toBe(true);
    expect(isWon(board({ foundations: [full(0, 13), full(1, 13), full(2, 13), full(3, 12)] }))).toBe(false);
  });

  it('auto-finishes when every card is face up, using the stock if needed', () => {
    const s = board({
      foundations: [full(0, 11), full(1, 11), full(2, 12), full(3, 12)],
      tableau: [[c(1, 13), c(0, 12)], [c(0, 13), c(1, 12)], [], [], [], [], []],
      stock: [c(2, 13, false)],
      waste: [c(3, 13)],
    });
    const steps = autoFinishSteps(s);
    expect(steps.length).toBeGreaterThan(0);
    expect(isWon(steps[steps.length - 1])).toBe(true);
    expect(autoFinishSteps(board({ tableau: [[c(0, 5, false), c(1, 4)], [], [], [], [], [], []] }))).toEqual([]);
  });
});
