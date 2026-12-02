import { signal } from '@preact/signals';
import type { WallpaperEntry, WallpaperState } from '@mol/shared/protocol';
import { ApiError, get, post, put } from '../lib/api.ts';
import { libraryUrl } from '../lib/library.ts';
import { me, userName } from './store.ts';

/** One desktop wallpaper shared by everyone in Windows XP mode (server-visible, not E2E). */
export type WallpaperLook = Pick<WallpaperEntry, 'source' | 'position' | 'color'>;

export interface WallpaperInfo extends WallpaperState {
  myVote: boolean;
  nextChangeAt: number;
  history: WallpaperEntry[];
}

export const BUILTIN_WALLPAPERS: { id: string; name: string; url: string | null }[] = [
  { id: 'none', name: '(None)', url: null },
  { id: 'builtin:hills', name: 'Green Hills', url: '/wallpapers/hills.svg' },
  { id: 'builtin:dunes', name: 'Desert Dunes', url: '/wallpapers/dunes.svg' },
  { id: 'builtin:night', name: 'Starry Night', url: '/wallpapers/night.svg' },
  { id: 'builtin:ocean', name: 'Ocean', url: '/wallpapers/ocean.svg' },
  { id: 'builtin:autumn', name: 'Autumn', url: '/wallpapers/autumn.svg' },
  { id: 'builtin:mol', name: 'MOL Logo', url: '/app-icons/mol-logo-512.png' },
];

export const DEFAULT_LOOK: WallpaperLook = { source: 'builtin:hills', position: 'fill', color: '#3a6ea5' };
const CACHE_KEY = 'mol.wallpaper';

function cached(): WallpaperLook {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    if (v && typeof v.source === 'string') return v;
  } catch {
    /* ignore */
  }
  return DEFAULT_LOOK;
}

/** What the desktop shows right now (cached so the sign-on screen shows it too). */
export const wallLook = signal<WallpaperLook>(cached());
export const wallInfo = signal<WallpaperInfo | null>(null);
/** Toast shown on the desktop when someone changes the wallpaper. */
export const wallToast = signal<{ id: number; text: string; undo: boolean; vote: boolean } | null>(null);

function setLook(l: WallpaperLook) {
  wallLook.value = { source: l.source, position: l.position, color: l.color };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(wallLook.value));
  } catch {
    /* private mode */
  }
}

function applyState(s: WallpaperState) {
  setLook(s.current ?? DEFAULT_LOOK);
  if (wallInfo.value) {
    const sameEntry = wallInfo.value.current?.id === s.current?.id;
    wallInfo.value = { ...wallInfo.value, ...s, myVote: sameEntry ? wallInfo.value.myVote : false };
  }
}

export function wallpaperUrl(source: string): string | null {
  if (source.startsWith('lib:')) return libraryUrl(source.slice(4));
  return BUILTIN_WALLPAPERS.find((b) => b.id === source)?.url ?? null;
}

export function wallpaperName(source: string): string {
  if (source.startsWith('lib:')) return 'Picture from the MOL library';
  return BUILTIN_WALLPAPERS.find((b) => b.id === source)?.name ?? source;
}

/** CSS for a wallpaper look, used by the desktop and the Display Properties preview. */
export function wallpaperStyle(l: WallpaperLook): Record<string, string> {
  const url = wallpaperUrl(l.source);
  const logo = l.source === 'builtin:mol';
  const pos = logo && l.position === 'fill' ? 'center' : l.position;
  return {
    backgroundColor: l.color,
    backgroundImage: url ? `url("${url}")` : 'none',
    backgroundRepeat: pos === 'tile' ? 'repeat' : 'no-repeat',
    backgroundPosition: pos === 'tile' ? 'top left' : 'center',
    backgroundSize: pos === 'stretch' ? '100% 100%' : pos === 'fill' ? 'cover' : 'auto',
  };
}

export async function loadWallpaper(): Promise<WallpaperInfo> {
  const s = await get<WallpaperInfo>('/api/wallpaper');
  wallInfo.value = s;
  setLook(s.current ?? DEFAULT_LOOK);
  return s;
}

async function act(fn: () => Promise<WallpaperState>): Promise<void> {
  try {
    applyState(await fn());
  } finally {
    await loadWallpaper().catch(() => undefined);
  }
}

export const changeWallpaper = (l: WallpaperLook) => act(() => put('/api/wallpaper', l));
export const restoreWallpaper = (id: number) => act(() => post(`/api/wallpaper/restore/${id}`));
export const voteWallpaper = () => act(() => post('/api/wallpaper/vote'));
export const adminWallpaper = (b: { locked?: boolean; cooldownMin?: number; threshold?: number }) =>
  act(() => put('/api/admin/wallpaper', b));

/** Undo: the person who changed it takes it back; anyone else restores the one before (cooldown applies). */
export async function undoWallpaper(): Promise<void> {
  const info = await loadWallpaper();
  if (info.current?.changedBy === me.value?.id) return act(() => post('/api/wallpaper/undo'));
  const prev = info.history[1];
  if (!prev) throw new Error('There is no earlier wallpaper to go back to.');
  return restoreWallpaper(prev.id);
}

export function wallpaperError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'wallpaper_locked') return 'The wallpaper is locked by the admin.';
    if (e.code === 'wallpaper_cooldown') {
      const mins = Math.max(1, Math.ceil((Number(e.body.retryAt) - Date.now()) / 60000));
      return `You changed the wallpaper recently. You can change it again in ${mins} minute${mins === 1 ? '' : 's'}.`;
    }
    if (e.code === 'own_wallpaper') return 'You picked this wallpaper, so you can Undo it instead.';
    if (e.code === 'cannot_undo') return 'It is too late to undo that change.';
    if (e.code === 'bad_wallpaper') return 'That picture is not shared with everyone, so it cannot be the wallpaper.';
  }
  return e instanceof Error ? e.message : String(e);
}

let toastSeq = 0;
export function handleWallpaperMsg(msg: { state: WallpaperState; by: string | null; action: string }): void {
  applyState(msg.state);
  // Display Properties is showing history and votes, so fetch the full picture.
  if (wallInfo.value) void loadWallpaper().catch(() => undefined);
  if (msg.state.locked && wallToast.value) wallToast.value = { ...wallToast.value, undo: false, vote: false };
  const mine = !!msg.by && msg.by === me.value?.id;
  const who = mine ? 'You' : msg.by ? userName(msg.by) : 'MOL';
  let text: string | null = null;
  if (msg.action === 'changed' || msg.action === 'admin') text = `${who} changed the wallpaper.`;
  else if (msg.action === 'restored') text = `${who} restored an earlier wallpaper.`;
  else if (msg.action === 'undone') text = `${who} undid the wallpaper change.`;
  else if (msg.action === 'reverted') text = 'Enough people gave the wallpaper a thumbs-down, so it was changed back.';
  if (!text) return;
  const id = ++toastSeq;
  const changing = msg.action === 'changed' || msg.action === 'restored' || msg.action === 'admin';
  wallToast.value = { id, text, undo: changing && !msg.state.locked, vote: changing && !mine && !msg.state.locked };
  setTimeout(() => {
    if (wallToast.value?.id === id) wallToast.value = null;
  }, 12_000);
}
