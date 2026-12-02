import { signal } from '@preact/signals';
import { api, del, get, put } from './api.ts';

export type LibraryKind = 'icon' | 'picture' | 'sound';

export interface LibraryItem {
  id: string;
  kind: LibraryKind;
  ownerId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  shared: boolean;
  category: string | null;
  duplicate?: boolean;
}

export const LIBRARY_LIMITS: Record<LibraryKind, number> = {
  icon: 256 * 1024,
  picture: 5 * 1024 * 1024,
  sound: 1024 * 1024,
};
export const MAX_SOUND_SECONDS = 10;

export const libraryUrl = (id: string) => `/api/library/${id}/data`;

/** Bumped whenever someone shares, hides or deletes a library item, so open pickers reload. */
export const libraryVersion = signal(0);

export function listLibrary(kind?: LibraryKind): Promise<LibraryItem[]> {
  return get<LibraryItem[]>(kind ? `/api/library?kind=${kind}` : '/api/library');
}

/** Shares items with everyone on MOL, or makes them private again (owner or admin only). */
export async function setLibraryShared(ids: string[], shared: boolean): Promise<LibraryItem[]> {
  const r = await put<{ changed: LibraryItem[] }>('/api/library/visibility', { ids, shared });
  libraryVersion.value++;
  return r.changed;
}

export async function shareToLibrary(
  kind: LibraryKind,
  blob: Blob,
  name: string,
  opts: { shared?: boolean; category?: string } = {},
): Promise<LibraryItem> {
  if (blob.size > LIBRARY_LIMITS[kind]) {
    throw new Error(`That file is too big (limit ${Math.round(LIBRARY_LIMITS[kind] / 1024)} KB).`);
  }
  const item = await api<LibraryItem>(
    'POST',
    `/api/library?kind=${kind}&name=${encodeURIComponent(name.slice(0, 60))}&shared=${opts.shared === false ? 0 : 1}`
      + (opts.category ? `&category=${encodeURIComponent(opts.category)}` : ''),
    new Blob([blob], { type: 'application/octet-stream' }),
  );
  libraryVersion.value++;
  return item;
}

export async function deleteLibraryItem(id: string): Promise<unknown> {
  const r = await del(`/api/library/${id}`);
  libraryVersion.value++;
  return r;
}

export const SHARE_WARNING = 'Everyone on MOL can see and use this.';

/** Returns the length of a sound file in seconds (or throws if the browser can't play it). */
export function soundDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (fn: () => void) => {
      URL.revokeObjectURL(url);
      fn();
    };
    a.onloadedmetadata = () => done(() => resolve(a.duration));
    a.onerror = () => done(() => reject(new Error("This browser can't play that sound. Try a WAV or MP3.")));
    a.preload = 'metadata';
    a.src = url;
  });
}

/** Re-encodes photos so EXIF/GPS data is never shared. Animated GIFs are kept as they are. */
export async function stripPhotoMetadata(file: File): Promise<Blob> {
  if (file.type === 'image/gif') return file;
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bmp) throw new Error('That file is not a picture.');
  const max = 2048;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, 0.88));
}
