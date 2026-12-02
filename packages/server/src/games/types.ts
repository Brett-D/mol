/**
 * Public (server-authoritative) games: MOL Ski Open, Bomber Royale, Bachelor Bash...
 *
 * A game is a module the server runs at a fixed tick for everyone in a lobby. Lobbies are either the
 * one public lobby per game (room = 'public'), or a private room for a match started from a chat
 * (room = the chat invite's session id). State is server-visible by design ("Public game lobby" in
 * the UI); chat-started matches of E2E-relay games (Hangman, Five Dice, ...) don't use this.
 *
 * Stable contract: see docs/games-api.md. Change it only additively.
 */
import type { PgPlayer } from '@mol/shared/protocol';

export type { PgPhase, PgPlayer } from '@mol/shared/protocol';

export interface PgRanking {
  id: string;
  /** Shown as-is in the results ("1:02.4", "12 frags", ...). */
  score: string;
  /**
   * Optional number for the day/week leaderboards: HIGHER IS BETTER (negate times). Players without one
   * (e.g. DNF) still count for rounds played and wins.
   */
  value?: number;
  /** Finishing place (1 = first). Equal places mean a tie; defaults to the position in the ranking. */
  place?: number;
}

/** What the lobby manager gives a game instance. */
export interface PgContext {
  /** Deterministic seed for this round (same for the whole round). */
  seed: number;
  mode: string;
  room: string;
  /** Sends a one-off event to everyone in the lobby (or one player): kill feed, round banner... */
  emit(event: Record<string, unknown>, toUserId?: string): void;
}

/** One round of a game, created by the lobby manager when a countdown ends. */
export interface PgInstance {
  /** A player joins (at round start, or mid-round if the module allows it). Return false to refuse. */
  join(player: PgPlayer): boolean;
  leave(userId: string): void;
  /** Latest input from a player (already JSON; validate it yourself, never trust it). */
  input(userId: string, input: unknown): void;
  /** Advance the simulation by exactly one tick (1000 / tickHz ms). */
  tick(): void;
  /**
   * State to send (called every `snapEvery` ticks). `forUserId` lets a game hide things or centre the
   * view on a player; return one shared object when that's not needed (it's then serialized once).
   */
  snapshot(forUserId: string): unknown;
  /** Non-null once the round is over. */
  results(): PgRanking[] | null;
}

export interface PgModule {
  id: string;
  /** Simulation rate (e.g. 20). */
  tickHz: number;
  /** Send a snapshot every N ticks (1 = every tick). */
  snapEvery: number;
  minPlayers: number;
  maxPlayers: number;
  /** Seconds of countdown before a round starts once enough players are waiting. */
  countdownSec: number;
  /** Can people join a round that's already running (else they wait for the next one and spectate)? */
  joinInProgress: boolean;
  /** Longest a round may run before the manager ends it (safety net), in seconds. */
  maxRoundSec: number;
  /** Mode ids; the first is the default. */
  modes: string[];
  create(ctx: PgContext, players: PgPlayer[]): PgInstance;
}
