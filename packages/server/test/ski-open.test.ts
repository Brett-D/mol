import { describe, expect, it } from 'vitest';
import { fmtRaceTime, type Racer, rankSki, skiOpen } from '../src/games/ski/open.ts';

const r = (m: number, done: number | null, doneAt = 0): Racer => ({ wire: null, m, done, doneAt });

describe('MOL Ski Open', () => {
  it('ranks finishers by time (or distance in Long Run), then DNFs by distance', () => {
    const racers = new Map([
      ['slow', r(1500, 95_000)],
      ['dnf-far', r(1200, null)],
      ['fast', r(1500, 62_400)],
      ['dnf-near', r(300, null)],
    ]);
    expect(rankSki('race', racers)).toEqual([
      { id: 'fast', score: '1:02.4', value: -62_400 },
      { id: 'slow', score: '1:35.0', value: -95_000 },
      { id: 'dnf-far', score: 'DNF · 1200 m' },
      { id: 'dnf-near', score: 'DNF · 300 m' },
    ]);
    const long = new Map([
      ['a', r(800, 800)],
      ['b', r(2400, 2400)],
    ]);
    expect(rankSki('long', long).map((x) => x.id)).toEqual(['b', 'a']);
    expect(fmtRaceTime(5_000)).toBe('0:05.0');
    expect(fmtRaceTime(59_999)).toBe('1:00.0');
    expect(fmtRaceTime(61_950)).toBe('1:02.0');
  });

  it('takes sane reports only and ends when everyone is done or time runs out', () => {
    const emitted: unknown[] = [];
    const inst = skiOpen.create({ seed: 1, mode: 'race', room: 'public', emit: (e) => emitted.push(e) }, [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ]);
    inst.input('a', { s: [1, 2, true, 'ok', null], m: 50 });
    inst.input('b', { s: [{ nested: 1 }], m: -5 });
    inst.input('mallory', { s: [1], m: 9 });
    inst.tick();
    const snap = inst.snapshot('a') as { seed: number; mode: string; p: Record<string, unknown[]> };
    expect([snap.seed, snap.mode]).toEqual([1, 'race']);
    expect(snap.p.a).toEqual([[1, 2, true, 'ok', null], 50, null]);
    expect(snap.p.b).toEqual([null, 0, null]);
    expect(snap.p.mallory).toBeUndefined();
    expect(inst.snapshot('b')).toBe(snap);
    expect(inst.results()).toBeNull();
    inst.input('a', { m: 1500, done: { ms: 70_000 } });
    expect(inst.results()).toBeNull();
    // A finisher who closes the window keeps their result; an unfinished racer who leaves drops out.
    inst.leave('a');
    expect((inst.snapshot('b') as { p: Record<string, unknown> }).p.a).toBeDefined();
    for (let i = 0; i < 300 * skiOpen.tickHz; i++) inst.tick();
    expect(inst.results()).toEqual([
      { id: 'a', score: '1:10.0', value: -70_000 },
      { id: 'b', score: 'DNF · 0 m' },
    ]);
  });
});
