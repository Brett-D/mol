import * as S from '@mol/shared/bomber';
import { describe, expect, it } from 'vitest';
import { bomberRoyale, parseInput, Royale, type RoyaleSnap } from '../src/games/bomber/royale.ts';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, name: `User ${i}` }));

function game(n: number, seed = 4242) {
  const events: Record<string, unknown>[] = [];
  const inst = bomberRoyale.create({ seed, mode: 'royale', room: 'public', emit: (e) => void events.push(e) }, players(n)) as Royale;
  return { inst, w: inst.w, events };
}
const ticks = (inst: Royale, n: number) => {
  for (let i = 0; i < n; i++) inst.tick();
};
/** Skips the in-game countdown. */
const toPlay = (inst: Royale) => ticks(inst, inst.w.cfg.countT);
const at = (w: S.World, x: number, y: number) => y * w.W + x;
const put = (w: S.World, i: number, x: number, y: number) => Object.assign(w.players[i], { x: S.centre(x), y: S.centre(y) });
/** Takes the crates away, so tests can put players anywhere. */
const clear = (w: S.World) => (w.tiles = w.tiles.map((t) => (t === S.T_SOFT ? S.T_FLOOR : t)));

describe('Bomber Royale arena', () => {
  it('grows with the head count, with spread-out spawns and clear space around each', () => {
    expect(S.royaleSize(2)).toEqual([15, 13]);
    expect(S.royaleSize(4)).toEqual([15, 13]);
    expect(S.royaleSize(20)).toEqual([41, 35]);
    const { w } = game(20);
    expect([w.W, w.H]).toEqual([41, 35]);
    const spawns = w.cfg.starts;
    expect(new Set(spawns.map(([x, y]) => `${x},${y}`)).size).toBe(20);
    for (const [x, y] of spawns) {
      expect(w.tiles[at(w, x, y)]).toBe(S.T_FLOOR);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const t = w.tiles[at(w, x + dx, y + dy)];
        expect(t === S.T_FLOOR || t === S.T_PILLAR).toBe(true);
      }
      const nearest = Math.min(...spawns.filter((s) => s[0] !== x || s[1] !== y).map(([a, b]) => Math.abs(a - x) + Math.abs(b - y)));
      expect(nearest).toBeGreaterThanOrEqual(6);
    }
    w.players.forEach((p, i) => expect([S.tileOf(p.x), S.tileOf(p.y)]).toEqual(spawns[i]));
    // Bigger arenas hide more power-ups.
    expect(w.hidden.filter(Boolean).length).toBeGreaterThan(100);
  });
});

