import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useWin } from '../components/common.tsx';
import { api } from '../../lib/api.ts';
import { gameToasts, pgSummary, setGameToasts } from '../../state/publicGames.ts';
import { type GameDef, gameById, openGame, PUBLIC_GAMES, SOLO_GAMES } from './catalog.ts';
import './games.css';

/** Window that loads and runs one game. */
export function GameHost() {
  const win = useWin();
  const def = gameById(win.props.game);
  const [C, setC] = useState<ComponentType | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    def
      ?.load()
      .then((m) => live && setC(() => m.default))
      .catch(() => live && setError('This game could not be loaded. Check your connection and try again.'));
    return () => {
      live = false;
    };
  }, [def?.id]);
  if (!def) return <div class="pad">Unknown game.</div>;
  if (error) return <div class="pad">{error}</div>;
  if (!C) return <div class="pad game-loading">Loading {def.name}...</div>;
  return (
    <div class="game-host" data-game={def.id}>
      <C />
    </div>
  );
}

/** The Games folder (Start → Games, the desktop, and Me → Games on phones). */
export function GamesFolder() {
  useEffect(() => {
    if (PUBLIC_GAMES.length) api<typeof pgSummary.value>('GET', '/api/games/public').then((s) => (pgSummary.value = s), () => {});
  }, []);
  const tile = (g: GameDef, extra?: string) => (
    <button key={g.id} class="game-tile" data-open-game={g.id} onClick={() => openGame(g.id)} onDblClick={() => openGame(g.id)}>
      <img src={g.icon} alt="" draggable={false} />
      <span>
        <b>{g.name}</b>
        <small>{g.blurb}</small>
        {extra && <small class="game-public">{extra}</small>}
      </span>
    </button>
  );
  return (
    <div class="games-folder">
      <div class="muted games-hint">To play with friends, open an IM or chat room and press Games.</div>
      {PUBLIC_GAMES.map((g) => {
        const n = pgSummary.value.find((s) => s.game === g.id)?.members ?? 0;
        return tile(g, `Public game lobby · ${n ? `${n} playing` : 'nobody yet'}`);
      })}
      {SOLO_GAMES.map((g) => tile(g))}
      {PUBLIC_GAMES.length > 0 && (
        <label class="check games-notify">
          <input type="checkbox" checked={gameToasts.value} onChange={(e) => setGameToasts((e.target as HTMLInputElement).checked)} />
          Tell me when people start playing public games
        </label>
      )}
    </div>
  );
}
