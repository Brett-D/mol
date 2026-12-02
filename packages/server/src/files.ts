import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { UploadTarget } from '@mol/shared/protocol';
import { blockId } from '@mol/shared/b64';

/**
 * Encrypted file storage. Locally the blobs live on disk; in Azure they live in Blob Storage and
 * browsers upload/download them directly with short-lived SAS URLs. Either way the server only
 * ever handles ciphertext.
 */
export interface FileStore {
  kind: 'local' | 'blob';
  uploadTarget(fileId: string): Promise<UploadTarget>;
  putBlock(fileId: string, n: number, body: Buffer): Promise<void>;
  commit(fileId: string, blocks: number): Promise<number>;
  downloadUrl(fileId: string): Promise<string>;
  openRead(fileId: string): Promise<{ stream: Readable; size: number }>;
  delete(fileId: string): Promise<void>;
  /** Small server-side uploads (shared library items). */
  putObject(key: string, body: Buffer, mime: string): Promise<void>;
  uploadBackup(localPath: string, name: string): Promise<void>;
  pruneBackups(keep: number): Promise<void>;
  /** Origin to allow in the page's Content-Security-Policy connect-src. */
  origin: string | null;
}

export class LocalFileStore implements FileStore {
  kind = 'local' as const;
  origin = null;
  constructor(private dir: string) {
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'staging'), { recursive: true });
  }
  private file(id: string) {
    return path.join(this.dir, 'files', id);
  }
  private staging(id: string) {
    return path.join(this.dir, 'staging', id);
  }
  async uploadTarget(fileId: string): Promise<UploadTarget> {
    await fsp.mkdir(this.staging(fileId), { recursive: true });
    return { kind: 'local', url: `/api/files/${fileId}/blocks` };
  }
  async putBlock(fileId: string, n: number, body: Buffer): Promise<void> {
    await fsp.writeFile(path.join(this.staging(fileId), blockId(n).replace(/[/+=]/g, '_')), body);
  }
  async commit(fileId: string, blocks: number): Promise<number> {
    // Awaited writes so a full disk or I/O error fails this request (and cleans up) instead of crashing the server.
    const out = await fsp.open(this.file(fileId), 'w');
    let size = 0;
    try {
      for (let n = 0; n < blocks; n++) {
        const p = path.join(this.staging(fileId), blockId(n).replace(/[/+=]/g, '_'));
        const buf = await fsp.readFile(p).catch(() => null);
        if (!buf) throw new Error(`missing block ${n}`);
        size += buf.length;
        await out.write(buf);
      }
      await out.close();
    } catch (e) {
      await out.close().catch(() => undefined);
      await fsp.rm(this.file(fileId), { force: true });
      throw e;
    }
    await fsp.rm(this.staging(fileId), { recursive: true, force: true });
    return size;
  }
  async downloadUrl(fileId: string): Promise<string> {
    return `/api/files/${fileId}/data`;
  }
  async openRead(fileId: string) {
    const st = await fsp.stat(this.file(fileId));
    return { stream: fs.createReadStream(this.file(fileId)), size: st.size };
  }
  async delete(fileId: string): Promise<void> {
    await fsp.rm(this.file(fileId), { force: true });
    await fsp.rm(this.staging(fileId), { recursive: true, force: true });
  }
  async putObject(key: string, body: Buffer): Promise<void> {
    await fsp.writeFile(this.file(key), body);
  }
  async uploadBackup(): Promise<void> {}
  async pruneBackups(): Promise<void> {}
}

const stagingName = (fileId: string) => `staging/${fileId}`;

export async function createBlobStore(accountUrl: string): Promise<FileStore> {
  const { BlobServiceClient, generateBlobSASQueryParameters, BlobSASPermissions, SASProtocol } = await import(
    '@azure/storage-blob'
  );
  const { DefaultAzureCredential } = await import('@azure/identity');
  const service = new BlobServiceClient(accountUrl, new DefaultAzureCredential());
  const files = service.getContainerClient('files');
  const backups = service.getContainerClient('backups');
  const accountName = new URL(accountUrl).hostname.split('.')[0];

  let delegation: { key: Awaited<ReturnType<typeof service.getUserDelegationKey>>; expires: number } | null = null;
  async function delegationKey() {
    const now = Date.now();
    if (!delegation || delegation.expires - now < 30 * 60 * 1000) {
      const start = new Date(now - 5 * 60 * 1000);
      const expiry = new Date(now + 6 * 60 * 60 * 1000);
      delegation = { key: await service.getUserDelegationKey(start, expiry), expires: expiry.getTime() };
    }
    return delegation.key;
  }

  async function sas(blobName: string, perms: string, minutes: number): Promise<string> {
    const key = await delegationKey();
    const q = generateBlobSASQueryParameters(
      {
        containerName: 'files',
        blobName,
        permissions: BlobSASPermissions.parse(perms),
        startsOn: new Date(Date.now() - 5 * 60 * 1000),
        expiresOn: new Date(Math.min(Date.now() + minutes * 60 * 1000, delegation!.expires)),
        protocol: SASProtocol.Https,
      },
      key,
      accountName,
    );
    return `${files.getBlockBlobClient(blobName).url}?${q.toString()}`;
  }

  return {
    kind: 'blob',
    origin: new URL(accountUrl).origin,
    // Browsers write to a staging blob. Committing copies it to the final name, which has never had a
    // write SAS, so an upload URL can't be used to overwrite or recreate a committed file later.
    async uploadTarget(fileId) {
      return { kind: 'blob', url: await sas(stagingName(fileId), 'cw', 5 * 60) };
    },
    async putBlock() {
      throw new Error('blob uploads go directly to storage');
    },
    async commit(fileId, blocks) {
      const staged = files.getBlockBlobClient(stagingName(fileId));
      const list = Array.from({ length: blocks }, (_, n) => blockId(n));
      await staged.commitBlockList(list);
      const final = files.getBlockBlobClient(fileId);
      const poller = await final.beginCopyFromURL(await sas(stagingName(fileId), 'r', 60));
      await poller.pollUntilDone();
      await staged.deleteIfExists();
      const props = await final.getProperties();
      return props.contentLength ?? 0;
    },
    async downloadUrl(fileId) {
      return sas(fileId, 'r', 60);
    },
    async openRead(fileId) {
      const client = files.getBlockBlobClient(fileId);
      const res = await client.download();
      return { stream: res.readableStreamBody as Readable, size: res.contentLength ?? 0 };
    },
    async delete(fileId) {
      await files.getBlockBlobClient(fileId).deleteIfExists();
      await files.getBlockBlobClient(stagingName(fileId)).deleteIfExists();
    },
    async putObject(key, body, mime) {
      await files.getBlockBlobClient(key).uploadData(body, { blobHTTPHeaders: { blobContentType: mime } });
    },
    async uploadBackup(localPath, name) {
      await backups.getBlockBlobClient(name).uploadFile(localPath);
    },
    async pruneBackups(keep) {
      const names: string[] = [];
      for await (const b of backups.listBlobsFlat()) names.push(b.name);
      names.sort();
      for (const n of names.slice(0, Math.max(0, names.length - keep))) await backups.deleteBlob(n);
    },
  };
}
