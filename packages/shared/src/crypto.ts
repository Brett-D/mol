import _sodium from 'libsodium-wrappers-sumo';
import { concatBytes, fromB64, toB64, toB64Url, utf8, fromUtf8 } from './b64.ts';
import type { Kdf } from './protocol.ts';

/**
 * MOL end-to-end encryption. All primitives come from libsodium:
 * - Argon2id turns the password into a login key and a key-wrapping key (the server never sees the password).
 * - X25519 (crypto_box) and Ed25519 (crypto_sign) form each user's identity.
 * - Conversations use random epoch keys, sealed to each member and signed by the epoch creator.
 * - Messages use XChaCha20-Poly1305 and are signed by the sender.
 * - Files use crypto_secretstream in fixed-size chunks.
 */

type Sodium = typeof _sodium;
let S: Sodium | null = null;

export async function cryptoReady(): Promise<void> {
  await _sodium.ready;
  S = _sodium;
}

function s(): Sodium {
  if (!S) throw new Error('call cryptoReady() first');
  return S;
}

export const DEFAULT_KDF: Kdf = { alg: 'argon2id13', ops: 3, mem: 64 * 1024 * 1024 };
/** Clients refuse to derive keys with parameters weaker than this (protects against a downgrade by the server). */
export const MIN_KDF = { ops: 2, mem: 19 * 1024 * 1024 };

export interface Identity {
  boxPk: Uint8Array;
  boxSk: Uint8Array;
  signPk: Uint8Array;
  signSk: Uint8Array;
}

export function randomBytes(n: number): Uint8Array {
  return s().randombytes_buf(n);
}

export function randomId(): string {
  return toB64Url(randomBytes(16));
}

export function newSalt(): string {
  return toB64(randomBytes(s().crypto_pwhash_SALTBYTES));
}

function derivePair(master: Uint8Array, ctx: string): { authKey: Uint8Array; wrapKey: Uint8Array } {
  return {
    authKey: s().crypto_kdf_derive_from_key(32, 1, ctx, master),
    wrapKey: s().crypto_kdf_derive_from_key(32, 2, ctx, master),
  };
}

export function deriveFromPassword(
  password: string,
  saltB64: string,
  kdf: Kdf,
  opts: { allowWeak?: boolean } = {},
): { authKey: Uint8Array; wrapKey: Uint8Array } {
  if (!opts.allowWeak && (kdf.ops < MIN_KDF.ops || kdf.mem < MIN_KDF.mem)) {
    throw new Error('Key derivation parameters are too weak');
  }
  const master = s().crypto_pwhash(
    32,
    utf8(password.normalize('NFKC')),
    fromB64(saltB64),
    kdf.ops,
    kdf.mem,
    s().crypto_pwhash_ALG_ARGON2ID13,
  );
  return derivePair(master, 'molpassw');
}

export function newIdentity(): Identity {
  const box = s().crypto_box_keypair();
  const sign = s().crypto_sign_keypair();
  return { boxPk: box.publicKey, boxSk: box.privateKey, signPk: sign.publicKey, signSk: sign.privateKey };
}

function aeadSeal(plain: Uint8Array, key: Uint8Array, ad: string): string {
  const nonce = randomBytes(s().crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = s().crypto_aead_xchacha20poly1305_ietf_encrypt(plain, utf8(ad), null, nonce, key);
  return toB64(concatBytes(nonce, ct));
}

function aeadOpen(b64: string, key: Uint8Array, ad: string): Uint8Array {
  const raw = fromB64(b64);
  const n = s().crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  return s().crypto_aead_xchacha20poly1305_ietf_decrypt(null, raw.subarray(n), utf8(ad), raw.subarray(0, n), key);
}

export function wrapIdentity(id: Identity, wrapKey: Uint8Array): string {
  return aeadSeal(concatBytes(id.boxSk, id.signSk), wrapKey, 'MOLID1');
}

export function unwrapIdentity(wrapped: string, wrapKey: Uint8Array): Identity {
  return identityFromRaw(aeadOpen(wrapped, wrapKey, 'MOLID1'));
}

/** Rebuilds an identity from its 96 secret bytes (box secret key, then sign secret key). */
export function identityFromRaw(raw: Uint8Array): Identity {
  const boxSk = raw.slice(0, 32);
  const signSk = raw.slice(32, 96);
  return { boxSk, signSk, boxPk: s().crypto_scalarmult_base(boxSk), signPk: signSk.slice(32) };
}

// ---- Recovery codes ----

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newRecoveryCode(): string {
  const bytes = randomBytes(20);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g)!.join('-');
}

