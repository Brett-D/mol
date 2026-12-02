import { describe, expect, it } from 'vitest';
import {
  addCommit,
  addReveal,
  advanceTurn,
  type Card,
  CATS,
  checkReveal,
  commitOf,
  completeRoll,
  currentPlayer,
  type DiceState,
  deriveDice,
  diceRanking,
  dropDicePlayer,
  faceFromByte,
  fillDice,
  legalCats,
  newDiceGame,
  randomSecret,
  ROUNDS,
  scoreFor,
  scoreTurn,
  skipTurn,
  startRoll,
  takeCat,
  toggleHold,
  toReveal,
  totals,
  verifyRoll,
} from '../src/ui/games/dice-logic.ts';

const S1 = '11'.repeat(32);
const S2 = '22'.repeat(32);
const S3 = '33'.repeat(32);

describe('fair rolls', () => {
  it('gives the same dice for the same secrets, round and roll', async () => {
    const a = await deriveDice([S1, S2], 4, 2, 5);
    expect(await deriveDice([S1, S2], 4, 2, 5)).toEqual(a);
    expect(a).toHaveLength(5);
    expect(a.every((d) => d >= 1 && d <= 6)).toBe(true);
  });

  it('changes the dice when anything changes', async () => {
    const a = (await deriveDice([S1, S2], 4, 2, 5)).join('');
    const variants = [
      await deriveDice([S1, S3], 4, 2, 5),
      await deriveDice([S2, S1], 4, 2, 5),
      await deriveDice([S1], 4, 2, 5),
      await deriveDice([S1, S2], 5, 2, 5),
      await deriveDice([S1, S2], 4, 3, 5),
    ];
    for (const v of variants) expect(v.join('')).not.toBe(a);
  });

  it('maps bytes to faces without bias', () => {
    const seen = [0, 0, 0, 0, 0, 0, 0];
    for (let b = 0; b < 256; b++) {
      const f = faceFromByte(b);
      if (f !== null) seen[f]++;
    }
    expect(seen.slice(1)).toEqual([42, 42, 42, 42, 42, 42]);
    for (const b of [252, 253, 254, 255]) expect(faceFromByte(b)).toBeNull();
  });

  it('can produce many dice (extends the hash when it runs out)', async () => {
    const many = await deriveDice([S1], 1, 1, 100);
    expect(many).toHaveLength(100);
    expect(new Set(many).size).toBe(6);
  });

  it('keeps held dice', () => {
    expect(fillDice([1, 2, 3, 4, 5], [true, false, true, false, false], [6, 6, 6])).toEqual([1, 6, 3, 6, 6]);
  });

  it('checks reveals against commitments', async () => {
    const s = randomSecret();
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(await checkReveal(s, await commitOf(s))).toBe(true);
    expect(await checkReveal(S1, await commitOf(S2))).toBe(false);
    expect(await checkReveal('not hex', await commitOf(S1))).toBe(false);
  });
});

/** Runs a whole commit–reveal roll in which everyone in `secrets` takes part. */
async function roll(st: DiceState, secrets: Record<string, string>, reveal = Object.keys(secrets)): Promise<DiceState> {
  let s = startRoll(st, Object.keys(secrets), `r${st.turnNo}.${st.rolls}`)!;
  for (const [id, sec] of Object.entries(secrets)) s = addCommit(s, id, s.roll!.id, await commitOf(sec))!;
  s = toReveal(s);
  for (const id of reveal) s = addReveal(s, id, s.roll!.id, secrets[id])!;
  return completeRoll(s);
}

