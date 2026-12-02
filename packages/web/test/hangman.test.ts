import { describe, expect, it } from 'vitest';
import {
  abandonRound,
  applyGuess,
  applySolve,
  beginRound,
  checkWord,
  commitWord,
  dropPlayer,
  type HmState,
  isFree,
  MAX_WRONG,
  maskOf,
  newGame,
  nextRound,
  normalizeWord,
  passTurn,
  pickerOf,
  positions,
  randomSalt,
  roundView,
  scoreBoard,
  verifyRound,
} from '../src/ui/games/hangman-logic.ts';

const WORD = 'BIG CAT';
const SALT = 'a1b2c3';

async function started(players: string[], word = WORD, salt = SALT): Promise<HmState> {
  return beginRound(newGame(players), await commitWord(word, salt), maskOf(word), 'Animals');
}

/** Plays guesses (letters, or '=TEXT' to solve) as whoever's turn it is. */
function play(st: HmState, guesses: string[], word = WORD, salt = SALT): HmState {
  for (const g of guesses) {
    const by = st.turn!;
    const next = g.startsWith('=') ? applySolve(st, by, g.slice(1), word, salt) : applyGuess(st, by, g, word, salt);
    if (!next) throw new Error(`guess ${g} by ${by} rejected`);
    st = next;
  }
  return st;
}

describe('words', () => {
  it('normalizes and validates', () => {
    expect(normalizeWord('  big   cat ')).toBe('BIG CAT');
    expect(checkWord('big cat')).toBeNull();
    expect(checkWord('ab')).not.toBeNull();
    expect(checkWord('x'.repeat(31))).not.toBeNull();
    expect(checkWord('café')).not.toBeNull();
    expect(checkWord('r2d2')).not.toBeNull();
    expect(maskOf(WORD)).toBe('___ ___');
  });

  it('finds every position of a letter', () => {
    expect(positions('BANANA', 'A')).toEqual([1, 3, 5]);
    expect(positions('BANANA', 'Z')).toEqual([]);
  });

  it('makes a fresh salt each time', () => {
    expect(randomSalt()).toMatch(/^[0-9a-f]{32}$/);
    expect(randomSalt()).not.toBe(randomSalt());
  });
});

describe('commitment and cheating detection', () => {
  it('accepts an honest picker', async () => {
    const st = play(await started(['p', 'a']), ['A', 'Z', 'B', 'I', 'G', 'C', 'T']);
    const r = st.rounds[0];
    expect(r.end).toBe('revealed');
    expect(r.word).toBe(WORD);
    expect(await verifyRound(r)).toEqual({ ok: true });
  });

  it('catches a different word than the one committed to', async () => {
    const st = play(await started(['p', 'a']), ['=BIG CAT']);
    expect(await verifyRound({ ...st.rounds[0], word: 'BIG DOG' })).toMatchObject({ ok: false });
    expect(await verifyRound({ ...st.rounds[0], salt: 'other' })).toMatchObject({ ok: false });
  });

  it('catches a lie about a letter', async () => {
    // The picker claims there's no A, then reveals the real word at the end.
    const st = play(await started(['p', 'a']), ['A', 'B', 'I', 'G', 'C', 'T'], 'BIG CXT');
    const r = { ...st.rounds[0], end: 'hanged' as const, word: WORD, salt: SALT };
    expect(await verifyRound(r)).toEqual({ ok: false, reason: 'The answer for A was wrong.' });
  });

  it('catches a rejected correct solve', async () => {
    const st = play(await started(['p', 'a']), ['=BIG CAT'], 'BIG COT');
    const r = { ...st.rounds[0], end: 'hanged' as const, word: WORD, salt: SALT };
    expect(await verifyRound(r)).toMatchObject({ ok: false });
  });

  it('catches a mask that does not fit the word', async () => {
    const st = await started(['p', 'a']);
    const r = { ...st.rounds[0], mask: '____ __', end: 'hanged' as const, word: WORD, salt: SALT };
    expect(await verifyRound(r)).toMatchObject({ ok: false });
  });

  it('counts a cheated round for the guessers', async () => {
    const st = play(await started(['p', 'a']), ['A', 'E', 'O', 'U', 'Y', 'Q'], 'BIG CXT');
    expect(st.rounds[0].end).toBe('hanged');
    const honest = scoreBoard(st, [{ ok: true }]);
    expect(honest.get('p')).toBe(3);
    const cheated = scoreBoard(st, [{ ok: false }]);
    expect(cheated.get('p')).toBe(0);
    expect(cheated.get('a')).toBe(5);
  });
});

