import { blockId, fromB64, toB64 } from '@mol/shared/b64';
import { FILE_CHUNK_BYTES } from '@mol/shared/names';
import { FILE_ABYTES, FILE_HEADER_BYTES, fileDecryptor, fileEncryptor, newFileKey } from '@mol/shared/crypto';
import type { FileRef } from '@mol/shared/content';
import type { UploadTarget } from '@mol/shared/protocol';
import { ApiError, get, post } from './api.ts';

export type Progress = (done: number, total: number) => void;

/**
 * Encrypts a file in 4 MiB chunks with crypto_secretstream and uploads each chunk as a block.
 * Block 0 carries the 24-byte stream header. The server (or Azure Blob) only sees ciphertext.
 */
export async function uploadEncrypted(
  convId: string,
  blob: Blob,
  meta: Omit<FileRef, 'id' | 'key' | 'size'>,
  onProgress?: Progress,
  signal?: AbortSignal,
): Promise<FileRef> {
  const chunks = Math.max(1, Math.ceil(blob.size / FILE_CHUNK_BYTES));
  const ctSize = FILE_HEADER_BYTES + blob.size + chunks * FILE_ABYTES;
  const created = await post<{ fileId: string; upload: UploadTarget }>('/api/files', { convId, size: ctSize });
  const key = newFileKey();
  const enc = fileEncryptor(key);
  for (let i = 0; i < chunks; i++) {
    if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
    const plain = new Uint8Array(await blob.slice(i * FILE_CHUNK_BYTES, (i + 1) * FILE_CHUNK_BYTES).arrayBuffer());
    let ct = enc.push(plain, i === chunks - 1);
    if (i === 0) {
      const withHeader = new Uint8Array(FILE_HEADER_BYTES + ct.length);
      withHeader.set(enc.header, 0);
      withHeader.set(ct, FILE_HEADER_BYTES);
      ct = withHeader;
    }
    await putBlock(created.upload, i, ct, signal);
    onProgress?.(Math.min(blob.size, (i + 1) * FILE_CHUNK_BYTES), blob.size);
  }
  await post(`/api/files/${created.fileId}/commit`, { blocks: chunks });
  return { ...meta, id: created.fileId, key: toB64(key), size: blob.size };
}

async function putBlock(target: UploadTarget, n: number, body: Uint8Array, signal?: AbortSignal): Promise<void> {
  const url =
    target.kind === 'local'
      ? `${target.url}/${n}`
      : `${target.url}&comp=block&blockid=${encodeURIComponent(blockId(n))}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'PUT',
        body: body as BodyInit,
        signal,
        credentials: target.kind === 'local' ? 'same-origin' : 'omit',
        headers: target.kind === 'local' ? { 'x-mol': '1', 'content-type': 'application/octet-stream' } : {},
      });
      if (res.ok) return;
      if (attempt >= 3 || res.status < 500) throw new ApiError(res.status, 'upload_failed');
    } catch (e) {
      if (signal?.aborted || attempt >= 3) throw e;
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
}

/** Downloads and decrypts a file, streaming chunk by chunk. Calls `sink` with each plaintext piece. */
export async function downloadDecrypted(
  ref: FileRef,
  sink: (piece: Uint8Array) => Promise<void> | void,
  onProgress?: Progress,
  signal?: AbortSignal,
): Promise<void> {
  const { url } = await get<{ url: string }>(`/api/files/${ref.id}/download`);
  const res = await fetch(url, { credentials: url.startsWith('/') ? 'same-origin' : 'omit', signal });
  if (!res.ok || !res.body) throw new ApiError(res.status, 'download_failed');
  const reader = res.body.getReader();
  const key = fromB64(ref.key);
  // Network fragments wait in a queue and each byte is copied once, into the chunk it belongs to.
  const queue: Uint8Array[] = [];
  let queued = 0;
  const take = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const head = queue[0];
      const k = Math.min(head.length, n - off);
      out.set(head.subarray(0, k), off);
      off += k;
      if (k === head.length) queue.shift();
      else queue[0] = head.subarray(k);
    }
    queued -= n;
    return out;
  };
  let dec: ReturnType<typeof fileDecryptor> | null = null;
  let done = 0;
  let finished = false;
  const CT = FILE_CHUNK_BYTES + FILE_ABYTES;
  for (;;) {
    const { value, done: eof } = await reader.read();
    if (value?.length) {
      queue.push(value);
      queued += value.length;
    }
    if (!dec && queued >= FILE_HEADER_BYTES) dec = fileDecryptor(key, take(FILE_HEADER_BYTES));
    while (dec && (queued >= CT || (eof && queued > 0))) {
      const r = dec.pull(take(Math.min(CT, queued)));
      done += r.data.length;
      await sink(r.data);
      onProgress?.(done, ref.size);
      if (r.last) finished = true;
    }
    if (eof) break;
  }
  if (!finished) throw new Error('The file was cut off or damaged.');
}

export async function downloadToBlob(ref: FileRef, onProgress?: Progress): Promise<Blob> {
  const parts: BlobPart[] = [];
  await downloadDecrypted(ref, (p) => void parts.push(p as BlobPart), onProgress);
  return new Blob(parts, { type: ref.mime || 'application/octet-stream' });
}

/** Saves to disk. Big files stream straight to a file when the browser supports it. */
export async function saveFile(ref: FileRef, onProgress?: Progress): Promise<void> {
  const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<any> }).showSaveFilePicker;
  if (picker && ref.size > 100 * 1024 * 1024) {
    const handle = await picker({ suggestedName: ref.name });
    const w = await handle.createWritable();
    try {
      await downloadDecrypted(ref, (p) => w.write(p), onProgress);
      await w.close();
    } catch (e) {
      await w.abort();
      throw e;
    }
    return;
  }
  const blob = await downloadToBlob(ref, onProgress);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = ref.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
