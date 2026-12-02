import { describe, expect, it } from 'vitest';
import {
  BEAST_AT_M,
  CRASH_MS,
  PX_PER_M,
  SLALOM_PENALTY_MS,
  STEP_MS,
  createCourse,
  createGame,
  decodeSkier,
  encodeSkier,
  getChunk,
  interpolate,
  placeObstacle,
  step,
  type Fx,
  type GameState,
  type SkiInput,
} from '../src/ui/games/ski/engine.ts';

const run = (s: GameState, frames: number, input: SkiInput | ((s: GameState, i: number) => SkiInput) = {}) => {
  const fx: Fx[] = [];
  for (let i = 0; i < frames; i++) {
    s = step(s, typeof input === 'function' ? input(s, i) : input, STEP_MS);
    fx.push(...s.fx);
  }
  return { s, fx };
};

const chunksJson = (seed: number, order: [number, number][]) => {
  const c = createCourse(seed, 'freestyle');
  for (const [cx, cy] of order) getChunk(c, cx, cy);
  return JSON.stringify([-1, 0, 1].flatMap((cx) => [0, 1, 5, 12].map((cy) => getChunk(c, cx, cy))));
};

describe('MOL Ski course', () => {
  it('generates the same chunks for the same seed, in any order', () => {
    const a = chunksJson(42, []);
    const b = chunksJson(42, [
      [1, 12],
      [0, 5],
      [-1, 1],
    ]);
    expect(a).toBe(b);
    expect(getChunk(createCourse(42, 'freestyle'), 0, 5).obstacles.length).toBeGreaterThan(0);
  });

  it('generates different courses for different seeds', () => {
    expect(chunksJson(1, [])).not.toBe(chunksJson(2, []));
  });

  it('replays identically for the same seed and inputs', () => {
    const inputs = (_: GameState, i: number): SkiInput => ({ turn: i % 90 === 0 ? (i % 180 === 0 ? 1 : -1) : 0, jump: i % 150 === 75 });
    const a = run(createGame(7, 'freestyle'), 1200, inputs).s;
    const b = run(createGame(7, 'freestyle'), 1200, inputs).s;
    expect(encodeSkier(a.player)).toEqual(encodeSkier(b.player));
    expect(a.npcs).toEqual(b.npcs);
  });
});

describe('MOL Ski skier', () => {
  it('steers through the headings and changes speed', () => {
    let { s } = run(createGame(1, 'freestyle', { empty: true }), 120);
    expect(s.player.heading).toBe(0);
    expect(s.player.speed).toBeGreaterThan(250);
    expect(s.player.x).toBe(0);
    const straight = s.player.speed;

    s = run(s, 3, { turn: 1 }).s;
    expect(s.player.heading).toBe(3);
    const x0 = s.player.x;
    s = run(s, 60).s;
    expect(s.player.x).toBeGreaterThan(x0 + 50);
    expect(s.player.speed).toBeLessThan(straight);

    s = run(s, 1, { slow: true }).s;
    expect(s.player.heading).toBe(4);
    s = run(s, 60).s;
    expect(s.player.speed).toBe(0);

    s = run(s, 1, { downhill: true }).s;
    expect(s.player.heading).toBe(0);
    const plain = run(s, 300).s.player.speed;
    const tucked = run(s, 300, { tuck: true }).s.player.speed;
    expect(tucked).toBeGreaterThan(plain + 50);

    s = run(s, 1, { aim: -2 }).s;
    expect(s.player.heading).toBe(-2);
  });

  it('crashes into a tree, gets up after the fall and skis on', () => {
    const g = createGame(1, 'freestyle', { empty: true });
    placeObstacle(g.course, 'tree-m', 0, 100);
    const a = run(g, 120);
    expect(a.fx).toContain('crash');
    expect(a.s.player.speed).toBe(0);
    expect(a.s.player.y).toBeLessThan(100);
    expect(a.s.player.crashedUntil).toBeGreaterThan(a.s.t);

    const b = run(a.s, Math.ceil(CRASH_MS / STEP_MS) + 120);
    expect(b.fx).not.toContain('crash');
    expect(b.s.player.y).toBeGreaterThan(150);
  });

  it('jumps off a ramp and clears the obstacles behind it', () => {
    const control = createGame(1, 'freestyle', { empty: true });
    placeObstacle(control.course, 'rock', 0, 160);
    expect(run(control, 120).fx).toContain('crash');

    const g = createGame(1, 'freestyle', { empty: true });
    placeObstacle(g.course, 'ramp', 0, 80);
    placeObstacle(g.course, 'rock', 0, 160);
    const { s, fx } = run(g, 120, (st) => ({ turn: st.player.air > 0 && st.player.trick === 0 && st.player.tricks === 0 ? 1 : 0 }));
    expect(fx).toContain('jump');
    expect(fx).toContain('trick');
    expect(fx).toContain('land');
    expect(fx).not.toContain('crash');
    expect(s.player.y).toBeGreaterThan(200);
    expect(s.player.style).toBeGreaterThan(10);
  });

  it('hops over a stump with the jump button', () => {
    const g = createGame(1, 'freestyle', { empty: true });
    placeObstacle(g.course, 'stump', 0, 200);
    const { fx } = run(g, 150, (st) => ({ jump: st.player.y > 170 && st.player.y < 185 && st.player.air === 0 }));
    expect(fx).toContain('hop');
    expect(fx).not.toContain('crash');
  });

  it('crashes when landing in the middle of a trick', () => {
    const g = createGame(1, 'freestyle', { empty: true });
    const { fx } = run(g, 60, (st, i) => (i === 30 ? { jump: true } : st.player.air > 0 && st.player.air < 200 ? { turn: -1 } : {}));
    expect(fx).toContain('crash');
  });

  it('round-trips the skier state for ghosts', () => {
    const { s } = run(createGame(5, 'freestyle'), 200, { turn: 1 });
    const wire = JSON.parse(JSON.stringify(encodeSkier(s.player)));
    expect(decodeSkier(wire)).toEqual(s.player);
    const a = { ...s.player, x: 0, y: 0 };
    const b = { ...s.player, x: 10, y: 20 };
    expect(interpolate(a, b, 0.5)).toMatchObject({ x: 5, y: 10 });
  });
});