describe('the roll protocol', () => {
  it('produces dice everyone can verify', async () => {
    const st = await roll(newDiceGame(['a', 'b', 'c']), { a: S1, b: S2, c: S3 });
    expect(st.rolls).toBe(1);
    expect(st.roll!.stage).toBe('done');
    expect(await verifyRoll(st.roll!, st.players)).toEqual({ ok: true });
    expect(st.dice).toEqual(await deriveDice([S1, S2, S3], 1, 1, 5));
  });

  it('detects tampered dice or a reveal that does not match', async () => {
    const st = await roll(newDiceGame(['a', 'b']), { a: S1, b: S2 });
    const r = st.roll!;
    const bad = r.dice!.map((d, i) => (i === 0 ? (d % 6) + 1 : d));
    expect((await verifyRoll({ ...r, dice: bad }, st.players)).ok).toBe(false);
    expect((await verifyRoll({ ...r, reveals: { ...r.reveals, b: S3 } }, st.players)).ok).toBe(false);
  });

  it('skips a player who does not reveal, and logs it', async () => {
    const st = await roll(newDiceGame(['a', 'b']), { a: S1, b: S2 }, ['a']);
    expect(st.roll!.skipped).toEqual(['b']);
    expect(st.dice).toEqual(await deriveDice([S1], 1, 1, 5));
    expect(st.log.at(-1)).toEqual(['b', "didn't reveal in time and was skipped for this roll"]);
    expect(await verifyRoll(st.roll!, st.players)).toEqual({ ok: true });
  });

  it('cancels a roll nobody revealed instead of making predictable dice', async () => {
    const st = await roll(newDiceGame(['a', 'b']), { a: S1, b: S2 }, []);
    expect(st.roll).toBeNull();
    expect(st.rolls).toBe(0);
  });

  it('skips a player who does not commit', async () => {
    let s = startRoll(newDiceGame(['a', 'b']), ['a', 'b'], 'x')!;
    s = addCommit(s, 'a', 'x', await commitOf(S1))!;
    expect(addCommit(s, 'a', 'x', await commitOf(S2))).toBeNull();
    expect(addCommit(s, 'z', 'x', await commitOf(S2))).toBeNull();
    s = toReveal(s);
    expect(s.roll!.parts).toEqual(['a']);
    expect(s.roll!.skipped).toEqual(['b']);
  });

  it('only rerolls dice that are not held, at most 3 times', async () => {
    let st = await roll(newDiceGame(['a', 'b']), { a: S1, b: S2 });
    st = toggleHold(st, 0)!;
    st = toggleHold(st, 4)!;
    const before = st.dice;
    st = await roll(st, { a: S3, b: S1 });
    expect(st.dice[0]).toBe(before[0]);
    expect(st.dice[4]).toBe(before[4]);
    st = await roll(st, { a: S2, b: S3 });
    expect(st.rolls).toBe(3);
    expect(startRoll(st, ['a', 'b'], 'more')).toBeNull();
    expect(toggleHold(st, 1)).toBeNull();
  });
});

const card = (c: Card) => c;

