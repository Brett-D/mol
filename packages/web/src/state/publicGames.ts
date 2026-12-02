import { signal } from '@preact/signals';
import type { PgLobbyState, PgSummary } from '@mol/shared/protocol';
import { useEffect, useRef, useState } from 'preact/hooks';
import { sendWs } from './chat.ts';

/**
 * Client side of public (server-run) games. See docs/games-api.md.
 * Lobby state and snapshots arrive over the WebSocket; inputs go back the same way.
 */
export const pgSummary = signal<PgSummary[]>([]);
const lobbies = signal<Map<string, PgLobbyState>>(new Map());
type SnapListener = (tick: number, snap: unknown) => void;
type EventListener = (event: Record<string, unknown>) => void;
const snapListeners = new Map<string, Set<SnapListener>>();
const eventListeners = new Map<string, Set<EventListener>>();
const key = (game: string, room: string) => `${game}\u0000${room}`;

export function handlePgMessage(msg: { t: string; [k: string]: any }): void {
  if (msg.t === 'pg-summary') pgSummary.value = msg.games;
  else if (msg.t === 'pg-lobby') {
    const next = new Map(lobbies.value);
    next.set(key(msg.lobby.game, msg.lobby.room), msg.lobby);
    lobbies.value = next;
  } else if (msg.t === 'pg-snap') for (const cb of snapListeners.get(key(msg.game, msg.room)) ?? []) cb(msg.tick, msg.snap);
  else if (msg.t === 'pg-event') for (const cb of eventListeners.get(key(msg.game, msg.room)) ?? []) cb(msg.event);
}

function listen<T>(map: Map<string, Set<T>>, k: string, cb: T): () => void {
  let set = map.get(k);
  if (!set) map.set(k, (set = new Set()));
  set.add(cb);
  return () => set!.delete(cb);
}

export interface PublicGame {
  lobby: PgLobbyState | null;
  /** Sends this player's input (the game decides the shape; keep it small, ≤ 60 per second). */
  input: (input: unknown) => void;
  leave: () => void;
}

/**
 * Joins a public lobby (room 'public') or a chat match's room (room = invite session id) while the
 * component is mounted. `onSnap` gets every snapshot, `onEvent` every one-off event.
 */
export function usePublicGame(
  game: string,
  room = 'public',
  handlers: { onSnap?: SnapListener; onEvent?: EventListener; mode?: string } = {},
): PublicGame {
  const h = useRef(handlers);
  h.current = handlers;
  const [, rerender] = useState(0);
  useEffect(() => {
    const k = key(game, room);
    const offSnap = listen<SnapListener>(snapListeners, k, (t, s) => h.current.onSnap?.(t, s));
    const offEvent = listen<EventListener>(eventListeners, k, (e) => h.current.onEvent?.(e));
    const join = () => sendWs({ t: 'pg-join', game, room, mode: h.current.mode });
    join();
    // Rejoin after a reconnect (the server drops players whose connection closed).
    window.addEventListener('mol:reconnected', join);
    rerender((n) => n + 1);
    return () => {
      offSnap();
      offEvent();
      window.removeEventListener('mol:reconnected', join);
      sendWs({ t: 'pg-leave', game, room });
    };
  }, [game, room]);
  return {
    lobby: lobbies.value.get(key(game, room)) ?? null,
    input: (input) => sendWs({ t: 'pg-in', game, room, input }),
    leave: () => sendWs({ t: 'pg-leave', game, room }),
  };
}
