import { useEffect, useState } from 'preact/hooks';
import { get } from '../../lib/api.ts';
import { me, userName } from '../../state/store.ts';

interface Row {
  userId: string;
  best: string | null;
  value: number | null;
  wins: number;
  rounds: number;
}

type Period = 'day' | 'week' | 'all';
const PERIODS: [Period, string][] = [
  ['day', 'Today'],
  ['week', 'This week'],
  ['all', 'All time'],
];

/** Day / week / all-time leaderboard for a public game (see docs/games-api.md). */
export function PublicLeaderboard({ game, mode, refresh = 0, limit = 10 }: { game: string; mode: string; refresh?: number; limit?: number }) {
  const [period, setPeriod] = useState<Period>('day');
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let live = true;
    get<Row[]>(`/api/games/${game}/leaderboard?mode=${encodeURIComponent(mode)}&period=${period}`).then(
      (r) => live && setRows(r),
      () => live && setRows([]),
    );
    return () => {
      live = false;
    };
  }, [game, mode, period, refresh]);
  const myId = me.value?.id;
  return (
    <div class="pg-board">
      <div class="pg-board-tabs" role="tablist">
        {PERIODS.map(([p, label]) => (
          <button key={p} role="tab" aria-selected={period === p} class={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>
            {label}
          </button>
        ))}
      </div>
      {rows === null ? (
        <div class="muted">Loading...</div>
      ) : !rows.length ? (
        <div class="muted">No rounds yet. Be the first!</div>
      ) : (
        <table class="pg-board-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>Best</th>
              <th>Wins</th>
              <th>Rounds</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((r, i) => (
              <tr key={r.userId} class={r.userId === myId ? 'me' : ''}>
                <td>{i + 1}</td>
                <td>{userName(r.userId)}</td>
                <td>{r.best ?? '—'}</td>
                <td>{r.wins}</td>
                <td>{r.rounds}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
