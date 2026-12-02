import { useEffect, useRef, useState } from 'preact/hooks';
import { sendRelay } from '../../state/chat.ts';
import { onRelay, type RelayPayload } from '../../state/relay.ts';
import { me, userName, users } from '../../state/store.ts';
import { closeWin } from '../../state/windows.ts';
import { BuddyIcon, useWin } from '../components/common.tsx';
import { gameById } from './catalog.ts';
import { maxPlayersFor } from './match.ts';
import { type Match, sendGameMsg, useMatch } from './multi.tsx';

/** A player we haven't heard from for this long counts as disconnected. */
export const GONE_MS = 15_000;
const HELLO_EVERY_MS = 3_000;

export interface MatchRoom {
  match: Match | null;
  convId: string;
  session: string;
  myId: string;
  isHost: boolean;
  /** Players currently connected to this match (heard from recently), always including me. */
  here: Set<string>;
  /** Sends live game traffic to the other players (encrypted; never stored). */
  send: (k: string, data?: Record<string, unknown>) => void;
  /** Host only: start the match (posted to the chat so late openers see it). */
  start: () => Promise<void>;
  /** Host only: post the final ranking to the chat. */
  finish: (ranking: { id: string; score: string }[], extra?: Record<string, unknown>) => Promise<void>;
  cancel: () => Promise<void>;
}

/**
 * Everything a multiplayer game window needs: the match (from the chat), the encrypted relay, and
 * who's connected. `handler` gets every relay message for this match except the built-in 'hello'.
 */
export function useMatchRoom(handler: (from: string, p: RelayPayload) => void): MatchRoom {
  const win = useWin();
  const convId: string = win.props.convId;
  const session: string = win.props.session;
  const match = useMatch(convId, session);
  const myId = me.value?.id ?? '';
  const lastSeen = useRef(new Map<string, number>());
  const [, tick] = useState(0);
  const h = useRef(handler);
  h.current = handler;
  const roster = useRef<string[] | null>(null);
  roster.current = match?.players ?? null;

  useEffect(() => {
    const off = onRelay(convId, session, (from, p) => {
      // Only players in this match take part (others in the chat may still see the invite).
      if (!roster.current?.includes(from)) return;
      lastSeen.current.set(from, Date.now());
      if (p.k === 'hello') {
        if (p.reply) void sendRelay(convId, { session, k: 'hello' }).catch(() => undefined);
        tick((n) => n + 1);
        return;
      }
      h.current(from, p);
    });
    // Say hello now (asking others to answer) and every few seconds, so everyone knows who's here.
    void sendRelay(convId, { session, k: 'hello', reply: true }).catch(() => undefined);
    const t = setInterval(() => {
      void sendRelay(convId, { session, k: 'hello' }).catch(() => undefined);
      tick((n) => n + 1);
    }, HELLO_EVERY_MS);
    return () => {
      off();
      clearInterval(t);
    };
  }, [convId, session]);

  const now = Date.now();
  const here = new Set([myId, ...[...lastSeen.current].filter(([, at]) => now - at < GONE_MS).map(([id]) => id)]);
  const isHost = !!match && match.host === myId;
  return {
    match,
    convId,
    session,
    myId,
    isHost,
    here,
    send: (k, data = {}) => void sendRelay(convId, { ...data, session, k }).catch(() => undefined),
    start: () => sendGameMsg(convId, { kind: 'start', game: match!.game, session }),
    finish: (ranking, extra = {}) => sendGameMsg(convId, { kind: 'result', game: match!.game, session, data: { ranking, ...extra } }),
    cancel: () => sendGameMsg(convId, { kind: 'cancel', game: match!.game, session }),
  };
}

/** The waiting room before a match starts. */
export function Lobby({ room, children }: { room: MatchRoom; children?: preact.ComponentChildren }) {
  const win = useWin();
  const { match, isHost, here } = room;
  if (!match) return <div class="pad">Loading the game invite...</div>;
  const def = gameById(match.game);
  const min = def?.multi?.min ?? 2;
  const ready = match.players.filter((id) => here.has(id));
  const mode = def?.multi?.modes?.find((m) => m.id === match.mode)?.name;
  if (!match.players.includes(room.myId)) {
    // Our join may still be on its way; it's only "full" once every place is taken.
    if (match.players.length < maxPlayersFor(match.game)) return <div class="pad">Joining the game...</div>;
    return (
      <div class="pad game-lobby">
        <b>This game filled up before you got in.</b>
        <button class="btn" onClick={() => closeWin(win.id)}>
          Close
        </button>
      </div>
    );
  }
  if (match.cancelled) {
    return (
      <div class="pad game-lobby">
        <b>{userName(match.host)} called off this game.</b>
        <button class="btn" onClick={() => closeWin(win.id)}>
          Close
        </button>
      </div>
    );
  }
  return (
    <div class="pad game-lobby">
      <div class="lobby-head">
        <img src={def?.icon} alt="" />
        <div>
          <b>{def?.name}</b>
          {mode && <div class="muted">{mode}</div>}
        </div>
      </div>
      <div class="lobby-players">
        {match.players.map((id) => (
          <div key={id} class={`lobby-player ${here.has(id) ? 'here' : 'away'}`}>
            <BuddyIcon user={users.value.get(id)} class="pixel" />
            <span>{id === room.myId ? 'You' : userName(id)}</span>
            <small>{id === match.host ? 'host' : here.has(id) ? 'ready' : 'not here yet'}</small>
          </div>
        ))}
      </div>
      {children}
      {isHost ? (
        <div class="row" style={{ gap: '6px' }}>
          <button class="btn" disabled={ready.length < min} onClick={() => void room.start()}>
            Start ({ready.length} ready)
          </button>
          <button class="btn" onClick={() => void room.cancel().then(() => closeWin(win.id))}>
            Call it off
          </button>
          {ready.length < min && <span class="muted">Waiting for at least {min} players to open the game.</span>}
        </div>
      ) : (
        <div class="muted">Waiting for {userName(match.host)} to start...</div>
      )}
    </div>
  );
}
