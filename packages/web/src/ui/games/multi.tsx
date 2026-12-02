import type { GameMsg } from '@mol/shared/content';
import type { Match } from './match.ts';
export type { Match };
import { randomId } from '@mol/shared/crypto';
import { useState } from 'preact/hooks';
import { sendContent } from '../../state/chat.ts';
import { type ChatMsg, convMessages, me, userName } from '../../state/store.ts';
import { openWin } from '../../state/windows.ts';
import { ActionMenu, type MenuItem } from '../components/common.tsx';
import { gameById, MULTI_GAMES } from './catalog.ts';
import { gameMsg, matchFrom, maxPlayersFor, rankingOf } from './match.ts';

/**
 * Multiplayer games started from a chat. The invite, joins and results are ordinary end-to-end
 * encrypted messages in the conversation; live play goes over the encrypted relay (state/relay.ts).
 */

export function useMatch(convId: string, session: string): Match | null {
  return matchFrom(convMessages(convId).value, session);
}

export function sendGameMsg(convId: string, game: GameMsg): Promise<void> {
  return sendContent(convId, { v: 1, type: 'game', game });
}

export function openMatch(convId: string, session: string, game: string): void {
  const def = gameById(game);
  // Keyed by conversation too: the same session id in another chat is a different match.
  openWin('game', { game, convId, session }, { key: `match:${convId}:${session}`, size: def?.size });
}

/** Seeds are 31-bit so they're the same everywhere (and in JSON). */
export const newSeed = () => Math.floor(Math.random() * 0x7fffffff) + 1;

export async function inviteToGame(convId: string, game: string, mode?: string): Promise<void> {
  const session = randomId();
  await sendGameMsg(convId, { kind: 'invite', game, session, seed: newSeed(), mode });
  openMatch(convId, session, game);
}

/** "Games" button / menu item: pick a game (and mode) to invite the chat to. */
export function gameMenuItems(convId: string): MenuItem[] {
  return MULTI_GAMES.flatMap((g): MenuItem[] =>
    g.multi?.modes?.length
      ? [{ label: g.name, items: g.multi.modes.map((md) => ({ label: md.name, onClick: () => void inviteToGame(convId, g.id, md.id) })) }]
      : [{ label: g.name, onClick: () => void inviteToGame(convId, g.id) }],
  );
}

export function GamesButton({ convId }: { convId: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button class="tool-btn" title="Play a game with this chat" onClick={(e) => setAt({ x: e.clientX, y: e.clientY - 120 })}>
        <img src={MULTI_GAMES[0]?.icon} alt="" />
        <span>
          <u>G</u>ames
        </span>
      </button>
      {at && <ActionMenu at={at} title="Play a game" items={gameMenuItems(convId)} onClose={() => setAt(null)} />}
    </>
  );
}

/** How a game message looks in the chat. */
export function GameLine({ m }: { m: ChatMsg }) {
  const g = gameMsg(m)!;
  const all = convMessages(m.convId).value;
  const match = matchFrom(all, g.session);
  const def = gameById(g.game);
  const who = m.senderId === me.value?.id ? 'You' : userName(m.senderId);
  const myId = me.value?.id ?? '';
  if (g.kind !== 'invite' && g.kind !== 'result') {
    const what = { join: 'joined', decline: "can't play right now", start: 'started the game', cancel: 'called off the game' }[g.kind];
    return (
      <div class="line sys">
        {who} {what} ({def?.name ?? 'game'}).
      </div>
    );
  }
  if (g.kind === 'result') {
    // Only the host decides the outcome. Without the invite (not loaded) say who posted it.
    if (match && m.senderId !== match.host) return null;
    const ranking = rankingOf(g.data?.ranking);
    if (!ranking.length) return <div class="line sys">{who} posted results ({def?.name ?? 'game'}).</div>;
    return (
      <div class="line game-card result" data-game-session={g.session}>
        <img src={def?.icon} alt="" />
        <div>
          <b>🏁 {def?.name ?? 'Game'} results</b>
          {!match && <div class="muted">Posted by {who}</div>}
          <ol>
            {ranking.map((r) => (
              <li key={r.id}>
                {r.id === myId ? 'You' : userName(r.id)} <span class="muted">{r.score}</span>
              </li>
            ))}
          </ol>
          {match && (
            <button class="btn" onClick={() => void inviteToGame(m.convId, match.game, match.mode)}>
              Rematch
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!match || !def) return <div class="line sys">{who} sent a game invite.</div>;
  const joined = match.players.includes(myId);
  const declined = match.declined.includes(myId);
  const mode = def.multi?.modes?.find((md) => md.id === match.mode)?.name;
  const over = match.cancelled || !!match.results;
  const full = match.players.length >= maxPlayersFor(match.game);
  return (
    <div class="line game-card" data-game-session={g.session}>
      <img src={def.icon} alt="" />
      <div>
        <b>
          {who === 'You' ? 'You want' : `${who} wants`} to play {def.name}
        </b>
        {mode && <div class="muted">{mode}</div>}
        <div class="muted">
          Players: {match.players.map((id) => (id === myId ? 'You' : userName(id))).join(', ')}
          {match.cancelled ? ' · called off' : match.results ? ' · finished' : match.started ? ' · playing' : ''}
        </div>
        <div class="row" style={{ gap: '4px', marginTop: '4px' }}>
          {!over && !joined && full && <span class="muted">This game is full.</span>}
          {!over && !joined && !declined && !match.started && !full && (
            <>
              <button
                class="btn"
                onClick={() => void sendGameMsg(m.convId, { kind: 'join', game: g.game, session: g.session }).then(() => openMatch(m.convId, g.session, g.game))}
              >
                Join
              </button>
              <button class="btn" onClick={() => void sendGameMsg(m.convId, { kind: 'decline', game: g.game, session: g.session })}>
                Decline
              </button>
            </>
          )}
          {!over && joined && (
            <button class="btn" onClick={() => openMatch(m.convId, g.session, g.game)}>
              {match.started ? 'Back to the game' : 'Open lobby'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
