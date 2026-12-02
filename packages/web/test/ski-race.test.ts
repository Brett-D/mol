import { describe, expect, it } from 'vitest';
import { PX_PER_M, RACE_M, STEP_MS, createGame, newSkier, step, type GameState } from '../src/ui/games/ski/engine.ts';
import {
  BEAST_REST_MS,
  COUNTDOWN_MS,
  MATCH_CAP_MS,
  RACE_BEAST_M,
  addReport,
  boardRows,
  finalRanking,
  ghostAt,
  goFromCountdown,
  leaderOf,
  liveOrder,
  markDone,
  matchOver,
  newChaser,
  newRaceGame,
  ordinal,
  packSkier,
  stepChaser,
  unpackSkier,
  type Chaser,
  type Field,
  type Pos,
  type Standing,
} from '../src/ui/games/ski/race.ts';

const at = (s: GameState, x: number, y: number): GameState => ({ ...s, t: 1234, player: { ...s.player, x, y, heading: 2, speed: 180 } });

describe('MOL Ski Race wire format', () => {
  it('packs a skier with its game time and reads it back', () => {
    const s = at(createGame(1, 'race', { empty: true }), 12.3456, 789.1);
    const back = unpackSkier(JSON.parse(JSON.stringify(packSkier(s))));
    expect(back?.t).toBe(1234);
    expect(back?.s).toEqual({ ...s.player, x: 12.35 });
  });

  it('rejects or repairs malformed reports', () => {
    expect(unpackSkier('nope')).toBeNull();
    expect(unpackSkier([1, 2, 3])).toBeNull();
    const w = packSkier(createGame(1, 'race', { empty: true }));
    w[0] = 'x';
    w[14] = { evil: true } as unknown as string;
    const back = unpackSkier(w)!;
    expect(back.s.x).toBe(0);
    expect(back.s.touch).toBeNull();
  });
});

describe('MOL Ski Race ghosts', () => {
  const wire = (x: number, y: number, t: number) => packSkier({ ...createGame(1, 'race', { empty: true }), t, player: { ...newSkier(x, y) } });

  it('blends between the two reports around the render time and holds the last one', () => {
    const f: Field = new Map();
    addReport(f, 'a', wire(0, 0, 0), 0, 1000);
    addReport(f, 'a', wire(10, 100, 100), 6, 1100);
    const r = f.get('a')!;
    expect(ghostAt(r, 1050)).toMatchObject({ s: { x: 5, y: 50 }, t: 50 });
    expect(ghostAt(r, 900)?.s.y).toBe(0);
    expect(ghostAt(r, 5000)?.s.y).toBe(100);
    expect(r.m).toBe(6);
  });

  it('ignores reports that arrive out of order and keeps only the recent ones', () => {
    const f: Field = new Map();
    for (let i = 0; i < 30; i++) addReport(f, 'a', wire(0, i, i), i, 1000 + i * 100);
    addReport(f, 'a', wire(0, -5, 0), 0, 1500);
    const r = f.get('a')!;
    expect(r.samples.length).toBeLessThanOrEqual(12);
    expect(r.samples[r.samples.length - 1].s.y).toBe(29);
  });
});

describe('MOL Ski Race standings', () => {
  const list: Standing[] = [
    { id: 'slow', m: 1500, done: 90_000, doneAt: 5 },
    { id: 'fast', m: 1500, done: 62_400, doneAt: 9 },
    { id: 'far', m: 900, done: null, doneAt: 0 },
    { id: 'near', m: 300, done: null, doneAt: 0 },
  ];

  it('ranks finishers by time, then the rest by distance, in the server format', () => {
    expect(liveOrder('race', list).map((s) => s.id)).toEqual(['fast', 'slow', 'far', 'near']);
    expect(finalRanking('slalom', list)).toEqual([
      { id: 'fast', score: '1:02.4' },
      { id: 'slow', score: '1:30.0' },
      { id: 'far', score: 'DNF · 900 m' },
      { id: 'near', score: 'DNF · 300 m' },
    ]);
  });

  it('ranks the longest run by metres', () => {
    const long: Standing[] = [
      { id: 'a', m: 800, done: 800, doneAt: 1 },
      { id: 'b', m: 2400, done: 2400, doneAt: 2 },
      { id: 'c', m: 1200, done: null, doneAt: 0 },
    ];
    expect(liveOrder('long', long).map((s) => s.id)).toEqual(['b', 'c', 'a']);
    expect(finalRanking('long', long)).toEqual([
      { id: 'b', score: '2400 m' },
      { id: 'a', score: '800 m' },
      { id: 'c', score: 'DNF · 1200 m' },
    ]);
  });

  it('shows the top five plus me', () => {
    const many: Standing[] = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, m: 1000 - i * 10, done: null, doneAt: 0 }));
    const rows = boardRows(liveOrder('race', many), 'p7');
    expect(rows.map((r) => r.place)).toEqual([1, 2, 3, 4, 5, 8]);
    expect(boardRows(liveOrder('race', many), 'p2')).toHaveLength(5);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd']);
  });

  it('ends a chat match when everyone is done or gone, or at the cap', () => {
    const f: Field = new Map();
    markDone(f, 'a', 60_000, 1500, 1);
    const here = new Set(['a', 'b']);
    expect(matchOver(['a', 'b'], f, here, 70_000, 15_000)).toBe(false);
    expect(matchOver(['a', 'b'], f, new Set(['a']), 70_000, 15_000)).toBe(true);
    expect(matchOver(['a', 'b'], f, new Set(['a']), 5_000, 15_000)).toBe(false);
    expect(matchOver(['a', 'b'], f, here, MATCH_CAP_MS, 15_000)).toBe(true);
    markDone(f, 'b', 65_000, 1500, 2);
    expect(matchOver(['a', 'b'], f, here, 70_000, 15_000)).toBe(true);
  });
});