export function normalizeRecoveryCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
}

export function recoveryKeys(code: string): { authKey: Uint8Array; wrapKey: Uint8Array } {
  const master = s().crypto_generichash(32, utf8(normalizeRecoveryCode(code)), utf8('MOL-recovery-key-v1'));
  return derivePair(master, 'molrecov');
}

export function makeRecovery(id: Identity, code: string): { wrapped: string; auth: string } {
  const k = recoveryKeys(code);
  return { wrapped: wrapIdentity(id, k.wrapKey), auth: toB64(k.authKey) };
}

// ---- Conversation epoch keys ----

export function newEpochKey(): Uint8Array {
  return randomBytes(32);
}

function epochSigMsg(convId: string, epochId: string, key: Uint8Array): Uint8Array {
  return concatBytes(utf8(`MOLEPOCH1|${convId}|${epochId}|`), key);
}

/** Seals an epoch key to one member. The plaintext carries the creator's signature so members can authenticate it. */
export function sealEpoch(
  key: Uint8Array,
  convId: string,
  epochId: string,
  creator: Identity,
  recipientBoxPk: Uint8Array,
): string {
  const sig = s().crypto_sign_detached(epochSigMsg(convId, epochId, key), creator.signSk);
  return toB64(s().crypto_box_seal(concatBytes(key, sig), recipientBoxPk));
}

export function openEpoch(
  wrapped: string,
  convId: string,
  epochId: string,
  me: Identity,
  creatorSignPk: Uint8Array,
): Uint8Array {
  const raw = s().crypto_box_seal_open(fromB64(wrapped), me.boxPk, me.boxSk);
  const key = raw.slice(0, 32);
  const sig = raw.slice(32, 96);
  if (!s().crypto_sign_verify_detached(sig, epochSigMsg(convId, epochId, key), creatorSignPk)) {
    throw new Error('Epoch key signature is invalid');
  }
  return key;
}

/** Re-seals an epoch key (with its original creator signature) for a new member, e.g. to share room history. */
export function resealEpoch(wrapped: string, me: Identity, recipientBoxPk: Uint8Array): string {
  const raw = s().crypto_box_seal_open(fromB64(wrapped), me.boxPk, me.boxSk);
  return toB64(s().crypto_box_seal(raw, recipientBoxPk));
}

// ---- Messages ----

export interface MessageMeta {
  convId: string;
  epochId: string;
  msgId: string;
  senderId: string;
}

function msgAd(m: MessageMeta): string {
  return `MOLMSG1|${m.convId}|${m.epochId}|${m.msgId}|${m.senderId}`;
}

function msgSigInput(m: MessageMeta, nonce: Uint8Array, ct: Uint8Array): Uint8Array {
  return s().crypto_generichash(64, concatBytes(utf8(msgAd(m)), nonce, ct), null);
}

export function encryptMessage(
  meta: MessageMeta,
  epochKey: Uint8Array,
  signSk: Uint8Array,
  content: unknown,
): { nonce: string; ct: string; sig: string } {
  const nonce = randomBytes(s().crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = s().crypto_aead_xchacha20poly1305_ietf_encrypt(
    utf8(JSON.stringify(content)),
    utf8(msgAd(meta)),
    null,
    nonce,
    epochKey,
  );
  const sig = s().crypto_sign_detached(msgSigInput(meta, nonce, ct), signSk);
  return { nonce: toB64(nonce), ct: toB64(ct), sig: toB64(sig) };
}

export function decryptMessage(
  meta: MessageMeta,
  wire: { nonce: string; ct: string; sig: string },
  epochKey: Uint8Array,
  senderSignPk: Uint8Array,
): unknown {
  const nonce = fromB64(wire.nonce);
  const ct = fromB64(wire.ct);
  if (!s().crypto_sign_verify_detached(fromB64(wire.sig), msgSigInput(meta, nonce, ct), senderSignPk)) {
    throw new Error('Message signature is invalid');
  }
  const plain = s().crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, utf8(msgAd(meta)), nonce, epochKey);
  return JSON.parse(fromUtf8(plain));
}

