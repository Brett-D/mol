import { describe, expect, it } from 'vitest';
import {
  COUNT_T,
  END_GRACE,
  FLAME_T,
  FUSE,
  H,
  I_FIRE,
  I_NONE,
  OVER_T,
  PH_COUNT,
  PH_DONE,
  PH_OVER,
  PH_PLAY,
  ROUND_T,
  SHRINK_EVERY,
  SPIRAL,
  STARTS,
  T_FLOOR,
  T_PILLAR,
  T_SOFT,
  T_WALL,
  W,
  type World,
  applySnap,
  centre,
  encodeSnap,
  genMap,
  idx,
  isPillarSpot,
  movePlayer,
  newMatch,
  step,
} from '@mol/shared/bomber';

/** A world in play with no soft blocks, players in their corners. */
function arena(n = 2): World {
  const w = newMatch(1234, n);
  w.tiles = w.tiles.map((t) => (t === T_SOFT ? T_FLOOR : t));
  w.hidden = w.hidden.map(() => I_NONE);
  w.phase = PH_PLAY;
  w.timer = 0;
  return w;
}
const place = (w: World, i: number, x: number, y: number) => Object.assign(w.players[i], { x: centre(x), y: centre(y) });
const bomb = (w: World, x: number, y: number, range = 2, fuse = 1, owner = 0) => w.bombs.push({ i: idx(x, y), fuse, range, owner });
const run = (w: World, ticks: number) => {
  for (let t = 0; t < ticks; t++) step(w, []);
};
const flameAt = (w: World, x: number, y: number) => w.flame[idx(x, y)] > 0;

describe('Bomber Arena map', () => {
  it('is the same for the same seed, different otherwise, with clear corners and a pillar grid', () => {
    expect(genMap(42)).toEqual(genMap(42));
    expect(genMap(42).tiles).not.toEqual(genMap(43).tiles);
    for (let seed = 1; seed <= 30; seed++) {
      const { tiles, hidden } = genMap(seed);
      expect(tiles.filter((t) => t === T_SOFT).length).toBeGreaterThan(40);
      for (const [sx, sy] of STARTS) {
        for (const [x, y] of [[sx, sy], [sx + (sx === 1 ? 1 : -1), sy], [sx, sy + (sy === 1 ? 1 : -1)]]) expect(tiles[idx(x, y)]).toBe(T_FLOOR);
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isPillarSpot(x, y)) expect(tiles[idx(x, y)]).toBe(T_PILLAR);
      // Power-ups are only ever hidden under soft blocks.
      hidden.forEach((h, i) => h && expect(tiles[i]).toBe(T_SOFT));
    }
  });
});

describe('Bomber Arena movement', () => {
  it('is blocked by pillars, soft blocks and bombs, but you can walk off your own bomb', () => {
    const w = arena();
    const p = w.players[0];
    place(w, 0, 1, 1);
    for (let t = 0; t < 10; t++) movePlayer(w, p, 1);
    expect(p.y).toBe(centre(1));
    w.tiles[idx(2, 1)] = T_SOFT;
    for (let t = 0; t < 10; t++) movePlayer(w, p, 2);
    expect(p.x).toBe(centre(1));
    w.tiles[idx(2, 1)] = T_FLOOR;
    bomb(w, 2, 1, 2, FUSE);
    for (let t = 0; t < 10; t++) movePlayer(w, p, 2);
    expect(p.x).toBe(centre(1));
    w.bombs = [];
    for (let t = 0; t < 10; t++) movePlayer(w, p, 2);
    expect(p.x).toBeGreaterThan(centre(2));

    place(w, 0, 1, 1);
    bomb(w, 1, 1, 2, FUSE);
    for (let t = 0; t < 10; t++) movePlayer(w, p, 3);
    expect(p.y).toBeGreaterThan(centre(1));
    // ...but not back onto it.
    place(w, 0, 1, 2);
    for (let t = 0; t < 10; t++) movePlayer(w, p, 1);
    expect(p.y).toBe(centre(2));
  });

  it('lines you up with the lane you turn into', () => {
    const w = arena();
    const p = w.players[0];
    Object.assign(p, { x: centre(1), y: centre(1) + 6 });
    movePlayer(w, p, 2);
    expect(p.y).toBe(centre(1));
    expect(p.x).toBe(centre(1) + 2);
  });
});