describe('reveals and the drawing', () => {
  it('fills in revealed letters and lists misses', async () => {
    const st = play(await started(['p', 'a']), ['A', 'Z', 'Q']);
    const v = roundView(st.rounds[0]);
    expect(v.shown).toBe('___ _A_');
    expect(v.wrongLetters).toEqual(['Z', 'Q']);
    expect(v.wrong).toBe(2);
    expect(v.used.get('A')).toBe(true);
  });

  it('rejects repeated letters and bad input', async () => {
    const st = play(await started(['p', 'a']), ['A']);
    expect(applyGuess(st, 'a', 'A', WORD, SALT)).toBeNull();
    expect(applyGuess(st, 'a', 'ab', WORD, SALT)).toBeNull();
    expect(applyGuess(st, 'p', 'B', WORD, SALT)).toBeNull();
  });

  it(`ends after ${MAX_WRONG} misses and a wrong solve counts as a miss`, async () => {
    let st = play(await started(['p', 'a']), ['D', 'E', 'F', 'H', '=BIG DOG']);
    expect(roundView(st.rounds[0]).wrong).toBe(5);
    expect(st.phase).toBe('play');
    st = play(st, ['J']);
    expect(st.phase).toBe('over');
    expect(st.rounds[0].end).toBe('hanged');
  });
});

describe('scoring', () => {
  it('gives +1 per revealed letter, +5 for solving, nothing to the picker when solved', async () => {
    const st = play(await started(['p', 'a', 'b']), ['A', 'I', 'Z', '=big cat']);
    // a: A (1), b: I (1), a: Z (0), b: solve (+5)
    expect(st.rounds[0].end).toBe('solved');
    const s = scoreBoard(st, [{ ok: true }]);
    expect(s.get('a')).toBe(1);
    expect(s.get('b')).toBe(6);
    expect(s.get('p')).toBe(0);
  });

  it('counts every occurrence of a letter', async () => {
    const st = play(await started(['p', 'a'], 'BANANA'), ['A'], 'BANANA');
    expect(scoreBoard(st, []).get('a')).toBe(3);
  });

  it('gives the picker +3 only once their word is verified', async () => {
    const st = play(await started(['p', 'a']), ['D', 'E', 'F', 'H', 'J', 'K']);
    expect(scoreBoard(st, []).get('p')).toBe(0);
    expect(scoreBoard(st, [await verifyRound(st.rounds[0])]).get('p')).toBe(3);
  });
});

describe('turns and rounds', () => {
  it('rotates guessers in player order, skipping the picker', async () => {
    let st = await started(['p', 'a', 'b', 'c']);
    expect(pickerOf(st)).toBe('p');
    expect(isFree(st)).toBe(false);
    expect(st.turn).toBe('a');
    st = play(st, ['Z']);
    expect(st.turn).toBe('b');
    st = passTurn(st);
    expect(st.turn).toBe('c');
    st = passTurn(st);
    expect(st.turn).toBe('a');
  });

  it('only lets the turn holder guess in a room', async () => {
    const st = await started(['p', 'a', 'b']);
    expect(applyGuess(st, 'b', 'A', WORD, SALT)).toBeNull();
    expect(applyGuess(st, 'a', 'A', WORD, SALT)).not.toBeNull();
  });

  it('lets the single guesser guess freely in a 2-player IM', async () => {
    const st = play(await started(['p', 'a']), ['Z', 'A']);
    expect(isFree(st)).toBe(true);
    expect(st.turn).toBe('a');
  });

  it('passes the turn of a dropped guesser and gives the picker role in order', async () => {
    let st = await started(['p', 'a', 'b', 'c']);
    st = dropPlayer(st, 'a');
    expect(st.turn).toBe('b');
    st = play(st, ['=BIG CAT']);
    st = nextRound(st);
    expect(st.phase).toBe('pick');
    expect(pickerOf(st)).toBe('b');
    expect(st.rounds[1].end).toBe('skipped');
  });

  it('abandons the round when the picker goes away', async () => {
    let st = await started(['p', 'a', 'b']);
    st = abandonRound(st);
    expect(st.phase).toBe('over');
    expect(st.rounds[0].end).toBe('left');
    expect(await verifyRound(st.rounds[0])).toBeNull();
    const s = nextRound(st);
    expect(pickerOf(s)).toBe('a');
    expect(dropPlayer(newGame(['p', 'a', 'b']), 'p').rounds[0].end).toBe('skipped');
  });

  it('ends after everyone picked once, or when fewer than 2 are left', async () => {
    let st = await started(['p', 'a']);
    st = nextRound(play(st, ['=BIG CAT']));
    expect(pickerOf(st)).toBe('a');
    st = beginRound(st, await commitWord(WORD, SALT), maskOf(WORD), '');
    expect(st.turn).toBe('p');
    st = nextRound(play(st, ['=BIG CAT']));
    expect(st.phase).toBe('done');
    expect(dropPlayer(await started(['p', 'a']), 'a').phase).toBe('done');
  });
});
