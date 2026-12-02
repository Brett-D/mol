import { signal } from '@preact/signals';
import type { PgLobbyState, PgSummary } from '@mol/shared/protocol';
import { useEffect, useRef, useState } from 'preact/hooks';
import { gameById, openGame } from '../ui/games/catalog.ts';
import { sendWs } from './chat.ts';
import { showBalloon } from './store.ts';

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

/**
 * The server keeps a player in one lobby at a time, so this device has one active lobby (and other devices are told when it moves): opening
 * another game's lobby displaces the older window (which then offers to rejoin) instead of the two
 * taking turns on every reconnect.
 */
const activePg = signal<string | null>(null);
/** Lobbies this device couldn't join ('full', ...), until it tries again. */
const joinErrors = signal<Map<string, string>>(new Map());
const clearError = (k: string) => {
  if (!joinErrors.value.has(k)) return;
  const next = new Map(joinErrors.value);
  next.delete(k);
  joinErrors.value = next;
};

/** Lobbies this window is in (no "join us" toasts for those). */
const joined = new Set<string>();
const lastToast = new Map<string, number>();
const TOAST_QUIET_MS = 10 * 60 * 1000;
const TOAST_AT = [1, 2, 4, 8, 12, 16, 20];
const NOTIFY_KEY = 'mol.games.notify';

/** "4 people are playing MOL Ski Open — join them!" toasts (per device; on by default). */
export const gameToasts = signal(readNotify());
function readNotify(): boolean {
  try {
    return localStorage.getItem(NOTIFY_KEY) !== '0';
  } catch {
    return true;
  }
}
export function setGameToasts(on: boolean): void {
  gameToasts.value = on;
  try {
    localStorage.setItem(NOTIFY_KEY, on ? '1' : '0');
  } catch {
    /* storage blocked */
  }
}

/** Whether a head-count change is worth a toast: it crossed 1, 2, 4, 8... upwards. */
export function crossedUp(before: number, after: number): number | null {
  const hit = TOAST_AT.filter((n) => before < n && after >= n);
  return hit.length ? hit[hit.length - 1] : null;
}

function maybeToast(prev: PgSummary[], next: PgSummary[]) {
  if (!gameToasts.value) return;
  for (const s of next) {
    const before = prev.find((p) => p.game === s.game)?.members ?? 0;
    if (!crossedUp(before, s.members) || joined.has(key(s.game, 'public'))) continue;
    if (Date.now() - (lastToast.get(s.game) ?? 0) < TOAST_QUIET_MS) continue;
    const def = gameById(s.game);
    if (!def) continue;
    lastToast.set(s.game, Date.now());
    const who = s.members === 1 ? 'Someone is' : `${s.members} people are`;
    showBalloon(def.name, `${who} playing ${def.name}. Click to join them!`, () => openGame(s.game));
  }
}

export function handlePgMessage(msg: { t: string; [k: string]: any }): void {
  // Another tab or device moved this account to a different lobby: this window is displaced.
  if (msg.t === 'pg-left' && activePg.value === key(msg.game, msg.room)) activePg.value = null;
  if (msg.t === 'pg-error') {
    const next = new Map(joinErrors.value);
    next.set(key(msg.game, msg.room), msg.code);
    joinErrors.value = next;
  }
  if (msg.t === 'pg-summary') {
    maybeToast(pgSummary.value, msg.games);
    pgSummary.value = msg.games;
  }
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
  /** Another window took over this player's lobby; `rejoin` takes it back. */
  displaced: boolean;
  /** Why joining failed ('full', 'no_such_game'); `rejoin` tries again. */
  error: string | null;
  rejoin: () => void;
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
    joined.add(k);
    activePg.value = k;
    clearError(k);
    sendWs({ t: 'pg-join', game, room, mode: h.current.mode });
    // Rejoin after a reconnect (the server drops players whose connection closed), unless displaced.
    const rejoin = () => activePg.value === k && sendWs({ t: 'pg-join', game, room, mode: h.current.mode });
    window.addEventListener('mol:reconnected', rejoin);
    rerender((n) => n + 1);
    return () => {
      offSnap();
      offEvent();
      window.removeEventListener('mol:reconnected', rejoin);
      joined.delete(k);
      if (activePg.value === k) {
        activePg.value = null;
        sendWs({ t: 'pg-leave', game, room });
      }
    };
  }, [game, room]);
  const k = key(game, room);
  const displaced = activePg.value !== k;
  return {
    lobby: displaced ? null : (lobbies.value.get(k) ?? null),
    displaced,
    error: joinErrors.value.get(k) ?? null,
    rejoin: () => {
      activePg.value = k;
      clearError(k);
      sendWs({ t: 'pg-join', game, room, mode: h.current.mode });
    },
    // A displaced window must not steer the player in the window that took over.
    input: (input) => void (activePg.value === k && sendWs({ t: 'pg-in', game, room, input })),
    leave: () => sendWs({ t: 'pg-leave', game, room }),
  };
}