describe('MOL Ski Race course', () => {
  it('starts on the server countdown, unless the clocks are clearly off', () => {
    expect(goFromCountdown(10_000, 3_000)).toBe(10_000);
    expect(goFromCountdown(2_000, 3_000)).toBe(2_000);
    expect(goFromCountdown(10_000_000, 3_000)).toBe(3_000 + COUNTDOWN_MS);
    expect(goFromCountdown(null, 3_000)).toBe(3_000 + COUNTDOWN_MS);
  });
  it('has a finish line at the race distance, no beast and no other skiers', () => {
    let s = newRaceGame(5, 'race');
    expect(s.course.finishY).toBe(RACE_M * PX_PER_M);
    expect(s.beastNextY).toBeNull();
    s = { ...s, player: { ...s.player, y: RACE_M * PX_PER_M - 3, speed: 300 } };
    for (let i = 0; i < 10; i++) s = step(s, {}, STEP_MS);
    expect(s.status).toBe('finished');
    expect(s.npcs).toEqual([]);
    expect(newRaceGame(5, 'long').beastNextY).toBeNull();
  });
});

describe('MOL Ski Race snow beast', () => {
  const Y = RACE_BEAST_M * PX_PER_M;
  const run = (c: Chaser, frames: number, lead: (i: number) => Pos | null, out: (id: string) => boolean = () => false) => {
    let reached: string | null = null;
    let woke = false;
    for (let i = 0; i < frames && !reached; i++) {
      const r = stepChaser(c, 7, lead(i), STEP_MS, out);
      c = r.c;
      reached ??= r.reached;
      woke ||= r.woke;
    }
    return { c, reached, woke };
  };

  it('picks the skier furthest downhill', () => {
    expect(leaderOf([])).toBeNull();
    expect(leaderOf([{ id: 'a', x: 0, y: 10 }, { id: 'b', x: 0, y: 30 }, { id: 'c', x: 0, y: 30 }])?.id).toBe('b');
  });

  it('wakes behind the leader after the threshold and catches a stopped leader', () => {
    expect(run(newChaser(), 30, () => ({ id: 'a', x: 0, y: Y - 100 })).c.b).toBeNull();
    const r = run(newChaser(), 60 * 5, () => ({ id: 'a', x: 0, y: Y + 10 }));
    expect(r.woke).toBe(true);
    expect(r.reached).toBe('a');
  });

  it('switches to whoever takes the lead', () => {
    let r = run(newChaser(), 10, () => ({ id: 'a', x: 0, y: Y + 10 }));
    expect(r.c.target).toBe('a');
    r = run(r.c, 1, () => ({ id: 'b', x: 50, y: Y + 40 }));
    expect(r.c.target).toBe('b');
  });

  it('rests after its target is out, then comes back behind the next leader', () => {
    const caught = run(newChaser(), 60 * 5, () => ({ id: 'a', x: 0, y: Y + 10 }));
    expect(caught.reached).toBe('a');
    const next = { id: 'b', x: 400, y: Y - 500 };
    const out = (id: string) => id === 'a';
    let r = run(caught.c, 1, () => next, out);
    expect(r.c.b).toBeNull();
    expect(r.c.rest).toBeGreaterThan(0);
    r = run(r.c, Math.ceil(BEAST_REST_MS / STEP_MS) + 2, () => next, out);
    expect(r.c.b).not.toBeNull();
    expect(r.c.target).toBe('b');
    expect(r.c.b!.y).toBeLessThan(next.y);
  });

  it('gives up on a leader who gets far enough ahead', () => {
    const r0 = run(newChaser(), 2, () => ({ id: 'a', x: 0, y: Y + 10 }));
    const r = run(r0.c, 1, () => ({ id: 'a', x: 0, y: Y + 10 + 3000 }));
    expect(r.c.b).toBeNull();
    expect(r.c.nextY).toBeGreaterThan(Y + 3000);
  });
});
