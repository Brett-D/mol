import type { Identity } from '@mol/shared/crypto';

/**
 * "Save password" support. Instead of storing the password, we keep the unwrapped identity keys
 * in IndexedDB, encrypted with a non-extractable AES-GCM key that also lives in IndexedDB.
 * Page scripts can use the key but can never read its bytes.
 */
const DB = 'mol-keystore';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  // Resolve only once the transaction commits: a request can succeed and the transaction still abort (e.g. quota).
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result as T);
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error ?? req.error);
    };
  });
}

interface Saved {
  userId: string;
  screenName: string;
  /** Non-extractable AES key, stored in the same record as its ciphertext so reads and writes stay atomic. */
  key: CryptoKey;
  iv: Uint8Array;
  ct: ArrayBuffer;
}

export async function saveIdentity(userId: string, screenName: string, id: Identity): Promise<void> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new Uint8Array(96);
  plain.set(id.boxSk, 0);
  plain.set(id.signSk, 32);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  plain.fill(0);
  await idb('readwrite', (s) => s.put({ userId, screenName, key, iv, ct } satisfies Saved, 'identity'));
  await idb('readwrite', (s) => s.delete('key'));
}

export async function loadIdentity(): Promise<{ userId: string; screenName: string; raw: Uint8Array } | null> {
  try {
    const saved = await idb<Saved | undefined>('readonly', (s) => s.get('identity'));
    if (!saved) return null;
    // Older versions kept the key in a separate record; still read those so saved sign-ins keep working.
    const key = saved.key ?? (await idb<CryptoKey | undefined>('readonly', (s) => s.get('key')));
    if (!key) return null;
    const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(saved.iv) }, key, saved.ct));
    return { userId: saved.userId, screenName: saved.screenName, raw };
  } catch {
    return null;
  }
}

export async function clearIdentity(): Promise<void> {
  try {
    await idb('readwrite', (s) => s.clear());
  } catch {
    /* nothing saved */
  }
}