describe('Bomber Royale module', () => {
  it('validates input strictly and ignores people who are not playing', () => {
    expect(parseInput({ d: 2, b: 3, t: 10 })).toEqual({ d: 2, b: 3, t: 10 });
    expect(parseInput({ d: 0, b: 0 })).toEqual({ d: 0, b: 0, t: null });
    for (const bad of [null, 'x', [1, 2], { d: 5, b: 0 }, { d: 1.5, b: 0 }, { d: 1, b: -1 }, { d: 1, b: '2' }, { d: 1, b: 0, t: 2e9 }, { d: 1, b: 0, x: 1 }]) {
      expect(parseInput(bad)).toBeNull();
    }
    const { inst, w } = game(2);
    toPlay(inst);
    // The first input sets the bomb counter: no bomb for it.
    inst.input('u0', { d: 0, b: 7, t: 1 });
    inst.input('mallory', { d: 2, b: 99 });
    inst.input('u1', { d: 9, b: 1 });
    inst.tick();
    expect(w.bombs.length).toBe(0);
    inst.input('u0', { d: 0, b: 8, t: 2 });
    inst.tick();
    expect(w.bombs).toEqual([{ i: S.standIdx(w, w.players[0]), fuse: S.FUSE, range: 2, owner: 0 }]);
    const before = w.players[1].x;
    ticks(inst, 5);
    expect(w.players[1].x).toBe(before);
  });

  it('protects everyone for 3 s after the start', () => {
    const { inst, w } = game(2);
    clear(w);
    toPlay(inst);
    put(w, 1, 7, 7);
    w.tiles[at(w, 7, 8)] = S.T_FLOOR;
    w.bombs.push({ i: at(w, 7, 8), fuse: 1, range: 2, owner: 0 });
    inst.tick();
    expect(w.flame[at(w, 7, 7)]).toBeGreaterThan(0);
    expect(w.players[1].alive).toBe(true);
    // Once the shield is gone, the next blast counts (and the bomb's owner gets the KO).
    ticks(inst, S.ROYALE_PROT_T - w.timer);
    w.bombs.push({ i: at(w, 7, 8), fuse: 1, range: 2, owner: 0 });
    inst.tick();
    expect(w.players[1].alive).toBe(false);
    expect(w.players[0].kills).toBe(1);
  });

  it('closes the arena ring by ring, with a warning first', () => {
    const { inst, w, events } = game(20);
    clear(w);
    toPlay(inst);
    for (let i = 2; i < 20; i++) put(w, i, 21, 17);
    put(w, 0, 1, 5);
    put(w, 1, 2, 3);
    ticks(inst, S.ROYALE_SHRINK_START - w.cfg.warnT - w.timer);
    expect(S.closingTiles(w)).toContain(at(w, 1, 5));
    expect(S.closingTiles(w)).not.toContain(at(w, 2, 3));
    expect(S.nextShrinkIn(w)).toBe(w.cfg.warnT);
    ticks(inst, w.cfg.warnT);
    expect(w.tiles[at(w, 1, 5)]).toBe(S.T_WALL);
    expect(w.tiles[at(w, 20, 1)]).toBe(S.T_WALL);
    expect(w.tiles[at(w, 3, 3)]).not.toBe(S.T_WALL);
    expect(w.players[0].alive).toBe(false);
    expect(w.players[1].alive).toBe(true);
    expect(events).toContainEqual({ k: 'ko', v: 'u0', by: null, left: 19 });
    ticks(inst, S.ROYALE_RING_EVERY);
    expect(w.players[1].alive).toBe(false);
    expect(w.tiles[at(w, 3, 3)]).toBe(S.T_FLOOR);
  });

  it('ranks the last one standing first, then by elimination order, with KOs', () => {
    const { inst, w, events } = game(4);
    clear(w);
    toPlay(inst);
    ticks(inst, S.ROYALE_PROT_T);
    // u1 knocks out u2, then u3 leaves, then u1 knocks out u0.
    put(w, 2, 7, 7);
    w.bombs.push({ i: at(w, 7, 6), fuse: 1, range: 2, owner: 1 });
    ticks(inst, 3);
    inst.leave('u3');
    expect(events).toContainEqual({ k: 'left', v: 'u3', left: 2 });
    ticks(inst, 5);
    put(w, 0, 3, 7);
    w.bombs.push({ i: at(w, 3, 6), fuse: 1, range: 2, owner: 1 });
    inst.tick();
    expect(inst.results()).toBeNull();
    ticks(inst, S.END_GRACE + w.cfg.overT);
    expect(inst.results()).toEqual([
      { id: 'u1', score: 'Winner · 2 KOs', value: 302, place: 1 },
      { id: 'u0', score: '2nd · 0 KOs', value: 200, place: 2 },
      { id: 'u3', score: '3rd · left', value: 100, place: 3 },
      { id: 'u2', score: '4th · 0 KOs', value: 0, place: 4 },
    ]);
  });

  it('calls it a draw when the last players go together', () => {
    const { inst, w } = game(2);
    clear(w);
    toPlay(inst);
    ticks(inst, S.ROYALE_PROT_T);
    put(w, 0, 5, 5);
    put(w, 1, 7, 5);
    w.tiles[at(w, 6, 5)] = S.T_FLOOR;
    w.bombs.push({ i: at(w, 6, 5), fuse: 1, range: 2, owner: 0 });
    ticks(inst, 1 + S.END_GRACE + w.cfg.overT);
    expect(inst.results()).toEqual([
      { id: 'u0', score: 'Draw · 1 KO', value: 101, place: 1 },
      { id: 'u1', score: 'Draw · 0 KOs', value: 100, place: 1 },
    ]);
  });

  it('shares one snapshot object per tick that clients can rebuild the world from', () => {
    const { inst, w } = game(12, 99);
    const first = inst.snapshot() as RoyaleSnap;
    expect(inst.snapshot()).toBe(first);
    expect(first.ids).toEqual(players(12).map((p) => p.id));
    expect(first.sd).toBe(99);
    expect(typeof first.G).toBe('string');
    const client = S.newRoyale(first.sd!, first.ids!.length);
    expect(S.applySnap(client, JSON.parse(JSON.stringify(first)), true)).not.toBeNull();

    const rng = S.mulberry32(7);
    const b = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let t = 0; t < 400; t++) {
      players(12).forEach((p, i) => {
        if (rng() < 0.03) b[i]++;
        inst.input(p.id, { d: Math.floor(rng() * 5), b: b[i], t });
      });
      inst.tick();
      if (t % 2 === 1) {
        const s = inst.snapshot();
        expect(inst.snapshot('someone-else')).toBe(s);
        expect(S.applySnap(client, JSON.parse(JSON.stringify(s)))).not.toBeNull();
      }
    }
    const strip = (x: S.World) => ({ ...x, hidden: [], chg: [], bombs: x.bombs.map((bm) => [bm.i, bm.fuse]), players: x.players.map((p) => ({ ...p, bc: 0, ko: 0, by: 0 })) });
    expect(strip(client)).toEqual(strip(w));
    inst.tick();
    expect((inst.snapshot() as RoyaleSnap).ids).toBeUndefined();
  });

  it('always finishes a 20-player round with random players before the time limit', () => {
    const { inst } = game(20, 31337);
    const rng = S.mulberry32(1);
    const b = Array(20).fill(0);
    let t = 0;
    while (!inst.results() && t < bomberRoyale.maxRoundSec * bomberRoyale.tickHz) {
      players(20).forEach((p, i) => {
        if (rng() < 0.05) inst.input(p.id, { d: Math.floor(rng() * 5), b: rng() < 0.2 ? ++b[i] : b[i], t });
      });
      inst.tick();
      t++;
    }
    expect(inst.results()?.length).toBe(20);
    expect(t).toBeLessThan(4 * 60 * bomberRoyale.tickHz);
  });
});
