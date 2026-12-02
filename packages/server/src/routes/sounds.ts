import type { FastifyInstance } from 'fastify';
import { SOUND_SLOT_IDS, type ServerSounds, type SoundSlotId } from '@mol/shared/protocol';
import { getSetting, setSetting } from '../db.ts';
import { type Ctx, requireAdmin } from '../session.ts';
import { fail } from '../util.ts';
import { LIBRARY_LIMITS, sniff } from './library.ts';

const SOUND_TYPES = ['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/mp4'];

interface Row {
  slot: SoundSlotId;
  name: string;
  mime: string;
  size: number;
  version: number;
}

const key = (slot: string, version: number) => `sound-default-${slot}-${version}`;

/**
 * Server default sounds: for each event the admin can replace the built-in sound. People's own choices
 * still win. Files are server-owned copies served to everyone (like the built-in sounds), with
 * versioned URLs so browsers can cache them forever and still pick up changes.
 */
export function soundRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;

  const slotParam = (req: { params: unknown }): SoundSlotId => {
    const slot = (req.params as { slot: string }).slot;
    if (!(SOUND_SLOT_IDS as readonly string[]).includes(slot)) fail(404, 'no_such_slot');
    return slot as SoundSlotId;
  };

  function defaults(): ServerSounds {
    const out: ServerSounds = {};
    for (const r of db.prepare('SELECT slot, name, version FROM server_sounds').all() as unknown as Row[]) {
      out[r.slot] = { name: r.name, version: r.version };
    }
    return out;
  }

  async function setDefault(slot: SoundSlotId, body: Buffer, name: string, adminId: string) {
    const mime = sniff(body);
    if (!mime || !SOUND_TYPES.includes(mime)) fail(415, 'not_a_sound');
    if (body.length > LIBRARY_LIMITS.sound) fail(413, 'too_big');
    const prev = db.prepare('SELECT version FROM server_sounds WHERE slot = ?').get(slot) as { version: number } | undefined;
    // One counter for all slots that survives resets, so a URL never points at different bytes (they're cached forever).
    const version = Number(getSetting(db, 'sound_default_seq') ?? 0) + 1;
    setSetting(db, 'sound_default_seq', String(version));
    await ctx.store.putObject(key(slot, version), body, mime!);
    db.prepare(
      `INSERT INTO server_sounds (slot, name, mime, size, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slot) DO UPDATE SET name = excluded.name, mime = excluded.mime, size = excluded.size,
         version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).run(slot, name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || slot, mime!, body.length, version, adminId, Date.now());
    if (prev) await ctx.store.delete(key(slot, prev.version)).catch(() => undefined);
    ctx.hub.broadcast({ t: 'sound-defaults', defaults: defaults() });
  }

  async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(Buffer.from(c as Buffer));
    return Buffer.concat(chunks);
  }

  app.get('/api/sounds/defaults', async () => defaults());

  // Public like /sounds/*.mp3: plays on the sign-on screen and right after signing off.
  app.get('/api/sounds/defaults/:slot', async (req, reply) => {
    const slot = slotParam(req);
    const row = db.prepare('SELECT slot, name, mime, size, version FROM server_sounds WHERE slot = ?').get(slot) as Row | undefined;
    if (!row) return fail(404, 'not_found');
    const v = Number((req.query as { v?: string }).v);
    const { stream } = await ctx.store.openRead(key(slot, row.version));
    reply
      .header('Content-Type', row.mime)
      .header('Content-Length', row.size)
      .header('Cache-Control', v === row.version ? 'public, max-age=31536000, immutable' : 'no-cache')
      .header('Content-Security-Policy', "default-src 'none'");
    return reply.send(stream);
  });

  /** Upload a file (raw body) or pin a library sound ({ libraryId }) as the default for a slot. */
  app.put('/api/admin/sounds/:slot', { bodyLimit: LIBRARY_LIMITS.sound + 1024 }, async (req) => {
    const a = requireAdmin(ctx, req);
    const slot = slotParam(req);
    if (Buffer.isBuffer(req.body)) {
      const name = (req.query as { name?: string }).name ?? slot;
      await setDefault(slot, req.body, name, a.user.id);
      return defaults();
    }
    const { libraryId } = (req.body ?? {}) as { libraryId?: string };
    if (typeof libraryId !== 'string') return fail(400, 'bad_request');
    const item = db.prepare("SELECT id, name, shared, owner_id AS ownerId FROM library WHERE id = ? AND kind = 'sound'").get(libraryId) as
      | { id: string; name: string; shared: number; ownerId: string }
      | undefined;
    // Only sounds everyone can already use (or the admin's own) can become a default for everyone.
    if (!item || (!item.shared && item.ownerId !== a.user.id)) return fail(404, 'not_found');
    // Copy the bytes so the default doesn't depend on the library item staying around or shared.
    const { stream } = await ctx.store.openRead(`lib-${item.id}`);
    await setDefault(slot, await readAll(stream as NodeJS.ReadableStream), item.name, a.user.id);
    return defaults();
  });

  app.delete('/api/admin/sounds/:slot', async (req) => {
    requireAdmin(ctx, req);
    const slot = slotParam(req);
    const row = db.prepare('SELECT version FROM server_sounds WHERE slot = ?').get(slot) as { version: number } | undefined;
    if (row) {
      db.prepare('DELETE FROM server_sounds WHERE slot = ?').run(slot);
      await ctx.store.delete(key(slot, row.version)).catch(() => undefined);
      ctx.hub.broadcast({ t: 'sound-defaults', defaults: defaults() });
    }
    return defaults();
  });
}
