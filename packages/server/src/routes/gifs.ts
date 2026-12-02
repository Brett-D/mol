import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSetting } from '../db.ts';
import { type Ctx, requireUser } from '../session.ts';
import { fail } from '../util.ts';

/**
 * GIF search through GIPHY, proxied so clients never see the API key and GIPHY never sees who's
 * asking. Only search terms (no user info) go to GIPHY. A picked GIF is fetched once through
 * /api/gifs/media and then sent end-to-end encrypted like any picture, so recipients never call GIPHY.
 *
 * Beta keys allow 100 API calls an hour, so responses are cached and an hourly budget is kept with a
 * reserve; once it runs low, searches fall back to cached results with `busy: true`.
 */
export const GIF_RATINGS = ['g', 'pg', 'pg-13', 'r'] as const;
export type GifRating = (typeof GIF_RATINGS)[number];

const PAGE = 24;
const CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX = 400;
const HOUR_MS = 60 * 60 * 1000;
/** API calls an hour (GIPHY beta keys allow 100); keep a little headroom. */
const HOURLY_BUDGET = 90;
/** Requests a user can make a minute (cache hits included). */
const USER_PER_MIN = 30;
const MEDIA_MAX_BYTES = 12 * 1024 * 1024;
const MEDIA_HOST = /^(media\d*|i)\.giphy\.com$/;

export interface GifItem {
  id: string;
  title: string;
  w: number;
  h: number;
  /** Small animated preview for the grid (proxied). */
  preview: string;
  /** What gets sent (proxied; GIPHY's "downsized", under 2 MB). */
  full: string;
}
export interface GifPage {
  items: GifItem[];
  next: number | null;
  busy?: true;
}

const Query = z.object({ q: z.string().max(100).optional(), offset: z.coerce.number().int().min(0).max(4999).default(0) });

export const gifSearchEnabled = (ctx: Ctx) => !!ctx.cfg.giphyApiKey && getSetting(ctx.db, 'gif_search') !== '0';
export const gifRating = (ctx: Ctx): GifRating => (getSetting(ctx.db, 'gif_rating') as GifRating | null) ?? 'pg-13';

export const normalizeGifQuery = (q: string) => q.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 50);

const proxied = (url: string | undefined) => (url ? `/api/gifs/media?u=${encodeURIComponent(url)}` : '');

type Rendition = { url?: string; width?: string; height?: string; size?: string };
/** Biggest file we pick to send (GIPHY's "downsized" aims for 2 MB). */
const SEND_MAX_BYTES = 3 * 1024 * 1024;

/**
 * Picks renditions from what GIPHY returned (the messaging bundle has no "downsized"): the sent GIF is
 * the first of downsized / original / fixed_width under the size cap (else the smallest), and the grid
 * preview is the smallest small one.
 */
export function pickRenditions(images: Record<string, Rendition>): { full: Rendition; preview: Rendition } | null {
  const ok = (r?: Rendition): r is Rendition => !!r?.url;
  const size = (r: Rendition) => Number(r.size) || Infinity;
  const sendable = [images.downsized, images.original, images.fixed_width, images.fixed_height].filter(ok);
  if (!sendable.length) return null;
  const full = sendable.find((r) => size(r) <= SEND_MAX_BYTES) ?? [...sendable].sort((a, b) => size(a) - size(b))[0];
  const previews = [images.preview_gif, images.fixed_height_small, images.fixed_width_small, images.fixed_height_downsampled].filter(ok);
  const preview = previews.length ? [...previews].sort((a, b) => size(a) - size(b))[0] : full;
  return { full, preview };
}

