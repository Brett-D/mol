import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { type Ctx, requireAdmin, requireUser } from '../session.ts';
import { fail, newId, RateLimiter } from '../util.ts';

export type LibraryKind = 'icon' | 'picture' | 'sound';

export const LIBRARY_LIMITS: Record<LibraryKind, number> = {
  icon: 256 * 1024,
  picture: 5 * 1024 * 1024,
  sound: 1024 * 1024,
};
const PER_USER_MAX = 1000;

const IMAGE_TYPES = ['image/gif', 'image/png', 'image/jpeg', 'image/webp'];
const SOUND_TYPES = ['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/mp4'];

/** Identifies a file by its first bytes; never trusts the browser's Content-Type. */
export function sniff(buf: Buffer): string | null {
  const head = buf.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WAVE') return 'audio/wav';
  if (head.startsWith('OggS')) return 'audio/ogg';
  // Voice recordings from the browser (Chrome/Firefox: WebM, Safari: MP4).
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
  if (head.slice(4, 8) === 'ftyp') return 'audio/mp4';
  if (head.startsWith('ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return null;
}

/** Removes EXIF/XMP (APP1) and comment segments from a JPEG so GPS and camera data aren't shared. */
export function stripJpegMetadata(buf: Buffer): Buffer {
  if (!(buf[0] === 0xff && buf[1] === 0xd8)) return buf;
  const parts: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return buf;
    const marker = buf[i + 1];
    if (marker === 0xda) {
      parts.push(buf.subarray(i));
      return Buffer.concat(parts);
    }
    const len = buf.readUInt16BE(i + 2);
    const end = i + 2 + len;
    if (end > buf.length) return buf;
    if (marker !== 0xe1 && marker !== 0xfe) parts.push(buf.subarray(i, end));
    i = end;
  }
  return buf;
}

interface Row {
  id: string;
  kind: LibraryKind;
  ownerId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  shared: number;
  category: string | null;
}

const COLS = 'id, kind, owner_id AS ownerId, name, mime, size, created_at AS createdAt, shared, category';
const out = (r: Row) => ({ ...r, shared: !!r.shared });

export function libraryRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db } = ctx;
  const uploads = new RateLimiter(400, 60 * 60 * 1000);

  // Everyone sees shared items; private ("only me") items are listed to their owner only. Admins see all.
  app.get('/api/library', async (req) => {
    const a = requireUser(ctx, req);
    const kind = (req.query as { kind?: string }).kind;
    if (kind && !(kind in LIBRARY_LIMITS)) fail(400, 'bad_kind');
    const all = !!a.user.is_admin && (req.query as { all?: string }).all === '1';
    const rows = db
      .prepare(
        `SELECT ${COLS} FROM library WHERE (? IS NULL OR kind = ?) AND (shared = 1 OR owner_id = ? OR ? = 1)
         ORDER BY created_at DESC`,
      )
      .all(kind ?? null, kind ?? null, a.user.id, all ? 1 : 0) as unknown as Row[];
    return rows.map(out);
  });

  app.post('/api/library', { bodyLimit: LIBRARY_LIMITS.picture + 1024 }, async (req) => {
    const a = requireUser(ctx, req);
    const q = req.query as { kind?: string; name?: string; shared?: string; category?: string };
    const kind = q.kind as LibraryKind;
    if (!(kind in LIBRARY_LIMITS)) return fail(400, 'bad_kind');
    let body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) return fail(400, 'no_file');
    if (body.length > LIBRARY_LIMITS[kind]) fail(413, 'too_big');
    const mime = sniff(body);
    const allowed = kind === 'sound' ? SOUND_TYPES : IMAGE_TYPES;
    if (!mime || !allowed.includes(mime)) return fail(415, kind === 'sound' ? 'not_a_sound' : 'not_an_image');
    if (!uploads.allow(a.user.id)) fail(429, 'slow_down');
    const count = (db.prepare('SELECT COUNT(*) AS n FROM library WHERE owner_id = ?').get(a.user.id) as { n: number }).n;
    if (count >= PER_USER_MAX) fail(403, 'library_full');
    if (mime === 'image/jpeg') body = stripJpegMetadata(body);
    const hash = crypto.createHash('sha256').update(body).digest('base64url');
    const dupe = db.prepare(`SELECT ${COLS} FROM library WHERE owner_id = ? AND hash = ? AND kind = ?`).get(a.user.id, hash, kind) as
      | Row
      | undefined;
    if (dupe) return { ...out(dupe), duplicate: true };
    const name = (q.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || kind;
    const shared = q.shared === '0' ? 0 : 1;
    const category = q.category ? q.category.replace(/[^\w -]/g, '').slice(0, 32) || null : null;
    const id = newId();
    await ctx.store.putObject(`lib-${id}`, body, mime);
    db.prepare(
      'INSERT INTO library (id, kind, owner_id, name, mime, size, created_at, shared, category, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, kind, a.user.id, name, mime, body.length, Date.now(), shared, category, hash);
    return out(db.prepare(`SELECT ${COLS} FROM library WHERE id = ?`).get(id) as unknown as Row);
  });

  app.get('/api/library/:id/data', async (req, reply) => {
    const a = requireUser(ctx, req);
    const row = db.prepare(`SELECT ${COLS} FROM library WHERE id = ?`).get((req.params as { id: string }).id) as
      | Row
      | undefined;
    if (!row || (!row.shared && row.ownerId !== a.user.id && !a.user.is_admin)) return fail(404, 'not_found');
    const { stream } = await ctx.store.openRead(`lib-${row.id}`);
    reply
      .header('Content-Type', row.mime)
      .header('Content-Length', row.size)
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('Content-Security-Policy', "default-src 'none'")
      .header('Content-Disposition', 'inline');
    return reply.send(stream);
  });

  app.delete('/api/library/:id', async (req) => {
    const a = requireUser(ctx, req);
    const row = db.prepare('SELECT owner_id FROM library WHERE id = ?').get((req.params as { id: string }).id) as
      | { owner_id: string }
      | undefined;
    if (!row) return fail(404, 'not_found');
    if (row.owner_id !== a.user.id) requireAdmin(ctx, req);
    const id = (req.params as { id: string }).id;
    db.prepare('DELETE FROM library WHERE id = ?').run(id);
    await ctx.store.delete(`lib-${id}`).catch(() => undefined);
    return { ok: true };
  });
}
