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
]);

export type FileRef = z.infer<typeof FileRefSchema>;
export type Content = z.infer<typeof ContentSchema>;
