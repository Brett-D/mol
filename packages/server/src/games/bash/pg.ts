// TEMPORARY: a structural copy of the public-games contract (packages/server/src/games/types.ts and
// PgPlayer in @mol/shared/protocol from PR #2, see docs/games-api.md) so Bachelor Bash builds before
// that PR merges. After the rebase, index.ts imports these from '../types.ts' and this file goes away.
export interface PgPlayer {
  id: string;
  name: string;
  team?: number;
}

export interface PgContext {
  seed: number;
  mode: string;
  room: string;
  emit(event: Record<string, unknown>, toUserId?: string): void;
}

export interface PgInstance {
  join(player: PgPlayer): boolean;
  leave(userId: string): void;
  input(userId: string, input: unknown): void;
  tick(): void;
  snapshot(forUserId: string): unknown;
  results(): { id: string; score: string }[] | null;
}

export interface PgModule {
  id: string;
  tickHz: number;
  snapEvery: number;
  minPlayers: number;
  maxPlayers: number;
  countdownSec: number;
  joinInProgress: boolean;
  maxRoundSec: number;
  modes: string[];
  create(ctx: PgContext, players: PgPlayer[]): PgInstance;
}
