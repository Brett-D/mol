import { bashModule } from './bash/index.ts';
import { bomberRoyale } from './bomber/royale.ts';
import type { LobbyManager } from './lobbies.ts';
import { skiOpen } from './ski/open.ts';
import type { PgModule } from './types.ts';

/**
 * Every server-run game. A new game adds its module here (one import + one entry), and its web side
 * adds one entry to packages/web/src/ui/games/catalog.ts. See docs/games-api.md.
 */
export const PUBLIC_GAMES: PgModule[] = [skiOpen, bomberRoyale, bashModule];

export function registerPublicGames(lobbies: LobbyManager): void {
  for (const m of PUBLIC_GAMES) lobbies.register(m);
}