describe('scoring', () => {
  it('scores the upper section', () => {
    expect(scoreFor('ones', [1, 1, 2, 3, 1], {})).toBe(3);
    expect(scoreFor('twos', [2, 2, 2, 2, 5], {})).toBe(8);
    expect(scoreFor('threes', [1, 2, 4, 5, 6], {})).toBe(0);
    expect(scoreFor('fours', [4, 4, 1, 1, 1], {})).toBe(8);
    expect(scoreFor('fives', [5, 5, 5, 1, 2], {})).toBe(15);
    expect(scoreFor('sixes', [6, 6, 6, 6, 6], {})).toBe(30);
  });

  it('scores the lower section', () => {
    expect(scoreFor('three', [3, 3, 3, 2, 1], {})).toBe(12);
    expect(scoreFor('three', [3, 3, 2, 2, 1], {})).toBe(0);
    expect(scoreFor('four', [5, 5, 5, 5, 2], {})).toBe(22);
    expect(scoreFor('four', [5, 5, 5, 2, 2], {})).toBe(0);
    expect(scoreFor('full', [2, 2, 3, 3, 3], {})).toBe(25);
    expect(scoreFor('full', [2, 2, 3, 3, 4], {})).toBe(0);
    expect(scoreFor('short', [1, 2, 3, 4, 6], {})).toBe(30);
    expect(scoreFor('short', [3, 4, 5, 6, 3], {})).toBe(30);
    expect(scoreFor('short', [1, 2, 3, 5, 6], {})).toBe(0);
    expect(scoreFor('long', [2, 3, 4, 5, 6], {})).toBe(40);
    expect(scoreFor('long', [1, 2, 3, 4, 6], {})).toBe(0);
    expect(scoreFor('five', [4, 4, 4, 4, 4], {})).toBe(50);
    expect(scoreFor('five', [4, 4, 4, 4, 1], {})).toBe(0);
    expect(scoreFor('any', [1, 2, 3, 4, 6], {})).toBe(16);
  });

  it('adds the upper bonus at 63', () => {
    const c = card({ ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18 });
    expect(totals(c)).toMatchObject({ upper: 63, bonus: 35, total: 98 });
    expect(totals({ ...c, sixes: 12 })).toMatchObject({ upper: 57, bonus: 0, total: 57 });
  });

  it('gives +100 for each extra high five and applies joker rules', () => {
    const five = [3, 3, 3, 3, 3];
    // Threes open: forced to take it.
    expect(legalCats({ five: 50 }, five)).toEqual(['threes']);
    let r = takeCat({ five: 50 }, 0, 'threes', five)!;
    expect(r.card.threes).toBe(15);
    expect(r.extra).toBe(1);
    expect(takeCat({ five: 50 }, 0, 'any', five)).toBeNull();
    // Threes used: any open lower box, at full value.
    const c = card({ five: 50, threes: 9 });
    expect(legalCats(c, five)).toEqual(['three', 'four', 'full', 'short', 'long', 'any']);
    expect(scoreFor('long', five, c)).toBe(40);
    expect(scoreFor('full', five, c)).toBe(25);
    r = takeCat(c, 1, 'long', five)!;
    expect(r.card.long).toBe(40);
    expect(r.extra).toBe(2);
    expect(totals(r.card, r.extra).fiveBonus).toBe(200);
    // Lower section full: any open upper box, scoring 0.
    const full = card({ five: 50, threes: 9, three: 1, four: 1, full: 25, short: 30, long: 40, any: 20 });
    expect(legalCats(full, five)).toEqual(['ones', 'twos', 'fours', 'fives', 'sixes']);
    expect(takeCat(full, 0, 'ones', five)!.card.ones).toBe(0);
    // High Five scratched (0): joker rules apply but no bonus.
    r = takeCat({ five: 0, threes: 3 }, 0, 'short', five)!;
    expect(r.card.short).toBe(30);
    expect(r.extra).toBe(0);
  });

  it('does not let you reuse a category', () => {
    expect(legalCats({ any: 10 }, [1, 2, 3, 4, 5])).not.toContain('any');
    expect(takeCat({ any: 10 }, 0, 'any', [1, 2, 3, 4, 5])).toBeNull();
  });
});

describe('turns and the end of the game', () => {
  it('needs a roll before scoring and passes the turn after scoring', async () => {
    let st = newDiceGame(['a', 'b']);
    expect(scoreTurn(st, 'any')).toBeNull();
    st = await roll(st, { a: S1, b: S2 });
    st = scoreTurn(st, 'any')!;
    expect(currentPlayer(st)).toBe('b');
    expect(st.rolls).toBe(0);
    expect(st.cards.a.any).toBeGreaterThan(0);
    expect(st.log.at(-1)![0]).toBe('a');
  });

  it(`ends after ${ROUNDS} rounds with a ranking`, async () => {
    let st = newDiceGame(['a', 'b']);
    for (let i = 0; i < ROUNDS * 2; i++) {
      expect(st.phase).toBe('play');
      st = await roll(st, { a: S1, b: S2 });
      const id = currentPlayer(st);
      st = scoreTurn(st, CATS.find((c) => st.cards[id][c] === undefined)!)!;
    }
    expect(st.phase).toBe('done');
    expect(Object.keys(st.cards.a)).toHaveLength(13);
    expect(Object.keys(st.cards.b)).toHaveLength(13);
    const rank = diceRanking(st);
    expect(rank[0].score).toBeGreaterThanOrEqual(rank[1].score);
  });

  it('skips away players and drops gone ones', () => {
    let st = newDiceGame(['a', 'b', 'c']);
    st = skipTurn(st);
    expect(currentPlayer(st)).toBe('b');
    st = dropDicePlayer(st, 'c');
    st = advanceTurn(st);
    expect(currentPlayer(st)).toBe('a');
    expect(st.round).toBe(2);
    st = dropDicePlayer(st, 'b');
    expect(st.phase).toBe('done');
  });

  it('drops a player who was taking part in a roll', async () => {
    let st = startRoll(newDiceGame(['a', 'b', 'c']), ['a', 'b', 'c'], 'x')!;
    st = addCommit(st, 'a', 'x', await commitOf(S1))!;
    st = dropDicePlayer(st, 'c');
    expect(st.roll!.parts).toEqual(['a', 'b']);
    expect(st.roll!.skipped).toEqual(['c']);
  });
});