describe('Bomber Arena bombs', () => {
  it('go off after the fuse in a cross of the bomb range, stopped by pillars', () => {
    const w = arena();
    bomb(w, 5, 5, 2, FUSE);
    run(w, FUSE - 1);
    expect(w.bombs.length).toBe(1);
    expect(w.flame.some((f) => f > 0)).toBe(false);
    run(w, 1);
    expect(w.bombs.length).toBe(0);
    for (const [x, y] of [[5, 5], [6, 5], [7, 5], [4, 5], [3, 5], [5, 4], [5, 3], [5, 6], [5, 7]]) expect(flameAt(w, x, y)).toBe(true);
    for (const [x, y] of [[8, 5], [2, 5], [5, 2], [5, 8], [6, 6]]) expect(flameAt(w, x, y)).toBe(false);
    run(w, FLAME_T);
    expect(w.flame.some((f) => f > 0)).toBe(false);

    const v = arena();
    bomb(v, 3, 4, 3);
    run(v, 1);
    expect(flameAt(v, 3, 1)).toBe(true);
    expect(flameAt(v, 3, 7)).toBe(true);
    expect(flameAt(v, 4, 4)).toBe(false);
    expect(flameAt(v, 2, 4)).toBe(false);
  });

  it('set each other off in a chain', () => {
    const w = arena();
    bomb(w, 5, 5, 2, 1);
    bomb(w, 7, 5, 2, 40);
    bomb(w, 7, 7, 1, 40);
    run(w, 1);
    expect(w.bombs.length).toBe(0);
    expect(flameAt(w, 9, 5)).toBe(true);
    expect(flameAt(w, 7, 8)).toBe(true);
  });

  it('destroy the first soft block in the way and reveal its power-up', () => {
    const w = arena();
    w.tiles[idx(5, 3)] = T_SOFT;
    w.tiles[idx(5, 2)] = T_SOFT;
    w.hidden[idx(5, 3)] = I_FIRE;
    bomb(w, 5, 5, 4);
    run(w, 1);
    expect(w.tiles[idx(5, 3)]).toBe(T_FLOOR);
    expect(w.tiles[idx(5, 2)]).toBe(T_SOFT);
    expect(w.items[idx(5, 3)]).toBe(I_FIRE);
    expect(w.chg).toContain(idx(5, 3));
    run(w, FLAME_T);
    const p = w.players[0];
    expect(p.range).toBe(2);
    place(w, 0, 5, 3);
    run(w, 1);
    expect(p.range).toBe(3);
    expect(w.items[idx(5, 3)]).toBe(I_NONE);
  });

  it('are dropped with the bomb button, up to the player limit', () => {
    const w = arena();
    step(w, [{ d: 0, b: 1 }]);
    expect(w.bombs).toEqual([{ i: idx(1, 1), fuse: FUSE, range: 2, owner: 0 }]);
    step(w, [{ d: 3, b: 2 }]);
    expect(w.bombs.length).toBe(1);
  });

  it('knock out players caught in the blast', () => {
    const w = arena();
    bomb(w, 1, 3, 2);
    run(w, 1);
    expect(w.players[0].alive).toBe(false);
    expect(w.players[1].alive).toBe(true);
  });
});

describe('Bomber Arena rounds', () => {
  it('go to the last player standing, then the next round starts', () => {
    const w = arena();
    bomb(w, 1, 3, 2);
    run(w, 1);
    run(w, END_GRACE - 1);
    expect(w.phase).toBe(PH_PLAY);
    run(w, 1);
    expect(w.phase).toBe(PH_OVER);
    expect(w.winner).toBe(1);
    expect(w.players.map((p) => p.wins)).toEqual([0, 1]);
    run(w, OVER_T);
    expect(w.round).toBe(2);
    expect(w.phase).toBe(PH_COUNT);
    expect(w.players.every((p) => p.alive)).toBe(true);
    run(w, COUNT_T);
    expect(w.phase).toBe(PH_PLAY);
  });

  it('are a draw when everyone goes at once', () => {
    const w = arena();
    place(w, 1, 3, 1);
    bomb(w, 2, 1, 2);
    run(w, 1 + END_GRACE);
    expect(w.phase).toBe(PH_OVER);
    expect(w.winner).toBe(-2);
    expect(w.players.map((p) => p.wins)).toEqual([0, 0]);
  });

  it('end the match when someone has 3 wins', () => {
    const w = arena();
    w.players[1].wins = 2;
    bomb(w, 1, 3, 2);
    run(w, 1 + END_GRACE + OVER_T);
    expect(w.players[1].wins).toBe(3);
    expect(w.phase).toBe(PH_DONE);
  });

  it('shrink the arena from the edges in sudden death', () => {
    expect(SPIRAL[0]).toBe(idx(1, 1));
    expect(SPIRAL[12]).toBe(idx(13, 1));
    expect(SPIRAL.length).toBe(13 * 11 - 6 * 5);
    const w = arena();
    place(w, 1, 7, 5);
    w.timer = ROUND_T - 2;
    run(w, 1);
    expect(w.tiles[idx(1, 1)]).toBe(T_FLOOR);
    run(w, 1);
    expect(w.tiles[idx(1, 1)]).toBe(T_WALL);
    expect(w.players[0].alive).toBe(false);
    run(w, SHRINK_EVERY);
    expect(w.tiles[idx(2, 1)]).toBe(T_WALL);
    expect(w.tiles[idx(3, 1)]).toBe(T_FLOOR);
  });
});

describe('Bomber Arena snapshots', () => {
  it('round-trip the host state, in full and as changes', () => {
    const host = newMatch(777, 3);
    const inputs = [0, 1, 2].map(() => ({ d: 0, b: 0 }));
    const play = (ticks: number) => {
      for (let t = 0; t < ticks; t++) {
        inputs.forEach((inp, i) => {
          inp.d = ((host.tick >> 3) + i) % 5;
          if ((host.tick + i * 7) % 23 === 0) inp.b++;
        });
        step(host, inputs);
      }
    };
    play(COUNT_T + 120);
    host.chg = [];
    const client = newMatch(777, 3);
    const strip = (w: World) => ({ ...w, hidden: [], chg: [], bombs: w.bombs.map((b) => [b.i, b.fuse]), players: w.players.map((p) => ({ ...p, bc: 0, ko: 0, by: 0 })) });
    expect(applySnap(client, JSON.parse(JSON.stringify(encodeSnap(host, true, [], [5, 6, 7]))))).toEqual([5, 6, 7]);
    expect(strip(client)).toEqual(strip(host));

    play(100);
    const late = newMatch(777, 3);
    const partial = JSON.parse(JSON.stringify(encodeSnap(host, false, host.chg)));
    expect(applySnap(late, partial, true)).toBeNull();
    expect(applySnap(client, partial)).not.toBeNull();
    expect(strip(client)).toEqual(strip(host));
    expect(applySnap(client, { ...partial, G: 'zz' })).toBeNull();
  });
});
