import type { GameMsg } from '@mol/shared/content';
import type { ChatMsg } from '../../state/store.ts';

/** Most players a match allows, by game (kept here so this module has no UI imports). */
const MAX_PLAYERS: Record<string, number> = { 'ski-race': 20, hangman: 20, dice: 6, bomber: 4 };
export const maxPlayersFor = (game: string) => MAX_PLAYERS[game] ?? 20;

export interface Match {
  convId: string;
  session: string;
  game: string;
  host: string;
  seed: number;
  mode?: string;
  /** Host first, then everyone who joined, in order. */
  players: string[];
  declined: string[];
  started: boolean;
  cancelled: boolean;
  results?: Record<string, unknown>;
  invitedAt: number;
}

export const gameMsg = (m: ChatMsg): GameMsg | null => (m.content?.type === 'game' ? m.content.game : null);

/** Works out a match's state from the chat messages that carry its session id. */
export function matchFrom(msgs: ChatMsg[], session: string): Match | null {
  let match: Match | null = null;
  for (const m of msgs) {
    const g = gameMsg(m);
    if (!g || g.session !== session || m.pending || m.failed) continue;
    if (g.kind === 'invite' && !match) {
      match = {
        convId: m.convId,
        session,
        game: g.game,
        host: m.senderId,
        seed: g.seed ?? 1,
        mode: g.mode,
        players: [m.senderId],
        declined: [],
        started: false,
        cancelled: false,
        invitedAt: m.createdAt,
      };
      continue;
    }
    if (!match) continue;
    // The roster is fixed once the host starts: games build their world from it.
    if (g.kind === 'join' && !match.started && !match.cancelled && !match.results && !match.players.includes(m.senderId) && match.players.length < maxPlayersFor(match.game)) {
      match.players.push(m.senderId);
      match.declined = match.declined.filter((id) => id !== m.senderId);
    }
    if (g.kind === 'decline' && !match.players.includes(m.senderId)) match.declined.push(m.senderId);
    // Only the host can start or cancel the match.
    if (g.kind === 'start' && m.senderId === match.host) match.started = true;
    if (g.kind === 'cancel' && m.senderId === match.host) match.cancelled = true;
    if (g.kind === 'result' && m.senderId === match.host) match.results = g.data;
  }
  return match;
}

/** The ranking from a results message, keeping only well-formed entries (it's data from another client). */
export function rankingOf(v: unknown): { id: string; score: string }[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is { id: string; score: string } => !!r && typeof r === 'object' && typeof r.id === 'string' && typeof r.score === 'string')
    .slice(0, 20)
    .map((r) => ({ id: r.id.slice(0, 64), score: r.score.slice(0, 40) }));
}