export function gifRoutes(app: FastifyInstance, ctx: Ctx): void {
  const cache = new Map<string, { at: number; page: GifPage }>();
  let windowStart = Date.now();
  let calls = 0;
  const perUser = new Map<string, { n: number; at: number }>();

  const budgetLeft = () => {
    if (Date.now() - windowStart >= HOUR_MS) {
      windowStart = Date.now();
      calls = 0;
    }
    return HOURLY_BUDGET - calls;
  };

  const cached = (key: string) => {
    const c = cache.get(key);
    if (!c) return null;
    if (Date.now() - c.at > CACHE_MS) {
      cache.delete(key);
      return null;
    }
    return c.page;
  };

  const callGiphy = async (kind: 'search' | 'trending', q: string, offset: number, rating: GifRating): Promise<GifPage> => {
    calls++;
    const url = new URL(`${ctx.cfg.giphyApiBase}/v1/gifs/${kind}`);
    url.searchParams.set('api_key', ctx.cfg.giphyApiKey!);
    url.searchParams.set('limit', String(PAGE));
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('rating', rating);
    url.searchParams.set('bundle', 'messaging_non_clips');
    if (kind === 'search') {
      url.searchParams.set('q', q);
      url.searchParams.set('lang', 'en');
    }
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`giphy ${r.status}`);
    const body = (await r.json()) as {
      data?: { id: string; title?: string; images?: Record<string, { url?: string; width?: string; height?: string }> }[];
      pagination?: { total_count?: number; count?: number; offset?: number };
    };
    const items: GifItem[] = [];
    for (const g of body.data ?? []) {
      const picked = pickRenditions(g.images ?? {});
      if (!picked) continue;
      const { full, preview } = picked;
      items.push({
        id: String(g.id).slice(0, 64),
        title: String(g.title ?? '').slice(0, 120),
        w: Number(full.width) || 200,
        h: Number(full.height) || 200,
        preview: proxied(preview.url),
        full: proxied(full.url),
      });
    }
    const p = body.pagination ?? {};
    const end = (p.offset ?? offset) + (p.count ?? items.length);
    return { items, next: items.length && end < Math.min(p.total_count ?? 0, 4999) ? end : null };
  };

  const page = async (userId: string, kind: 'search' | 'trending', rawQ: string, offset: number): Promise<GifPage> => {
    if (!gifSearchEnabled(ctx)) fail(404, 'gif_search_off');
    const now = Date.now();
    const u = perUser.get(userId) ?? { n: 0, at: now };
    if (now - u.at >= 60_000) {
      u.n = 0;
      u.at = now;
    }
    perUser.set(userId, u);
    if (++u.n > USER_PER_MIN) fail(429, 'slow_down');
    const q = kind === 'search' ? normalizeGifQuery(rawQ) : '';
    if (kind === 'search' && !q) kind = 'trending';
    const rating = gifRating(ctx);
    const key = `${kind}|${rating}|${offset}|${q}`;
    const hit = cached(key);
    if (hit) return hit;
    // Keep a reserve of the hourly budget for trending (the picker's first page), shared by everyone.
    const reserve = kind === 'trending' ? 0 : 10;
    if (budgetLeft() <= reserve) {
      const fallback = cached(`trending|${rating}|0|`);
      return { items: fallback?.items ?? [], next: null, busy: true };
    }
    let result: GifPage;
    try {
      result = await callGiphy(kind, q, offset, rating);
    } catch (e) {
      ctx.log.warn({ err: String(e) }, 'GIPHY request failed');
      return { items: cached(`trending|${rating}|0|`)?.items ?? [], next: null, busy: true };
    }
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), page: result });
    return result;
  };

  app.get('/api/gifs/config', async (req) => {
    requireUser(ctx, req);
    return { search: gifSearchEnabled(ctx) };
  });

  app.get('/api/gifs/search', async (req) => {
    const a = requireUser(ctx, req);
    const { q, offset } = Query.parse(req.query);
    return page(a.user.id, 'search', q ?? '', offset);
  });

  app.get('/api/gifs/trending', async (req) => {
    const a = requireUser(ctx, req);
    const { offset } = Query.parse(req.query);
    return page(a.user.id, 'trending', '', offset);
  });

  /** Fetches a GIPHY media file for the picker and for sending (GIPHY's CDN only). */
  app.get('/api/gifs/media', async (req, reply) => {
    requireUser(ctx, req);
    if (!gifSearchEnabled(ctx)) fail(404, 'gif_search_off');
    const raw = String((req.query as { u?: unknown }).u ?? '');
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return fail(400, 'bad_url');
    }
    if (url.protocol !== 'https:' || !MEDIA_HOST.test(url.hostname) || url.port) fail(400, 'bad_url');
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!r?.ok || !r.body) return fail(502, 'media_failed');
    const type = r.headers.get('content-type') ?? '';
    if (!/^image\/(gif|webp|png|jpeg)$/.test(type.split(';')[0].trim())) fail(502, 'media_failed');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MEDIA_MAX_BYTES) fail(413, 'too_big');
      chunks.push(chunk);
    }
    reply.header('Content-Type', type);
    reply.header('Cache-Control', 'private, max-age=86400');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(Buffer.concat(chunks));
  });
}
