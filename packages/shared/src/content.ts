import { z } from 'zod';
import { RichSchema } from './rich.ts';

/** What lives inside an encrypted message. The server never sees this. */
export const FileRefSchema = z.object({
  id: z.string().max(64),
  key: z.string().max(64),
  name: z.string().max(255),
  mime: z.string().max(127),
  size: z.number().int().min(0),
  thumb: z.string().max(200_000).optional(),
  w: z.number().int().optional(),
  h: z.number().int().optional(),
});

export const ContentSchema = z.discriminatedUnion('type', [
  z.object({ v: z.literal(1), type: z.literal('text'), rich: RichSchema, auto: z.boolean().optional() }),
  z.object({ v: z.literal(1), type: z.literal('file'), file: FileRefSchema, rich: RichSchema.optional() }),
  /** Shares a room link's secret with the other members so any of them can let people in. */
  z.object({
    v: z.literal(1),
    type: z.literal('link'),
    link: z.object({ id: z.string().max(64), secret: z.string().max(64), expiresAt: z.number().int() }),
  }),
  z.object({ v: z.literal(1), type: z.literal('game'), game: z.lazy(() => GameMsgSchema) }),
]);

/** Game invites, joins and results posted in a chat (live moves go over the relay instead). */
export const GameMsgSchema = z.object({
  kind: z.enum(['invite', 'join', 'decline', 'start', 'result', 'cancel']),
  /** Which game (catalog id). */
  game: z.string().max(32),
  /** One match: everyone's moves and results carry this id. */
  session: z.string().min(8).max(64),
  seed: z.number().int().optional(),
  mode: z.string().max(32).optional(),
  /** Results etc.: small, game-specific. */
  data: z.record(z.string(), z.unknown()).optional(),
});

export type FileRef = z.infer<typeof FileRefSchema>;
export type GameMsg = z.infer<typeof GameMsgSchema>;
export type Content = z.infer<typeof ContentSchema>;
