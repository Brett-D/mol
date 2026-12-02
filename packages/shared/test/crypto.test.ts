import { beforeAll, describe, expect, it } from 'vitest';
import {
  cryptoReady,
  decryptMessage,
  deriveFromPassword,
  encryptMessage,
  fileDecryptor,
  fileEncryptor,
  makeRecovery,
  newEpochKey,
  newFileKey,
  newIdentity,
  newRecoveryCode,
  newSalt,
  openEpoch,
  openVault,
  recoveryKeys,
  resealEpoch,
  safetyNumber,
  sealEpoch,
  sealVault,
  unwrapIdentity,
  vaultKey,
  wrapIdentity,
} from '../src/crypto.ts';
import type { Kdf } from '../src/protocol.ts';
import { toB64 } from '../src/b64.ts';

const FAST: Kdf = { alg: 'argon2id13', ops: 1, mem: 8 * 1024 * 1024 };

beforeAll(cryptoReady);

describe('password keys', () => {
  it('derives stable, distinct login and wrap keys and rejects weak params', () => {
    const salt = newSalt();
    const a = deriveFromPassword('hunter2', salt, FAST, { allowWeak: true });
    const b = deriveFromPassword('hunter2', salt, FAST, { allowWeak: true });
    expect(toB64(a.authKey)).toBe(toB64(b.authKey));
    expect(toB64(a.authKey)).not.toBe(toB64(a.wrapKey));
    expect(toB64(deriveFromPassword('hunter3', salt, FAST, { allowWeak: true }).authKey)).not.toBe(toB64(a.authKey));
    expect(() => deriveFromPassword('x', salt, FAST)).toThrow(/too weak/);
  });

  it('wraps the identity so only the right password opens it', () => {
    const id = newIdentity();
    const salt = newSalt();
    const { wrapKey } = deriveFromPassword('pw', salt, FAST, { allowWeak: true });
    const wrapped = wrapIdentity(id, wrapKey);
    const back = unwrapIdentity(wrapped, wrapKey);
    expect(toB64(back.boxPk)).toBe(toB64(id.boxPk));
    expect(toB64(back.signPk)).toBe(toB64(id.signPk));
    const wrong = deriveFromPassword('nope', salt, FAST, { allowWeak: true }).wrapKey;
    expect(() => unwrapIdentity(wrapped, wrong)).toThrow();
  });

  it('recovers the identity from a recovery code, tolerating formatting', () => {
    const id = newIdentity();
    const code = newRecoveryCode();
    expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    const rec = makeRecovery(id, code);
    const sloppy = code.toLowerCase().replace(/-/g, ' ');
    const back = unwrapIdentity(rec.wrapped, recoveryKeys(sloppy).wrapKey);
    expect(toB64(back.signPk)).toBe(toB64(id.signPk));
    expect(rec.auth).toBe(toB64(recoveryKeys(code).authKey));
  });
});

describe('conversation keys and messages', () => {
  it('seals epoch keys to members, authenticates the creator, and reseals history for new members', () => {
    const alice = newIdentity();
    const bob = newIdentity();
    const carol = newIdentity();
    const key = newEpochKey();
    const forBob = sealEpoch(key, 'conv1', 'ep1', alice, bob.boxPk);
    expect(toB64(openEpoch(forBob, 'conv1', 'ep1', bob, alice.signPk))).toBe(toB64(key));
    expect(() => openEpoch(forBob, 'conv1', 'ep1', bob, carol.signPk)).toThrow(/signature/);
    expect(() => openEpoch(forBob, 'conv1', 'ep2', bob, alice.signPk)).toThrow(/signature/);
    expect(() => openEpoch(forBob, 'conv1', 'ep1', carol, alice.signPk)).toThrow();

    const forCarol = resealEpoch(forBob, bob, carol.boxPk);
    expect(toB64(openEpoch(forCarol, 'conv1', 'ep1', carol, alice.signPk))).toBe(toB64(key));
  });

  it('encrypts, signs and detects tampering', () => {
    const alice = newIdentity();
    const key = newEpochKey();
    const meta = { convId: 'c', epochId: 'e', msgId: 'm', senderId: 'alice' };
    const content = { v: 1, type: 'text', rich: { runs: [{ text: 'hi there' }] } };
    const wire = encryptMessage(meta, key, alice.signSk, content);
    expect(decryptMessage(meta, wire, key, alice.signPk)).toEqual(content);

    const mallory = newIdentity();
    expect(() => decryptMessage(meta, wire, key, mallory.signPk)).toThrow(/signature/);
    expect(() => decryptMessage({ ...meta, senderId: 'bob' }, wire, key, alice.signPk)).toThrow(/signature/);
    const flipped = Buffer.from(wire.ct, 'base64');
    flipped[0] ^= 1;
    expect(() => decryptMessage(meta, { ...wire, ct: flipped.toString('base64') }, key, alice.signPk)).toThrow();
    expect(() => decryptMessage(meta, wire, newEpochKey(), alice.signPk)).toThrow();
  });
});

describe('vault and files', () => {
  it('round-trips the vault', () => {
    const id = newIdentity();
    const v = sealVault({ groups: [{ name: 'Buddies', buddies: ['x'] }] }, vaultKey(id));
    expect(openVault(v, vaultKey(id))).toEqual({ groups: [{ name: 'Buddies', buddies: ['x'] }] });
    expect(() => openVault(v, vaultKey(newIdentity()))).toThrow();
  });

  it('streams file chunks and rejects truncation or reordering', () => {
    const key = newFileKey();
    const chunks = [new Uint8Array(1000).fill(1), new Uint8Array(1000).fill(2), new Uint8Array(10).fill(3)];
    const enc = fileEncryptor(key);
    const cts = chunks.map((c, i) => enc.push(c, i === chunks.length - 1));
    const dec = fileDecryptor(key, enc.header);
    const out = cts.map((c) => dec.pull(c));
    expect(out.map((o) => o.data)).toEqual(chunks);
    expect(out.map((o) => o.last)).toEqual([false, false, true]);

    const dec2 = fileDecryptor(key, enc.header);
    expect(() => dec2.pull(cts[1])).toThrow();
  });

  it('formats a stable 30-digit safety number', () => {
    const id = newIdentity();
    const n = safetyNumber(id.signPk, id.boxPk);
    expect(n).toMatch(/^(\d{5} ){5}\d{5}$/);
    expect(safetyNumber(id.signPk, id.boxPk)).toBe(n);
    expect(safetyNumber(newIdentity().signPk, id.boxPk)).not.toBe(n);
  });
});
