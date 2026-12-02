import { describe, expect, it } from 'vitest';
import type { ChatMsg } from '../src/state/store.ts';
import { matchFrom, rankingOf } from '../src/ui/games/match.ts';

let seq = 0;
const msg = (senderId: string, game: Record<string, unknown>): ChatMsg => ({
  id: `m${++seq}`,
  seq,
  convId: 'c1',
  senderId,
  createdAt: seq,
  content: { v: 1, type: 'game', game: { game: 'ski-race', session: 'sess-0001', ...game } as never },
});

describe('game matches from chat messages', () => {
  it('tracks the host, joins, declines and who can start or finish it', () => {
    const msgs = [
      msg('max', { kind: 'invite', seed: 42, mode: 'race' }),
      msg('bob', { kind: 'join' }),
      msg('bob', { kind: 'join' }),
      msg('eve', { kind: 'decline' }),
      msg('bob', { kind: 'start' }),
      msg('eve', { kind: 'join' }),
    ];
    const m = matchFrom(msgs, 'sess-0001')!;
    expect(m).toMatchObject({ host: 'max', seed: 42, mode: 'race', players: ['max', 'bob', 'eve'], declined: [], started: false });
    msgs.push(msg('max', { kind: 'start' }), msg('bob', { kind: 'result', data: { ranking: [] } }));
    expect(matchFrom(msgs, 'sess-0001')!.started).toBe(true);
    expect(matchFrom(msgs, 'sess-0001')!.results).toBeUndefined();
    msgs.push(msg('max', { kind: 'result', data: { ranking: [{ id: 'bob', score: '1:02' }] } }));
    expect(matchFrom(msgs, 'sess-0001')!.results).toEqual({ ranking: [{ id: 'bob', score: '1:02' }] });
    expect(matchFrom(msgs, 'other-session')).toBeNull();
  });

  it('fixes the roster when the host starts', () => {
    const msgs = [msg('max', { kind: 'invite', seed: 1 }), msg('bob', { kind: 'join' }), msg('max', { kind: 'start' }), msg('eve', { kind: 'join' })];
    expect(matchFrom(msgs, 'sess-0001')!.players).toEqual(['max', 'bob']);
  });

  it('keeps only well-formed ranking entries from a results message', () => {
    expect(rankingOf({})).toEqual([]);
    expect(rankingOf(undefined)).toEqual([]);
    expect(rankingOf([null, 3, { id: 'bob' }, { id: 'max', score: '1:02' }])).toEqual([{ id: 'max', score: '1:02' }]);
  });
});