describe('MOL Ski slalom', () => {
  it('counts passed gates and adds a penalty for missed ones', () => {
    let s = createGame(3, 'slalom', { empty: true });
    const [g0, g1] = s.course.gates;
    expect(g0.color).toBe('blue');
    expect(g1.color).toBe('red');
    s = { ...s, player: { ...s.player, x: g0.x - 20, y: g0.y - 20, speed: 300 } };
    s = run(s, 10).s;
    expect(s.gate).toBe(1);
    expect(s.gatesPassed).toBe(1);
    expect(s.penalty).toBe(0);

    s = { ...s, player: { ...s.player, x: g1.x - 20, y: g1.y - 20 } };
    const r = run(s, 10);
    expect(r.fx).toContain('miss');
    expect(r.s.gatesMissed).toBe(1);
    expect(r.s.penalty).toBe(SLALOM_PENALTY_MS);
  });

  it('finishes at the end of the course (skiing straight down misses every gate)', () => {
    let s = createGame(3, 'slalom', { empty: true });
    s = { ...s, player: { ...s.player, y: s.course.finishY! - 5, speed: 300 } };
    const r = run(s, 5);
    expect(r.s.status).toBe('finished');
    expect(r.s.gatesMissed).toBe(s.course.gates.length);
  });
});

describe('MOL Ski snow beast', () => {
  const at = (y: number, extra: Partial<GameState['player']> = {}) => {
    const s = createGame(9, 'freestyle', { empty: true });
    return { ...s, player: { ...s.player, y, ...extra } };
  };

  it('stays away before the threshold', () => {
    expect(run(at(BEAST_AT_M * PX_PER_M - 400), 30).s.beast).toBeNull();
  });

  it('appears after the threshold and catches a stopped skier', () => {
    const s = run(at(BEAST_AT_M * PX_PER_M + 1, { heading: 4 }), 1);
    expect(s.fx).toContain('beast');
    expect(s.s.beast).not.toBeNull();
    const r = run(s.s, 60 * 5);
    expect(r.fx).toContain('caught');
    expect(r.s.status).toBe('caught');
    const after = run(r.s, 30, { turn: -1 }).s;
    expect(after.player.y).toBe(r.s.player.y);
  });

  it('can be outrun in a tuck', () => {
    const s = at(BEAST_AT_M * PX_PER_M + 1, { speed: 420 });
    const r = run(s, 60 * 20, { tuck: true });
    expect(r.s.status).toBe('play');
  });

  it('never shows up in slalom', () => {
    let s = createGame(9, 'slalom', { empty: true });
    s = { ...s, player: { ...s.player, x: 400, y: BEAST_AT_M * PX_PER_M + 1 } };
    expect(run(s, 10).s.beast).toBeNull();
  });
});