// ---- Private vault (buddy list, preferences, pinned keys) ----

export function vaultKey(id: Identity): Uint8Array {
  return s().crypto_kdf_derive_from_key(32, 3, 'molvault', s().crypto_generichash(32, id.boxSk, null));
}

export function sealVault(obj: unknown, key: Uint8Array): string {
  return aeadSeal(utf8(JSON.stringify(obj)), key, 'MOLVAULT1');
}

export function openVault<T>(b64: string, key: Uint8Array): T {
  return JSON.parse(fromUtf8(aeadOpen(b64, key, 'MOLVAULT1'))) as T;
}

// ---- Files ----

export const FILE_HEADER_BYTES = 24;
export const FILE_ABYTES = 17;

export function newFileKey(): Uint8Array {
  return s().crypto_secretstream_xchacha20poly1305_keygen();
}

export function fileEncryptor(key: Uint8Array) {
  const { state, header } = s().crypto_secretstream_xchacha20poly1305_init_push(key);
  return {
    header,
    push(chunk: Uint8Array, last: boolean): Uint8Array {
      const tag = last
        ? s().crypto_secretstream_xchacha20poly1305_TAG_FINAL
        : s().crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
      return s().crypto_secretstream_xchacha20poly1305_push(state, chunk, null, tag);
    },
  };
}

export function fileDecryptor(key: Uint8Array, header: Uint8Array) {
  const state = s().crypto_secretstream_xchacha20poly1305_init_pull(header, key);
  return {
    pull(ct: Uint8Array): { data: Uint8Array; last: boolean } {
      const r = s().crypto_secretstream_xchacha20poly1305_pull(state, ct, null);
      if (!r) throw new Error('File chunk failed to decrypt');
      return { data: r.message, last: r.tag === s().crypto_secretstream_xchacha20poly1305_TAG_FINAL };
    },
  };
}

// ---- Room share links ----

/** A fresh link secret. It travels only in the URL #fragment, which browsers never send to the server. */
export function newLinkSecret(): string {
  return toB64Url(randomBytes(24));
}

function linkKey(secret: string): Uint8Array {
  const raw = fromB64(secret.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (secret.length % 4)) % 4));
  return s().crypto_kdf_derive_from_key(32, 1, 'molroomk', s().crypto_generichash(32, raw, null));
}

function proofMsg(linkId: string, userId: string, boxPk: string, signPk: string): Uint8Array {
  return utf8(`MOLJOIN1|${linkId}|${userId}|${boxPk}|${signPk}`);
}

/** Proves the joiner holds the link secret, bound to their own keys so nobody can reuse it for another account. */
export function roomLinkProof(secret: string, linkId: string, userId: string, boxPk: string, signPk: string): string {
  return toB64(s().crypto_auth(proofMsg(linkId, userId, boxPk, signPk), linkKey(secret)));
}

export function verifyRoomLinkProof(
  proof: string,
  secret: string,
  linkId: string,
  userId: string,
  boxPk: string,
  signPk: string,
): boolean {
  try {
    return s().crypto_auth_verify(fromB64(proof), proofMsg(linkId, userId, boxPk, signPk), linkKey(secret));
  } catch {
    return false;
  }
}

// ---- Fingerprints ----

/** A 30-digit number friends can compare out of band to confirm they have each other's real keys. */
export function safetyNumber(signPk: Uint8Array, boxPk: Uint8Array): string {
  const h = s().crypto_generichash(30, concatBytes(utf8('MOLFP1'), signPk, boxPk), null);
  const groups: string[] = [];
  for (let i = 0; i < 30; i += 5) {
    const n = h[i] * 2 ** 32 + ((h[i + 1] << 24) >>> 0) + (h[i + 2] << 16) + (h[i + 3] << 8) + h[i + 4];
    groups.push(String(n % 100000).padStart(5, '0'));
  }
  return groups.join(' ');
}

export { toB64, fromB64 };
