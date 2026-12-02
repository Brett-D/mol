import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cryptoReady,
  decryptMessage,
  deriveFromPassword,
  encryptMessage,
  makeRecovery,
  newEpochKey,
  newIdentity,
  newRecoveryCode,
  newSalt,
  openEpoch,
  sealEpoch,
  wrapIdentity,
  type Identity,
} from '@mol/shared/crypto';
import { toB64 } from '@mol/shared/b64';
import type { Kdf } from '@mol/shared/protocol';
import { buildApp, type BuiltApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { migrate, MIGRATIONS, SCHEMA_VERSION } from '../src/db.ts';
import { hashSecret } from '../src/util.ts';

/**
 * Deploys must never lose chats. This builds a database exactly like the first production
 * deploy (schema v1, user_version 0), fills it with real encrypted data, then starts the
 * current server on it and checks everything is still there and decryptable.
 */
const KDF: Kdf = { alg: 'argon2id13', ops: 1, mem: 8 * 1024 * 1024 };
let dir: string;
let built: BuiltApp | null = null;

interface Seed {
  id: string;
  name: string;
  password: string;
  identity: Identity;
  salt: string;
}

function seedUser(db: DatabaseSync, id: string, name: string): Seed {
  const identity = newIdentity();
  const salt = newSalt();
  const password = `pw-${name}`;
  const { authKey, wrapKey } = deriveFromPassword(password, salt, KDF, { allowWeak: true });
  const rec = makeRecovery(identity, newRecoveryCode());
  db.prepare(
    `INSERT INTO users (id, screen_name, sn_norm, salt, kdf, auth_hash, box_pk, sign_pk, wrapped_keys, recovery_wrapped, recovery_hash, is_admin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    name,
    name.toLowerCase(),
    salt,
    JSON.stringify(KDF),
    hashSecret(toB64(authKey)),
    toB64(identity.boxPk),
    toB64(identity.signPk),
    wrapIdentity(identity, wrapKey),
    rec.wrapped,
    hashSecret(rec.auth),
    name === 'Alice' ? 1 : 0,
    Date.now() - 86_400_000,
  );
  return { id, name, password, identity, salt };
}

function seedMessage(db: DatabaseSync, convId: string, epochId: string, key: Uint8Array, sender: Seed, msgId: string, text: string, seq: number) {
  const wire = encryptMessage({ convId, epochId, msgId, senderId: sender.id }, key, sender.identity.signSk, {
    v: 1,
    type: 'text',
    rich: { runs: [{ text }] },
  });
  db.prepare(
    'INSERT INTO messages (seq, id, conv_id, sender_id, epoch_id, nonce, ct, sig, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(seq, msgId, convId, sender.id, epochId, wire.nonce, wire.ct, wire.sig, Date.now() - 3600_000 + seq);
}

let alice: Seed;
let bob: Seed;

beforeAll(async () => {
  await cryptoReady();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mol-upgrade-'));
  const db = new DatabaseSync(path.join(dir, 'mol.db'));
  db.exec(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'schema-v1.sql'), 'utf8'));
  expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(0);
  alice = seedUser(db, 'alice00000001', 'Alice');
  bob = seedUser(db, 'bob000000000001', 'Bob');
  const now = Date.now();

  // An IM with two messages.
  db.prepare("INSERT INTO conversations (id, type, name, im_key, created_by, created_at) VALUES ('imconv000001', 'im', NULL, ?, ?, ?)").run(
    [alice.id, bob.id].sort().join(':'),
    alice.id,
    now,
  );
  for (const u of [alice, bob]) db.prepare("INSERT INTO members (conv_id, user_id, joined_at) VALUES ('imconv000001', ?, ?)").run(u.id, now);
  const imKey = newEpochKey();
  db.prepare("INSERT INTO epochs (id, conv_id, creator_id, created_at, ord) VALUES ('imepoch00001', 'imconv000001', ?, ?, 1)").run(alice.id, now);
  for (const u of [alice, bob]) {
    db.prepare("INSERT INTO epoch_keys (epoch_id, user_id, key_version, wrapped) VALUES ('imepoch00001', ?, 1, ?)").run(
      u.id,
      sealEpoch(imKey, 'imconv000001', 'imepoch00001', alice.identity, u.identity.boxPk),
    );
  }
  seedMessage(db, 'imconv000001', 'imepoch00001', imKey, alice, 'msg000000001', 'hello from v1', 1);
  seedMessage(db, 'imconv000001', 'imepoch00001', imKey, bob, 'msg000000002', 'still here after the upgrade?', 2);

  // A chat room (auto-join) with a share link and a file.
  db.prepare("INSERT INTO conversations (id, type, name, created_by, created_at, auto_join) VALUES ('roomconv0001', 'room', 'MOL Lounge', ?, ?, 1)").run(alice.id, now);
  for (const u of [alice, bob]) db.prepare("INSERT INTO members (conv_id, user_id, joined_at) VALUES ('roomconv0001', ?, ?)").run(u.id, now);
  const roomKey = newEpochKey();
  db.prepare("INSERT INTO epochs (id, conv_id, creator_id, created_at, ord) VALUES ('roomepoch001', 'roomconv0001', ?, ?, 1)").run(alice.id, now);
  for (const u of [alice, bob]) {
    db.prepare("INSERT INTO epoch_keys (epoch_id, user_id, key_version, wrapped) VALUES ('roomepoch001', ?, 1, ?)").run(
      u.id,
      sealEpoch(roomKey, 'roomconv0001', 'roomepoch001', alice.identity, u.identity.boxPk),
    );
  }
  seedMessage(db, 'roomconv0001', 'roomepoch001', roomKey, bob, 'msg000000003', 'lounge chatter', 3);
  db.prepare("INSERT INTO room_links (id, conv_id, created_by, created_at, expires_at) VALUES ('link00000001', 'roomconv0001', ?, ?, ?)").run(alice.id, now, now + 86_400_000);
  db.prepare("INSERT INTO files (id, conv_id, uploader_id, size, created_at, committed) VALUES ('file00000001', 'roomconv0001', ?, 11, ?, 1)").run(bob.id, now);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'files', 'file00000001'), 'ciphertext!');
  db.prepare("INSERT INTO settings (key, value) VALUES ('signup_mode', 'both')").run();
  db.close();
});

afterAll(async () => {
  await built?.app.close();
  built?.ctx.db.close();
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows may hold files briefly */
  }
});

async function login(s: Seed): Promise<string> {
  const { authKey } = deriveFromPassword(s.password, s.salt, KDF, { allowWeak: true });
  const res = await built!.app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-mol': '1' }, payload: { screenName: s.name, authKey: toB64(authKey) } });
  expect(res.statusCode).toBe(200);
  const set = res.headers['set-cookie'];
  return (Array.isArray(set) ? set : [set!]).find((c) => c.startsWith('mol_sid='))!.split(';')[0];
}

const get = async (cookie: string, url: string) => (await built!.app.inject({ method: 'GET', url, headers: { cookie } })).json();

describe('upgrading the v1 production database', () => {
  it('migrates without losing anything and keeps old messages decryptable', async () => {
    built = await buildApp(loadConfig({ dataDir: dir, logLevel: 'silent', webDist: path.join(dir, 'none') }));
    const db = built.ctx.db;
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    const backups = fs.readdirSync(path.join(dir, 'backups'));
    expect(backups.some((f) => f.startsWith('mol-v1-before-v'))).toBe(true);

    const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    expect([count('users'), count('conversations'), count('messages'), count('epoch_keys'), count('room_links'), count('files')]).toEqual([2, 2, 3, 4, 1, 1]);
    expect(db.prepare("SELECT value FROM settings WHERE key = 'signup_mode'").get()).toEqual({ value: 'both' });

    const cookie = await login(bob);
    const convs = (await get(cookie, '/api/conversations')) as { id: string; name: string | null }[];
    expect(convs.map((c) => c.id).sort()).toEqual(['imconv000001', 'roomconv0001']);

    const texts: string[] = [];
    for (const convId of ['imconv000001', 'roomconv0001']) {
      const keys = (await get(cookie, `/api/conversations/${convId}/keys`)) as { epochId: string; wrapped: string }[];
      const msgs = (await get(cookie, `/api/conversations/${convId}/messages`)) as { id: string; epochId: string; senderId: string; nonce: string; ct: string; sig: string }[];
      for (const m of msgs) {
        const k = keys.find((x) => x.epochId === m.epochId)!;
        const key = openEpoch(k.wrapped, convId, m.epochId, bob.identity, alice.identity.signPk);
        const sender = m.senderId === alice.id ? alice : bob;
        const c = decryptMessage({ convId, epochId: m.epochId, msgId: m.id, senderId: m.senderId }, m, key, sender.identity.signPk) as { rich: { runs: { text: string }[] } };
        texts.push(c.rich.runs[0].text);
      }
    }
    expect(texts).toEqual(['hello from v1', 'still here after the upgrade?', 'lounge chatter']);

    const dl = (await get(cookie, '/api/files/file00000001/download')) as { url: string };
    const data = await built.app.inject({ method: 'GET', url: dl.url, headers: { cookie } });
    expect(data.body).toBe('ciphertext!');

    // New features work on the upgraded database.
    expect(await get(cookie, '/api/library')).toEqual([]);
    expect(((await get(await login(alice), '/api/admin/rooms')) as { autoJoin: boolean }[])[0].autoJoin).toBe(true);
  });

  it('handles the live database, which got the library table before versioning existed', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'schema-v1.sql'), 'utf8'));
    MIGRATIONS.find((m) => m.version === 2)!.up(db);
    expect(migrate(db, null)).toMatchObject({ from: 1, to: SCHEMA_VERSION });
    db.close();
  });

  it('does nothing on the next start once it is up to date', async () => {
    await built!.app.close();
    built!.ctx.db.close();
    const before = fs.readdirSync(path.join(dir, 'backups')).length;
    built = await buildApp(loadConfig({ dataDir: dir, logLevel: 'silent', webDist: path.join(dir, 'none') }));
    expect(fs.readdirSync(path.join(dir, 'backups')).length).toBe(before);
    expect((built.ctx.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(3);
  });
});
