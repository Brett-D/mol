/** Photo helpers: shrink big photos before encrypting, and make small inline thumbnails. */

const SHRINK_MAX = 2560;
const THUMB_MAX = 320;

async function loadBitmap(file: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
}

function draw(bmp: ImageBitmap, max: number): HTMLCanvasElement {
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q));

/** GIFs, and WebP/PNG files that contain animation (re-encoding them through a canvas would keep one frame). */
export async function isAnimated(file: Blob): Promise<boolean> {
  if (file.type === 'image/gif') return true;
  if (file.type !== 'image/webp' && file.type !== 'image/png') return false;
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  return file.type === 'image/webp' ? text.includes('ANIM') : text.includes('acTL');
}

export function isImage(file: { type: string }): boolean {
  return /^image\/(png|jpe?g|gif|webp|heic|heif|avif|bmp)$/i.test(file.type);
}

export async function prepareImage(
  file: File,
): Promise<{ blob: Blob; name: string; mime: string; thumb?: string; w?: number; h?: number }> {
  const bmp = await loadBitmap(file);
  if (!bmp) return { blob: file, name: file.name, mime: file.type || 'application/octet-stream' };
  const thumbCanvas = draw(bmp, THUMB_MAX);
  const thumbBlob = await toBlob(thumbCanvas, 'image/jpeg', 0.7);
  const thumb = await blobToB64(thumbBlob);
  const w = bmp.width;
  const h = bmp.height;
  // Keep animations (GIF, animated WebP/PNG) and already-small images exactly as they are.
  if ((await isAnimated(file)) || (Math.max(w, h) <= SHRINK_MAX && file.size < 1.5 * 1024 * 1024)) {
    bmp.close();
    return { blob: file, name: file.name, mime: file.type, thumb, w, h };
  }
  const big = draw(bmp, SHRINK_MAX);
  bmp.close();
  const blob = await toBlob(big, 'image/jpeg', 0.85);
  const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
  return { blob, name, mime: 'image/jpeg', thumb, w: big.width, h: big.height };
}

export async function blobToB64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Squares and resizes an uploaded buddy icon to 48x48, keeping animated GIFs untouched when small. */
export async function prepareBuddyIcon(file: File): Promise<Blob> {
  if (file.type === 'image/gif' && file.size <= 256 * 1024) return file;
  const bmp = await loadBitmap(file);
  if (!bmp) throw new Error('That file is not a picture.');
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 96, 96);
  bmp.close();
  return toBlob(c, 'image/png', 0.9);
}
