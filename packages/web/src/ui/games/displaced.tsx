import type { PublicGame } from '../../state/publicGames.ts';

/** Shown in a public game window whose lobby another window took over (one lobby at a time). */
export function Displaced({ pg, name }: { pg: PublicGame; name: string }) {
  if (pg.error) {
    return (
      <div class="pad game-lobby pg-displaced">
        <b>{pg.error === 'full' ? `${name} is full right now.` : `${name} isn't available right now.`}</b>
        <button class="btn" onClick={pg.rejoin}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <div class="pad game-lobby pg-displaced">
      <b>You're playing another public game in a different window.</b>
      <div class="muted">You can only be in one public lobby at a time.</div>
      <button class="btn" onClick={pg.rejoin}>
        Play {name} here instead
      </button>
    </div>
  );
}
