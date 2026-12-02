import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useWin } from '../components/common.tsx';
import { gameById, openGame, SOLO_GAMES } from './catalog.ts';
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
  return (
    <div class="games-folder">
      <div class="muted games-hint">To play with friends, open an IM or chat room and press Games.</div>
      {SOLO_GAMES.map((g) => (
        <button key={g.id} class="game-tile" data-open-game={g.id} onClick={() => openGame(g.id)} onDblClick={() => openGame(g.id)}>
          <img src={g.icon} alt="" draggable={false} />
          <span>
            <b>{g.name}</b>
            <small>{g.blurb}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
