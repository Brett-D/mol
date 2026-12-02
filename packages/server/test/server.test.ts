import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type BuiltApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { getSetting } from '../src/db.ts';
import { PUSH_THROTTLE_MS, PushThrottle } from '../src/push.ts';
import { bashModule, performersOn, recordSurvival } from '../src/games/bash/index.ts';
import {
  cryptoReady,
  decryptMessage,
  deriveFromPassword,
  encryptMessage,
  type Identity,
  makeRecovery,
  newEpochKey,
  newIdentity,
  newRecoveryCode,
  newLinkSecret,
  newSalt,
  openEpoch,
  randomId,
  resealEpoch,
  roomLinkProof,
  sealEpoch,
  unwrapIdentity,
  verifyRoomLinkProof,
  wrapIdentity,
} from '@mol/shared/crypto';
import { fromB64, toB64 } from '@mol/shared/b64';
import type { Conversation, ConvState, EpochKeyRow, JoinRequest, Kdf, PublicUser, WireMessage } from '@mol/shared/protocol';

const KDF: Kdf = { alg: 'argon2id13', ops: 1, mem: 8 * 1024 * 1024 };
const SECRET_MARKER = 'PLAINTEXT-CANARY-7f3a';

let built: BuiltApp;
let dataDir: string;
let base: string;

class Client {
  cookie = '';
  id!: string;
  identity!: Identity;
  keyVersion = 1;
  constructor(public name: string) {}

  async req<T = any>(method: string, url: string, body?: unknown, raw?: Buffer): Promise<{ status: number; body: T }> {
    const res = await built.app.inject({
      method: method as 'GET',
      url,
      headers: {
        'x-mol': '1',
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(raw ? { 'content-type': 'application/octet-stream' } : {}),
      },
      ...(raw ? { payload: raw } : body !== undefined ? { payload: body as object } : {}),
    });
    const set = res.headers['set-cookie'];
    if (set) {
      const c = (Array.isArray(set) ? set : [set]).find((s) => s.startsWith('mol_sid='));
      if (c) this.cookie = c.split(';')[0];
    }
    let parsed: unknown = res.body;
    try {
      parsed = res.json();
    } catch {
      /* not json */
    }
    return { status: res.statusCode, body: parsed as T };
  }

  async signup(extra: Record<string, unknown>, password = 'pw-' + this.name) {
    this.identity = newIdentity();
    const salt = newSalt();
    const { authKey, wrapKey } = deriveFromPassword(password, salt, KDF, { allowWeak: true });
    const r = await this.req('POST', '/api/auth/signup', {
      screenName: this.name,
      salt,
      kdf: KDF,
      authKey: toB64(authKey),
      boxPk: toB64(this.identity.boxPk),
      signPk: toB64(this.identity.signPk),
      wrappedKeys: wrapIdentity(this.identity, wrapKey),
      recovery: makeRecovery(this.identity, newRecoveryCode()),
      ...extra,
    });
    if (r.status === 200) this.id = r.body.me.id;
    return r;
  }

  async users(): Promise<PublicUser[]> {
    return (await this.req('GET', '/api/users')).body;
  }

  async keyFor(userId: string): Promise<{ boxPk: Uint8Array; signPk: Uint8Array; keyVersion: number }> {
    const u = (await this.users()).find((x) => x.id === userId)!;
    return { boxPk: fromB64(u.boxPk), signPk: fromB64(u.signPk), keyVersion: u.keyVersion };
  }

  /** Creates a new epoch covering the server's current recipients, like the web client does. */
  async rotate(convId: string): Promise<{ id: string; key: Uint8Array }> {
    const st: ConvState = (await this.req('GET', `/api/conversations/${convId}/state`)).body;
    const key = newEpochKey();
    const id = randomId();
    const wraps = [];
    for (const r of st.recipients) {
      const k = await this.keyFor(r.userId);
      wraps.push({ userId: r.userId, keyVersion: r.keyVersion, wrapped: sealEpoch(key, convId, id, this.identity, k.boxPk) });
    }
    const res = await this.req('POST', `/api/conversations/${convId}/epochs`, { id, wraps });
    expect(res.status).toBe(200);
    return { id, key };
  }

  async send(convId: string, epoch: { id: string; key: Uint8Array }, text: string) {
    const msgId = randomId();
    const wire = encryptMessage({ convId, epochId: epoch.id, msgId, senderId: this.id }, epoch.key, this.identity.signSk, {
      v: 1,
      type: 'text',
      rich: { runs: [{ text }] },
    });
    return this.req('POST', `/api/conversations/${convId}/messages`, { id: msgId, epochId: epoch.id, ...wire });
  }

  async readAll(convId: string): Promise<string[]> {
    const keys: EpochKeyRow[] = (await this.req('GET', `/api/conversations/${convId}/keys`)).body;
    const msgs: WireMessage[] = (await this.req('GET', `/api/conversations/${convId}/messages`)).body;
    const out: string[] = [];
    for (const m of msgs) {
      const row = keys.find((k) => k.epochId === m.epochId);
      if (!row) {
        out.push('<no key>');
        continue;
      }
      const creator = await this.keyFor(row.creatorId);
      const key = openEpoch(row.wrapped, convId, m.epochId, this.identity, creator.signPk);
      const sender = await this.keyFor(m.senderId);
      const c = decryptMessage(
        { convId, epochId: m.epochId, msgId: m.id, senderId: m.senderId },
        m,
        key,
        sender.signPk,
      ) as { rich: { runs: { text: string }[] } };
      out.push(c.rich.runs[0].text);
    }
    return out;
  }
}

async function wrapsFor(member: Client, convId: string, target: Client) {
  const keys: EpochKeyRow[] = (await member.req('GET', `/api/conversations/${convId}/keys`)).body;
  const t = await member.keyFor(target.id);
  const out = [];
  for (const k of keys) {
    try {
      out.push({ epochId: k.epochId, keyVersion: t.keyVersion, wrapped: resealEpoch(k.wrapped, member.identity, t.boxPk) });
    } catch {
      /* placeholder epoch */
    }
  }
  return out;
}

const admin = new Client('Admin Max');
const alice = new Client('Alice');
const bob = new Client('Bob B');
const carol = new Client('Carol');

beforeAll(async () => {
  await cryptoReady();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mol-test-'));
  built = await buildApp(loadConfig({ dataDir, adminSetupCode: 'setup-123', logLevel: 'silent', webDist: path.join(dataDir, 'nope'), presenceGraceMs: 0 }));
  base = await built.app.listen({ port: 0, host: '127.0.0.1' });
});

afterAll(async () => {
  await built?.app.close();
  built?.ctx.db.close();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows may still hold the db file briefly */
  }
});

describe('signup and login', () => {
  it('lets the first admin in with the setup code, then enforces invites', async () => {
    expect((await alice.signup({})).body.error).toBe('invite_required');
    expect((await admin.signup({ adminCode: 'wrong' })).status).toBe(403);
    const r = await admin.signup({ adminCode: 'setup-123' });
    expect(r.status).toBe(200);
    expect(r.body.me.isAdmin).toBe(true);
    expect((await new Client('Sneaky').signup({ adminCode: 'setup-123' })).body.error).toBe('bad_admin_code');

    const inv = await admin.req('POST', '/api/admin/invites', { maxUses: 1, expiresDays: 1 });
    const code = inv.body.code;
    expect((await alice.signup({ invite: code })).status).toBe(200);
    expect((await bob.signup({ invite: code })).body.error).toBe('invite_required');
    expect((await new Client('alice').signup({ invite: (await admin.req('POST', '/api/admin/invites', {})).body.code })).body.error).toBe(
      'name_taken',
    );
  });

  it('supports the open signup link and the closed mode', async () => {
    await admin.req('PUT', '/api/admin/settings', { signupMode: 'both' });
    const token = getSetting(built.ctx.db, 'signup_token')!;
    expect((await bob.signup({ signupToken: 'nope' })).status).toBe(403);
    expect((await bob.signup({ signupToken: token })).status).toBe(200);
    expect((await carol.signup({ signupToken: token })).status).toBe(200);
    await admin.req('PUT', '/api/admin/settings', { signupMode: 'closed' });
    expect((await new Client('Dave').signup({ signupToken: token })).body.error).toBe('signup_closed');
    expect((await alice.req('PUT', '/api/admin/settings', { signupMode: 'open' })).status).toBe(403);
  });

  it('logs in with the derived key without revealing which names exist', async () => {
    const pre = await new Client('x').req('POST', '/api/auth/prelogin', { screenName: 'alice' });
    const fake1 = await new Client('x').req('POST', '/api/auth/prelogin', { screenName: 'nobody' });
    const fake2 = await new Client('x').req('POST', '/api/auth/prelogin', { screenName: 'nobody' });
    expect(fake1.body.salt).toBe(fake2.body.salt);
    expect(Object.keys(fake1.body).sort()).toEqual(Object.keys(pre.body).sort());

    const dev2 = new Client('Alice');
    const { authKey, wrapKey } = deriveFromPassword('pw-Alice', pre.body.salt, pre.body.kdf, { allowWeak: true });
    const bad = await dev2.req('POST', '/api/auth/login', { screenName: 'ALICE', authKey: toB64(new Uint8Array(32)) });
    expect(bad.status).toBe(401);
    const ok = await dev2.req('POST', '/api/auth/login', { screenName: 'ALICE', authKey: toB64(authKey) });
    expect(ok.status).toBe(200);
    expect(toB64(unwrapIdentity(ok.body.wrappedKeys, wrapKey).signPk)).toBe(toB64(alice.identity.signPk));
  });

  it('rejects state-changing requests without the anti-CSRF header', async () => {
    const res = await built.app.inject({ method: 'PUT', url: '/api/profile', headers: { cookie: alice.cookie }, payload: { profile: { runs: [] } } });
    expect(res.statusCode).toBe(403);
  });
});

describe('encrypted conversations', () => {
  let im: Conversation;

  it('delivers IMs that only members can decrypt, and sees history on a second device', async () => {
    im = (await alice.req('POST', '/api/conversations/im', { userId: bob.id })).body;
    expect((await bob.req('POST', '/api/conversations/im', { userId: alice.id })).body.id).toBe(im.id);
    const ep = await alice.rotate(im.id);
    expect((await alice.send(im.id, ep, `hi bob ${SECRET_MARKER}`)).status).toBe(200);
    const ep2 = await bob.rotate(im.id);
    await bob.send(im.id, ep2, 'hey alice');
    expect(await bob.readAll(im.id)).toEqual([`hi bob ${SECRET_MARKER}`, 'hey alice']);
    expect(await alice.readAll(im.id)).toEqual([`hi bob ${SECRET_MARKER}`, 'hey alice']);
    expect((await carol.req('GET', `/api/conversations/${im.id}/messages`)).status).toBe(404);
  });

  it('refuses an epoch that does not cover exactly the current recipients', async () => {
    const key = newEpochKey();
    const id = randomId();
    const res = await alice.req('POST', `/api/conversations/${im.id}/epochs`, {
      id,
      wraps: [{ userId: alice.id, keyVersion: 1, wrapped: sealEpoch(key, im.id, id, alice.identity, alice.identity.boxPk) }],
    });
    expect(res.body.error).toBe('recipients_changed');
  });

  it('gives invited room members the full history and locks out people who leave', async () => {
    const key = newEpochKey();
    const epochId = randomId();
    const room = (
      await alice.req('POST', '/api/conversations/room', {
        name: 'Friday Night',
        epoch: { id: epochId, wraps: [{ userId: alice.id, keyVersion: 1, wrapped: sealEpoch(key, 'x', epochId, alice.identity, alice.identity.boxPk) }] },
      })
    ).body as Conversation;
    // Epoch keys are bound to the conversation id, so the creator re-keys once the id is known.
    let ep = await alice.rotate(room.id);
    await alice.send(room.id, ep, 'first!');

    const inviteWith = async (inviter: Client, invitee: Client, convId: string) => {
      const keys: EpochKeyRow[] = (await inviter.req('GET', `/api/conversations/${convId}/keys`)).body;
      const target = await inviter.keyFor(invitee.id);
      const wraps = keys
        .filter((k) => {
          try {
            resealEpoch(k.wrapped, inviter.identity, target.boxPk);
            return true;
          } catch {
            return false;
          }
        })
        .map((k) => ({ epochId: k.epochId, keyVersion: target.keyVersion, wrapped: resealEpoch(k.wrapped, inviter.identity, target.boxPk) }));
      return inviter.req('POST', `/api/conversations/${convId}/invite`, { userId: invitee.id, message: 'join us', wraps });
    };

    expect((await inviteWith(alice, bob, room.id)).status).toBe(200);
    expect((await bob.req('GET', '/api/invites')).body[0].name).toBe('Friday Night');
    // Pending invitees are covered by the current epoch, so messages sent before they accept are readable too.
    await alice.send(room.id, ep, 'before bob accepts');
    expect((await bob.req('POST', `/api/conversations/${room.id}/accept`)).status).toBe(200);
    expect(await bob.readAll(room.id)).toEqual(['first!', 'before bob accepts']);

    expect((await inviteWith(bob, carol, room.id)).status).toBe(200);
    await carol.req('POST', `/api/conversations/${room.id}/accept`);
    await bob.send(room.id, ep, 'hi carol');
    expect(await carol.readAll(room.id)).toEqual(['first!', 'before bob accepts', 'hi carol']);

    await carol.req('POST', `/api/conversations/${room.id}/leave`);
    expect((await alice.send(room.id, ep, 'carol could read this')).body.error).toBe('recipients_changed');
    ep = await alice.rotate(room.id);
    expect((await alice.send(room.id, ep, 'after carol left')).status).toBe(200);
    expect((await carol.req('GET', `/api/conversations/${room.id}/messages`)).status).toBe(404);
    expect((await bob.readAll(room.id)).at(-1)).toBe('after carol left');
  });

  it('enforces Block for IMs and hides presence', async () => {
    const ws = await connect(alice);
    await bob.req('PUT', `/api/blocks/${alice.id}`);
    const ep = await alice.rotate(im.id);
    expect((await alice.send(im.id, ep, 'can you hear me')).body.error).toBe('unavailable');
    const bobView = (await bob.users()).find((u) => u.id === alice.id)!;
    expect(bobView.presence.online).toBe(false);
    const carolView = (await carol.users()).find((u) => u.id === alice.id)!;
    expect(carolView.presence.online).toBe(true);
    await bob.req('DELETE', `/api/blocks/${alice.id}`);
    expect((await alice.send(im.id, ep, 'unblocked')).status).toBe(200);
    ws.close();
  });

  it('only allows warning someone who messaged you, once per message, with decay-free stacking', async () => {
    expect((await carol.req('POST', '/api/warn', { userId: alice.id })).body.error).toBe('warn_not_allowed');
    expect((await bob.req('POST', '/api/warn', { userId: alice.id })).body.level).toBe(10);
    expect((await bob.req('POST', '/api/warn', { userId: alice.id })).body.error).toBe('already_warned');
    const ep = await alice.rotate(im.id).catch(() => null);
    const st: ConvState = (await alice.req('GET', `/api/conversations/${im.id}/state`)).body;
    expect(st.latestEpoch).not.toBeNull();
    await alice.send(im.id, ep!, 'sorry');
    expect((await bob.req('POST', '/api/warn', { userId: alice.id, anonymous: true })).body.level).toBe(13);
    expect((await alice.users()).find((u) => u.id === alice.id)!.presence.warning).toBe(13);
  });

  it('pushes messages and typing over the WebSocket', async () => {
    const ws = await connect(bob);
    const got: any[] = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    const aws = await connect(alice);
    aws.send(JSON.stringify({ t: 'typing', convId: im.id, state: 'typing' }));
    const ep = await alice.rotate(im.id);
    await alice.send(im.id, ep, 'live');
    await waitFor(() => got.some((m) => m.t === 'msg') && got.some((m) => m.t === 'typing'));
    expect(got.find((m) => m.t === 'typing')).toMatchObject({ convId: im.id, userId: alice.id, state: 'typing' });
    ws.close();
    aws.close();
  });
});

describe('room share links and auto-join', () => {
  const linkClient = new Client('Dana');
  const eve = new Client('Eve');

  it('lets someone join through a link, verified by a member who holds the secret', async () => {
    await admin.req('PUT', '/api/admin/settings', { signupMode: 'invite' });
    const room: Conversation = (
      await bob.req('POST', '/api/conversations/room', {
        name: 'Link Room',
        epoch: { id: randomId(), wraps: [{ userId: bob.id, keyVersion: 1, wrapped: toB64(new Uint8Array(80)) }] },
      })
    ).body;
    const ep = await bob.rotate(room.id);
    expect((await bob.send(room.id, ep, 'welcome to link room')).status).toBe(200);
    const linkId = randomId();
    const secret = newLinkSecret();
    expect((await bob.req('POST', `/api/conversations/${room.id}/links`, { id: linkId, expiresDays: 7 })).status).toBe(200);

    expect((await new Client('x').req('GET', `/api/room-links/${linkId}`)).body).toEqual({ valid: true, name: 'Link Room' });
    expect((await linkClient.signup({})).body.error).toBe('invite_required');
    expect((await linkClient.signup({ roomLink: linkId })).status).toBe(200);

    const proof = roomLinkProof(secret, linkId, linkClient.id, toB64(linkClient.identity.boxPk), toB64(linkClient.identity.signPk));
    const j = await linkClient.req('POST', `/api/room-links/${linkId}/join`, { proof });
    expect(j.body).toMatchObject({ convId: room.id, status: 'pending' });
    expect((await linkClient.req('GET', '/api/my-joins')).body).toEqual([{ convId: room.id, name: 'Link Room', kind: 'link' }]);

    const reqs: JoinRequest[] = (await bob.req('GET', '/api/join-requests')).body;
    const r = reqs.find((x) => x.userId === linkClient.id)!;
    const u = (await bob.users()).find((x) => x.id === linkClient.id)!;
    expect(verifyRoomLinkProof(r.proof!, secret, r.linkId!, u.id, u.boxPk, u.signPk)).toBe(true);
    expect(verifyRoomLinkProof(r.proof!, newLinkSecret(), r.linkId!, u.id, u.boxPk, u.signPk)).toBe(false);
    expect(verifyRoomLinkProof(r.proof!, secret, r.linkId!, bob.id, u.boxPk, u.signPk)).toBe(false);

    expect((await carol.req('POST', `/api/conversations/${room.id}/admit`, { userId: linkClient.id, wraps: [] })).status).toBe(404);
    const admit = await bob.req('POST', `/api/conversations/${room.id}/admit`, { userId: linkClient.id, wraps: await wrapsFor(bob, room.id, linkClient) });
    expect(admit.status).toBe(200);
    expect(await linkClient.readAll(room.id)).toEqual(['welcome to link room']);

    await bob.req('DELETE', `/api/conversations/${room.id}/links/${linkId}`);
    expect((await new Client('x').req('GET', `/api/room-links/${linkId}`)).body.valid).toBe(false);
  });

  it('queues new sign-ups for auto-join rooms until a member admits them', async () => {
    const rooms = (await admin.req('GET', '/api/admin/rooms')).body as { id: string; name: string }[];
    const lounge = rooms.find((r) => r.name === 'Link Room')!;
    expect((await bob.req('PATCH', `/api/admin/rooms/${lounge.id}`, { autoJoin: true })).status).toBe(403);
    expect((await admin.req('PATCH', `/api/admin/rooms/${lounge.id}`, { autoJoin: true })).status).toBe(200);
    const inv = (await admin.req('POST', '/api/admin/invites', {})).body.code;
    expect((await eve.signup({ invite: inv })).status).toBe(200);
    const reqs: JoinRequest[] = (await linkClient.req('GET', '/api/join-requests')).body;
    expect(reqs.find((r) => r.userId === eve.id)).toMatchObject({ kind: 'auto', convId: lounge.id });
    await linkClient.req('POST', `/api/conversations/${lounge.id}/admit`, { userId: eve.id, wraps: await wrapsFor(linkClient, lounge.id, eve) });
    expect(await eve.readAll(lounge.id)).toEqual(['welcome to link room']);
    expect((await eve.req('GET', '/api/my-joins')).body).toEqual([]);
  });

  it('only lets admins add people to auto-join rooms without a request', async () => {
    const id = randomId();
    const room: Conversation = (
      await admin.req('POST', '/api/conversations/room', {
        name: 'Admin Lounge',
        epoch: { id, wraps: [{ userId: admin.id, keyVersion: 1, wrapped: sealEpoch(newEpochKey(), 'x', id, admin.identity, admin.identity.boxPk) }] },
      })
    ).body;
    const ep = await admin.rotate(room.id);
    expect((await admin.send(room.id, ep, 'lounge hello')).status).toBe(200);
    expect((await admin.req('POST', `/api/conversations/${room.id}/admit`, { userId: eve.id, wraps: await wrapsFor(admin, room.id, eve) })).status).toBe(404);
    await admin.req('PATCH', `/api/admin/rooms/${room.id}`, { autoJoin: true });
    expect((await admin.req('POST', `/api/conversations/${room.id}/admit`, { userId: eve.id, wraps: await wrapsFor(admin, room.id, eve) })).status).toBe(200);
    expect(await eve.readAll(room.id)).toEqual(['lounge hello']);
    expect((await eve.req('POST', `/api/conversations/${room.id}/admit`, { userId: linkClient.id, wraps: [] })).status).toBe(404);
  });
});

describe('sessions and presence privacy', () => {
  it('closes a live connection when its session is signed out elsewhere', async () => {
    const pre = await new Client('x').req('POST', '/api/auth/prelogin', { screenName: 'Alice' });
    const dev2 = new Client('Alice');
    const { authKey } = deriveFromPassword('pw-Alice', pre.body.salt, pre.body.kdf, { allowWeak: true });
    await dev2.req('POST', '/api/auth/login', { screenName: 'Alice', authKey: toB64(authKey), device: 'Second' });
    const ws = await connect(dev2);
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    const sessions = (await alice.req('GET', '/api/sessions')).body as { id: string; device: string }[];
    await alice.req('DELETE', `/api/sessions/${sessions.find((s) => s.device === 'Second')!.id}`);
    expect(await closed).toBe(4001);
  });

  it('never leaks presence to a blocked user through profile updates', async () => {
    const aws = await connect(alice);
    await bob.req('PUT', `/api/blocks/${alice.id}`);
    const bws = await connect(bob);
    const got: any[] = [];
    bws.on('message', (d) => got.push(JSON.parse(String(d))));
    await alice.req('DELETE', '/api/icon');
    await waitFor(() => got.some((m) => m.t === 'user' && m.user.id === alice.id));
    expect(got.find((m) => m.t === 'user' && m.user.id === alice.id).user.presence.online).toBe(false);
    await bob.req('DELETE', `/api/blocks/${alice.id}`);
    aws.close();
    bws.close();
  });
});

describe('shared library', () => {
  const gif = Buffer.from('47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b', 'hex');
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt '), Buffer.alloc(64)]);
  const jpegWithExif = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe1, 0x00, 0x12]),
    Buffer.from('Exif\0\0GPS-SECRET'),
    Buffer.from([0xff, 0xdb, 0x00, 0x04, 0x01, 0x02]),
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]),
  ]);

  it('lets anyone share icons, pictures and sounds that everyone can use', async () => {
    const up = async (c: Client, kind: string, body: Buffer, name = 'x') =>
      c.req('POST', `/api/library?kind=${kind}&name=${encodeURIComponent(name)}`, undefined, body);
    const icon = await up(bob, 'icon', gif, 'Tiny dot');
    expect(icon.status).toBe(200);
    expect(icon.body).toMatchObject({ kind: 'icon', name: 'Tiny dot', mime: 'image/gif', ownerId: bob.id });
    expect((await up(bob, 'sound', wav, 'Ding')).body.mime).toBe('audio/wav');
    expect((await up(bob, 'sound', gif)).body.error).toBe('not_a_sound');
    expect((await up(bob, 'icon', Buffer.from('<svg onload=alert(1)>'))).body.error).toBe('not_an_image');
    expect((await up(bob, 'icon', Buffer.concat([gif, Buffer.alloc(300 * 1024)]))).status).toBe(413);

    const pic = await up(bob, 'picture', jpegWithExif, 'Beach');
    const data = await alice.req('GET', `/api/library/${pic.body.id}/data`);
    expect(data.status).toBe(200);
    expect(String(data.body).includes('GPS-SECRET')).toBe(false);

    const list = (await alice.req('GET', '/api/library?kind=icon')).body;
    expect(list.map((i: { name: string }) => i.name)).toContain('Tiny dot');
    expect((await new Client('anon').req('GET', '/api/library')).status).toBe(401);

    expect((await alice.req('DELETE', `/api/library/${icon.body.id}`)).status).toBe(403);
    expect((await bob.req('DELETE', `/api/library/${icon.body.id}`)).status).toBe(200);
    expect((await admin.req('DELETE', `/api/library/${pic.body.id}`)).status).toBe(200);
    expect((await alice.req('GET', `/api/library/${pic.body.id}/data`)).status).toBe(404);
  });

  it('lets only the owner switch an item between shared and private, with live updates and fallbacks', async () => {
    const pic = await bob.req('POST', '/api/library?kind=picture&name=Lake&shared=0', undefined, jpegWithExif);
    expect((await alice.req('GET', `/api/library/${pic.body.id}/data`)).status).toBe(404);
    const own = await bob.req('GET', `/api/library/${pic.body.id}/data`);
    expect(own.status).toBe(200);
    const privHeaders = await built.app.inject({ method: 'GET', url: `/api/library/${pic.body.id}/data`, headers: { cookie: bob.cookie } });
    expect(privHeaders.headers['cache-control']).toBe('no-store');

    expect((await alice.req('PUT', '/api/library/visibility', { ids: [pic.body.id], shared: true })).status).toBe(403);
    const aws = await connect(alice);
    const got: any[] = [];
    aws.on('message', (d) => got.push(JSON.parse(String(d))));
    const shared = await bob.req('PUT', '/api/library/visibility', { ids: [pic.body.id], shared: true });
    expect(shared.body.changed[0]).toMatchObject({ id: pic.body.id, shared: true });
    await waitFor(() => got.some((m) => m.t === 'library' && m.id === pic.body.id && m.shared));
    const first = await built.app.inject({ method: 'GET', url: `/api/library/${pic.body.id}/data`, headers: { cookie: alice.cookie } });
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    const again = await built.app.inject({
      method: 'GET',
      url: `/api/library/${pic.body.id}/data`,
      headers: { cookie: alice.cookie, 'if-none-match': String(first.headers.etag) },
    });
    expect(again.statusCode).toBe(304);

    // Carol puts it on the shared desktop and Alice picks a shared icon of Bob's as her buddy icon.
    await admin.req('PUT', '/api/admin/wallpaper', { locked: false, cooldownMin: 0 });
    expect((await carol.req('PUT', '/api/wallpaper', { source: `lib:${pic.body.id}`, position: 'fill', color: '#000000' })).status).toBe(200);
    const icon = await bob.req('POST', '/api/library?kind=icon&name=Dot', undefined, gif);
    expect((await alice.req('PUT', '/api/icon', undefined, gif)).status).toBe(200);
    expect((await bob.req('GET', `/api/icons/${alice.id}`)).status).toBe(200);

    const priv = await bob.req('PUT', '/api/library/visibility', { ids: [pic.body.id, icon.body.id], shared: false });
    expect(priv.body.changed).toHaveLength(2);
    await waitFor(() => got.some((m) => m.t === 'library' && m.id === pic.body.id && !m.shared));
    expect((await alice.req('GET', `/api/library/${pic.body.id}/data`)).status).toBe(404);
    expect((await alice.req('GET', '/api/library?kind=picture')).body.map((i: { id: string }) => i.id)).not.toContain(pic.body.id);
    const wall = (await alice.req('GET', '/api/wallpaper')).body;
    expect(wall.current).toMatchObject({ action: 'reverted', changedBy: null });
    expect(wall.current.source).not.toBe(`lib:${pic.body.id}`);
    expect((await bob.req('GET', `/api/icons/${alice.id}`)).status).toBe(404);
    expect((await admin.req('PUT', '/api/library/visibility', { ids: [icon.body.id], shared: true })).status).toBe(200);
    await admin.req('PUT', '/api/admin/wallpaper', { cooldownMin: 5 });
    aws.close();
  });

  it('keeps "only me" items private and skips duplicate uploads', async () => {
    const mine = await alice.req('POST', '/api/library?kind=icon&name=Secret&shared=0&category=Character', undefined, gif);
    expect(mine.body).toMatchObject({ shared: false, category: 'Character' });
    const again = await alice.req('POST', '/api/library?kind=icon&name=Again&shared=0', undefined, gif);
    expect(again.body).toMatchObject({ id: mine.body.id, duplicate: true });
    expect((await alice.req('GET', '/api/library?kind=icon')).body.map((i: { id: string }) => i.id)).toContain(mine.body.id);
    expect((await bob.req('GET', '/api/library?kind=icon')).body.map((i: { id: string }) => i.id)).not.toContain(mine.body.id);
    expect((await bob.req('GET', `/api/library/${mine.body.id}/data`)).status).toBe(404);
    expect((await alice.req('GET', `/api/library/${mine.body.id}/data`)).status).toBe(200);
    // Picking a private icon counts for its owner, but its id never shows up in anyone else's Popular list.
    expect((await alice.req('POST', '/api/icons/pick', { key: `lib:${mine.body.id}` })).status).toBe(200);
    expect((await bob.req('POST', '/api/icons/pick', { key: `lib:${mine.body.id}` })).status).toBe(404);
    expect((await alice.req('GET', '/api/icons/popular')).body).toHaveProperty(`lib:${mine.body.id}`);
    expect((await bob.req('GET', '/api/icons/popular')).body).not.toHaveProperty(`lib:${mine.body.id}`);
    const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40)]);
    expect((await alice.req('POST', '/api/library?kind=sound&name=Welcome&shared=0', undefined, webm)).body.mime).toBe('audio/webm');
  });
});

describe('shared desktop wallpaper', () => {
  const night = { source: 'builtin:night', position: 'fill', color: '#000040' };

  it('broadcasts a change live to everyone and enforces the per-person cooldown', async () => {
    const bws = await connect(bob);
    const got: any[] = [];
    bws.on('message', (d) => got.push(JSON.parse(String(d))));
    const r = await alice.req('PUT', '/api/wallpaper', night);
    expect(r.status).toBe(200);
    expect(r.body.current).toMatchObject({ ...night, changedBy: alice.id, action: 'changed' });
    await waitFor(() => got.some((m) => m.t === 'wallpaper'));
    expect(got.find((m) => m.t === 'wallpaper')).toMatchObject({ by: alice.id, action: 'changed', state: { current: { source: 'builtin:night' } } });
    bws.close();

    const again = await alice.req('PUT', '/api/wallpaper', { ...night, source: 'builtin:dunes' });
    expect(again.status).toBe(429);
    expect(again.body.retryAt).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect((await bob.req('PUT', '/api/wallpaper', { ...night, source: 'builtin:bogus' })).status).toBe(400);
    expect((await bob.req('POST', '/api/wallpaper/undo')).status).toBe(403);
    const undo = await alice.req('POST', '/api/wallpaper/undo');
    expect(undo.body.current).toMatchObject({ source: 'builtin:hills', action: 'undone' });
    expect((await alice.req('POST', '/api/wallpaper/undo')).body.error).toBe('cannot_undo');

    expect((await alice.req('PUT', '/api/admin/wallpaper', { cooldownMin: 0 })).status).toBe(403);
    expect((await admin.req('PUT', '/api/admin/wallpaper', { cooldownMin: 0 })).body.cooldownMin).toBe(0);
    expect((await alice.req('PUT', '/api/wallpaper', { ...night, source: 'builtin:dunes' })).status).toBe(200);
  });

  it('only accepts shared library pictures and keeps a history to restore from', async () => {
    const pic = await bob.req('POST', '/api/library?kind=picture&name=Sunset', undefined, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    const priv = await bob.req('POST', '/api/library?kind=picture&name=Mine&shared=0', undefined, Buffer.from('47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b', 'hex'));
    expect((await carol.req('PUT', '/api/wallpaper', { ...night, source: `lib:${priv.body.id}` })).status).toBe(400);
    expect((await carol.req('PUT', '/api/wallpaper', { ...night, source: `lib:${pic.body.id}`, position: 'tile' })).status).toBe(200);
    const st = (await alice.req('GET', '/api/wallpaper')).body;
    expect(st.history.map((h: { source: string }) => h.source).slice(0, 4)).toEqual([`lib:${pic.body.id}`, 'builtin:dunes', 'builtin:hills', 'builtin:night']);
    const nightEntry = st.history.find((h: { source: string }) => h.source === 'builtin:night');
    const restored = await bob.req('POST', `/api/wallpaper/restore/${nightEntry.id}`);
    expect(restored.body.current).toMatchObject({ source: 'builtin:night', changedBy: bob.id, action: 'restored' });
  });

  it('lets the admin lock it', async () => {
    expect((await admin.req('PUT', '/api/admin/wallpaper', { locked: true })).body.locked).toBe(true);
    expect((await alice.req('PUT', '/api/wallpaper', night)).body.error).toBe('wallpaper_locked');
    expect((await alice.req('POST', '/api/wallpaper/vote')).status).toBe(423);
    expect((await alice.req('GET', '/api/wallpaper')).body.locked).toBe(true);
    const a = await admin.req('PUT', '/api/wallpaper', { ...night, source: 'builtin:ocean' });
    expect(a.body.current).toMatchObject({ source: 'builtin:ocean', action: 'admin' });
    await admin.req('PUT', '/api/admin/wallpaper', { locked: false });
  });

  it('reverts to the previous wallpaper after enough thumbs-down votes', async () => {
    await admin.req('PUT', '/api/admin/wallpaper', { threshold: 2 });
    const sockets = await Promise.all([alice, bob, carol].map(connect));
    const got: any[] = [];
    sockets[2].on('message', (d) => got.push(JSON.parse(String(d))));
    expect((await alice.req('PUT', '/api/wallpaper', { ...night, source: 'builtin:autumn' })).status).toBe(200);
    expect((await alice.req('POST', '/api/wallpaper/vote')).body.error).toBe('own_wallpaper');
    const one = await bob.req('POST', '/api/wallpaper/vote');
    expect(one.body).toMatchObject({ votes: 1, threshold: 2, current: { source: 'builtin:autumn' } });
    expect((await bob.req('POST', '/api/wallpaper/vote')).body.votes).toBe(1);
    const two = await carol.req('POST', '/api/wallpaper/vote');
    expect(two.body.current).toMatchObject({ source: 'builtin:ocean', action: 'reverted', changedBy: null });
    expect(two.body.votes).toBe(0);
    await waitFor(() => got.some((m) => m.t === 'wallpaper' && m.action === 'reverted'));
    for (const s of sockets) s.close();
  });
});

describe('server default sounds', () => {
  const wav = (tag: string) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt '), Buffer.from(tag.padEnd(64, '.'))]);

  it('lets only the admin set defaults, served to everyone with versioned URLs', async () => {
    expect((await bob.req('PUT', '/api/admin/sounds/door-open?name=Creak', undefined, wav('creak'))).status).toBe(403);
    expect((await admin.req('PUT', '/api/admin/sounds/not-a-slot', undefined, wav('x'))).status).toBe(404);
    expect((await admin.req('PUT', '/api/admin/sounds/door-open', undefined, Buffer.from('GIF89a-not-a-sound'))).status).toBe(415);
    const bws = await connect(bob);
    const got: any[] = [];
    bws.on('message', (d) => got.push(JSON.parse(String(d))));
    const r = await admin.req('PUT', '/api/admin/sounds/door-open?name=Creak', undefined, wav('creak'));
    expect(r.body['door-open']).toEqual({ name: 'Creak', version: 1 });
    await waitFor(() => got.some((m) => m.t === 'sound-defaults' && m.defaults['door-open']?.version === 1));
    bws.close();

    expect((await new Client('anon').req('GET', '/api/sounds/defaults')).body['door-open'].name).toBe('Creak');
    const file = await built.app.inject({ method: 'GET', url: '/api/sounds/defaults/door-open?v=1' });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.includes(Buffer.from('creak'))).toBe(true);
    expect(file.headers['cache-control']).toContain('immutable');

    const v2 = await admin.req('PUT', '/api/admin/sounds/door-open?name=Squeak', undefined, wav('squeak'));
    expect(v2.body['door-open'].version).toBe(2);
    const stale = await built.app.inject({ method: 'GET', url: '/api/sounds/defaults/door-open?v=1' });
    expect(stale.headers['cache-control']).toBe('no-cache');
    expect(stale.rawPayload.includes(Buffer.from('squeak'))).toBe(true);

    expect((await admin.req('DELETE', '/api/admin/sounds/door-open')).body['door-open']).toBeUndefined();
    expect((await built.app.inject({ method: 'GET', url: '/api/sounds/defaults/door-open' })).statusCode).toBe(404);
    // After a reset, a new upload must not reuse an old (forever-cached) version number.
    const again = await admin.req('PUT', '/api/admin/sounds/door-open?name=Again', undefined, wav('again'));
    expect(again.body['door-open'].version).toBeGreaterThan(2);
    await admin.req('DELETE', '/api/admin/sounds/door-open');
  });

  it('pins a library sound as a server-owned copy that survives the owner deleting it', async () => {
    const mine = await bob.req('POST', '/api/library?kind=sound&name=Private%20Ding&shared=0', undefined, wav('private'));
    expect((await admin.req('PUT', '/api/admin/sounds/im-receive', { libraryId: mine.body.id })).status).toBe(404);
    const item = await bob.req('POST', '/api/library?kind=sound&name=Bloop', undefined, wav('bloop'));
    const r = await admin.req('PUT', '/api/admin/sounds/im-receive', { libraryId: item.body.id });
    expect(r.body['im-receive'].name).toBe('Bloop');
    const v = r.body['im-receive'].version;
    expect((await bob.req('PUT', '/api/library/visibility', { ids: [item.body.id], shared: false })).status).toBe(200);
    expect((await bob.req('DELETE', `/api/library/${item.body.id}`)).status).toBe(200);
    const file = await built.app.inject({ method: 'GET', url: `/api/sounds/defaults/im-receive?v=${v}` });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.includes(Buffer.from('bloop'))).toBe(true);
    await admin.req('DELETE', '/api/admin/sounds/im-receive');
  });
});

describe('display names', () => {
  it('lets people pick a unique display name, separate from the screen name they sign on with', async () => {
    const bws = await connect(bob);
    const got: any[] = [];
    bws.on('message', (d) => got.push(JSON.parse(String(d))));
    const r = await carol.req('PUT', '/api/me/names', { displayName: 'Carol  the Great ' });
    expect(r.status).toBe(200);
    expect(r.body.me).toMatchObject({ screenName: 'Carol', displayName: 'Carol the Great' });
    await waitFor(() => got.some((m) => m.t === 'user' && m.user.id === carol.id && m.user.displayName === 'Carol the Great'));
    bws.close();
    const seen = (await bob.users()).find((u) => u.id === carol.id)!;
    expect(seen).toMatchObject({ screenName: 'Carol', displayName: 'Carol the Great' });
    expect(seen.boxPk).toBe(toB64(carol.identity.boxPk));

    // One change an hour, unless you're an admin.
    expect((await carol.req('PUT', '/api/me/names', { displayName: 'Carol 2' })).body.error).toBe('name_cooldown');
  });

  it('refuses impersonation, invisible characters and taken names', async () => {
    const tries: [unknown, string][] = [
      ['bobb', 'name_taken'],
      [' carolTHEgreat', 'name_taken'],
      ['Admin Max', 'name_taken'],
      ['\u200b', 'bad_display_name'],
      ['Bo\u200bb', 'bad_display_name'],
      ['x'.repeat(25), 'bad_display_name'],
    ];
    for (const [displayName, error] of tries) {
      expect((await alice.req('PUT', '/api/me/names', { displayName })).body.error).toBe(error);
    }
    const invite = (await admin.req('POST', '/api/admin/invites', {})).body.code;
    expect((await new Client('Carol The Great').signup({ invite })).body.error).toBe('name_taken');
  });

  it('allows formatting the screen name, and admins can reset names and see the history', async () => {
    expect((await alice.req('PUT', '/api/me/names', { screenName: 'Bob B' })).body.error).toBe('format_only');
    const f = await alice.req('PUT', '/api/me/names', { screenName: 'aLiCe' });
    expect(f.body.me).toMatchObject({ screenName: 'aLiCe', displayName: 'aLiCe' });
    expect((await new Client('x').req('POST', '/api/auth/prelogin', { screenName: 'alice' })).status).toBe(200);
    await alice.req('PUT', '/api/me/names', { screenName: 'Alice' }).catch(() => undefined);

    expect((await bob.req('POST', `/api/admin/users/${carol.id}/reset-name`)).status).toBe(403);
    expect((await admin.req('POST', `/api/admin/users/${carol.id}/reset-name`)).status).toBe(200);
    expect((await bob.users()).find((u) => u.id === carol.id)!.displayName).toBe('Carol');
    const hist = (await admin.req('GET', '/api/admin/name-changes')).body as { userId: string; kind: string; newName: string | null }[];
    expect(hist.filter((h) => h.userId === carol.id).map((h) => h.kind)).toEqual(['reset', 'display']);
    expect((await alice.req('GET', '/api/admin/name-changes')).status).toBe(403);
  });
});

describe('presence grace period', () => {
  const offlineFor = (msgs: any[], id: string) => msgs.filter((m) => m.t === 'presence' && m.userId === id && !m.presence.online);

  it('keeps a dropped phone signed on if it reconnects within the grace period', async () => {
    built.ctx.hub.graceMs = 400;
    const watch = await connect(admin);
    const got: any[] = [];
    watch.on('message', (d) => got.push(JSON.parse(String(d))));
    const phone = await connect(bob);
    await waitFor(() => got.some((m) => m.t === 'presence' && m.userId === bob.id && m.presence.online));
    phone.terminate();
    await waitFor(() => got.some((m) => m.t === 'presence' && m.userId === bob.id && m.presence.idleSince));
    const back = await connect(bob);
    await new Promise((r) => setTimeout(r, 600));
    expect(offlineFor(got, bob.id)).toEqual([]);
    expect(built.ctx.hub.isOnline(bob.id)).toBe(true);

    // Pushes still go out while the phone is away: they use the real connection state.
    back.terminate();
    await waitFor(() => !built.ctx.hub.isConnected(bob.id));
    expect(built.ctx.hub.isOnline(bob.id)).toBe(true);
    expect(built.ctx.hub.isActive(bob.id)).toBe(false);

    // ...and once the grace period runs out, buddies see the sign-off.
    await waitFor(() => offlineFor(got, bob.id).length === 1, 2000);
    expect(built.ctx.hub.isOnline(bob.id)).toBe(false);
    watch.close();
  });

  it('signs off right away on a real Sign Off', async () => {
    built.ctx.hub.graceMs = 60_000;
    const watch = await connect(admin);
    const got: any[] = [];
    watch.on('message', (d) => got.push(JSON.parse(String(d))));
    const c = await connect(bob);
    await waitFor(() => got.some((m) => m.t === 'presence' && m.userId === bob.id && m.presence.online));
    c.close(1000);
    await waitFor(() => offlineFor(got, bob.id).length === 1);
    watch.close();
    built.ctx.hub.graceMs = 0;
  });
});

describe('live game relay', () => {
  it('forwards encrypted game traffic to the other members only, without storing it', async () => {
    const im: Conversation = (await admin.req('POST', '/api/conversations/im', { userId: carol.id })).body;
    const before = (built.ctx.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
    const [aws, cws, bws] = await Promise.all([connect(admin), connect(carol), connect(bob)]);
    const carolGot: any[] = [];
    const bobGot: any[] = [];
    cws.on('message', (d) => carolGot.push(JSON.parse(String(d))));
    bws.on('message', (d) => bobGot.push(JSON.parse(String(d))));
    const frame = (i: number) => JSON.stringify({ t: 'relay', convId: im.id, id: `relay-${i}-abcdef`, epochId: 'ep', nonce: 'n', ct: 'c'.repeat(40), sig: 's' });
    aws.send(frame(0));
    await waitFor(() => carolGot.some((m) => m.t === 'relay'));
    expect(carolGot.find((m) => m.t === 'relay')).toMatchObject({ convId: im.id, senderId: admin.id, id: 'relay-0-abcdef' });
    // Bob isn't in this conversation, and nothing was stored.
    bws.send(JSON.stringify({ t: 'relay', convId: im.id, id: 'relay-bob-abcdef', epochId: 'ep', nonce: 'n', ct: 'c', sig: 's' }));
    await new Promise((r) => setTimeout(r, 100));
    expect(bobGot.some((m) => m.t === 'relay')).toBe(false);
    expect(carolGot.some((m) => m.t === 'relay' && m.senderId === bob.id)).toBe(false);
    expect((built.ctx.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(before);
    // A flood is cut off at the burst limit.
    for (let i = 1; i <= 200; i++) aws.send(frame(i));
    await new Promise((r) => setTimeout(r, 300));
    const n = carolGot.filter((m) => m.t === 'relay').length;
    expect(n).toBeGreaterThan(50);
    expect(n).toBeLessThan(120);
    for (const s of [aws, cws, bws]) s.close();
  });
});

describe('public game lobbies', () => {
  it('runs a server-side game: join, countdown, ticks with snapshots, input, results and summaries', async () => {
    const lobbies = built.ctx.lobbies;
    lobbies.register({
      id: 'test-count',
      tickHz: 50,
      snapEvery: 2,
      minPlayers: 2,
      maxPlayers: 4,
      countdownSec: 0.1,
      joinInProgress: false,
      maxRoundSec: 10,
      modes: ['first-to-3'],
      create: (ctx, players) => {
        const score = new Map(players.map((p) => [p.id, 0]));
        let ticks = 0;
        return {
          join: () => false,
          leave: (id) => void score.delete(id),
          input: (id, input) => {
            const add = (input as { add?: unknown })?.add;
            if (typeof add === 'number' && score.has(id)) score.set(id, score.get(id)! + Math.min(1, add));
          },
          tick: () => void ticks++,
          snapshot: () => ({ ticks, score: Object.fromEntries(score), seed: ctx.seed, mode: ctx.mode }),
          results: () => {
            const done = [...score].find(([, s]) => s >= 3);
            return done ? [...score].sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ id, score: `${s}`, value: s })) : null;
          },
        };
      },
    });
    const watcher = await connect(carol);
    const seen: any[] = [];
    watcher.on('message', (d) => seen.push(JSON.parse(String(d))));
    const [a, b] = await Promise.all([connect(admin), connect(bob)]);
    const got: any[] = [];
    a.on('message', (d) => got.push(JSON.parse(String(d))));
    a.send(JSON.stringify({ t: 'pg-join', game: 'nope' }));
    await waitFor(() => got.some((m) => m.t === 'pg-error' && m.code === 'no_such_game' && m.game === 'nope' && m.room === 'public'));
    a.send(JSON.stringify({ t: 'pg-join', game: 'test-count' }));
    await waitFor(() => got.some((m) => m.t === 'pg-lobby' && m.lobby.members.length === 1 && m.lobby.phase === 'waiting'));
    await waitFor(() => seen.some((m) => m.t === 'pg-summary' && m.games.some((g: any) => g.game === 'test-count' && g.members === 1)));
    b.send(JSON.stringify({ t: 'pg-join', game: 'test-count' }));
    await waitFor(() => got.some((m) => m.t === 'pg-lobby' && m.lobby.phase === 'countdown'));
    await waitFor(() => got.some((m) => m.t === 'pg-lobby' && m.lobby.phase === 'playing' && m.lobby.playing.length === 2));
    await waitFor(() => got.some((m) => m.t === 'pg-snap' && m.game === 'test-count' && m.snap.ticks > 2));
    const cdSeed = got.find((m) => m.t === 'pg-lobby' && m.lobby.phase === 'countdown').lobby.seed;
    expect(got.find((m) => m.t === 'pg-snap').snap.seed).toBe(cdSeed);
    for (let i = 0; i < 3; i++) a.send(JSON.stringify({ t: 'pg-in', game: 'test-count', input: { add: 99 } }));
    await waitFor(() => got.some((m) => m.t === 'pg-lobby' && m.lobby.phase === 'results'));
    const res = got.find((m) => m.t === 'pg-lobby' && m.lobby.phase === 'results').lobby.results;
    expect(res[0]).toEqual({ id: admin.id, score: '3', value: 3 });
    const board = (await bob.req('GET', '/api/games/test-count/leaderboard?mode=first-to-3&period=day')).body;
    expect(board[0]).toMatchObject({ userId: admin.id, best: '3', value: 3, wins: 1, rounds: 1 });
    expect(board[1]).toMatchObject({ userId: bob.id, wins: 0, rounds: 1 });
    expect((await bob.req('GET', '/api/games/test-count/leaderboard?mode=first-to-3&period=year')).status).toBe(400);
    // A draw (shared first place) is nobody's win.
    const { saveResults, leaderboard } = await import('../src/games/scores.ts');
    saveResults(built.ctx.db)({ game: 'draw-test', mode: 'm', room: 'public', round: 1, ranking: [{ id: admin.id, score: 'Draw', place: 1 }, { id: bob.id, score: 'Draw', place: 1 }] });
    saveResults(built.ctx.db)({ game: 'draw-test', mode: 'm', room: 'chat-room', round: 2, ranking: [{ id: admin.id, score: 'Win' }] });
    expect(leaderboard(built.ctx.db, 'draw-test', 'm', 'day').map((r) => [r.wins, r.rounds])).toEqual([[0, 1], [0, 1]]);
    expect(got.filter((m) => m.t === 'pg-snap').every((m) => m.snap.mode === 'first-to-3')).toBe(true);

    // A second tab with the same lobby open: closing that one doesn't take the player out.
    const a2 = await connect(admin);
    a2.send(JSON.stringify({ t: 'pg-join', game: 'test-count' }));
    await new Promise((r) => setTimeout(r, 150));
    a2.send(JSON.stringify({ t: 'pg-leave', game: 'test-count' }));
    await new Promise((r) => setTimeout(r, 150));
    expect(lobbies.lobby('test-count')?.members.has(admin.id)).toBe(true);
    a2.send(JSON.stringify({ t: 'pg-join', game: 'test-count' }));
    await new Promise((r) => setTimeout(r, 150));
    a2.close(1000);
    await new Promise((r) => setTimeout(r, 150));
    expect(lobbies.lobby('test-count')?.members.has(admin.id)).toBe(true);

    // Joining another public game moves the account; its other connections are told.
    const b2 = await connect(bob);
    const b2got: any[] = [];
    b2.on('message', (d) => b2got.push(JSON.parse(String(d))));
    b.send(JSON.stringify({ t: 'pg-join', game: 'ski-open' }));
    await waitFor(() => b2got.some((m) => m.t === 'pg-left' && m.game === 'test-count' && m.room === 'public'));
    expect(lobbies.lobby('test-count')?.members.has(bob.id)).toBe(false);
    b.send(JSON.stringify({ t: 'pg-leave', game: 'ski-open' }));
    b2.close(1000);

    // Closing the last connection leaves the lobby; an empty lobby goes away.
    b.close(1000);
    await waitFor(() => lobbies.lobby('test-count')?.members.size === 1);
    a.close(1000);
    await waitFor(() => !lobbies.lobby('test-count'));
    await waitFor(() => seen.findLast((m) => m.t === 'pg-summary')?.games.length === 0);
    watcher.close();
  });
});

describe('buddy icon picks', () => {
  it('counts different people first and validates keys', async () => {
    expect((await alice.req('POST', '/api/icons/pick', { key: 'b:cat' })).status).toBe(200);
    await alice.req('POST', '/api/icons/pick', { key: 'b:cat' });
    await alice.req('POST', '/api/icons/pick', { key: 'b:dog' });
    await bob.req('POST', '/api/icons/pick', { key: 'b:dog' });
    expect((await bob.req('POST', '/api/icons/pick', { key: '../etc' })).status).toBe(400);
    // Library keys must be real items the person can see.
    expect((await bob.req('POST', '/api/icons/pick', { key: 'lib:made-up-id' })).status).toBe(404);
    const pop = (await carol.req('GET', '/api/icons/popular')).body;
    expect(pop['b:dog']).toBeGreaterThan(pop['b:cat']);
    expect(Math.floor(pop['b:cat'])).toBe(1);
  });
});

describe('GIF search (GIPHY proxy)', () => {
  it('is off without a key; proxies search with caching, rating and the media host check', async () => {
    expect((await alice.req('GET', '/api/gifs/config')).body).toEqual({ search: false });
    expect((await alice.req('GET', '/api/gifs/search?q=cat')).status).toBe(404);

    const http = await import('node:http');
    const hits: URL[] = [];
    const fake = http.createServer((req, res) => {
      const u = new URL(req.url!, 'http://x');
      hits.push(u);
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          data: [
            {
              id: 'abc',
              title: 'Cat GIF',
              // Shaped like GIPHY's messaging bundle: no "downsized"; the original is small enough to send.
              images: {
                original: { url: 'https://media2.giphy.com/media/abc/giphy.gif', width: '320', height: '240', size: '900000' },
                fixed_width: { url: 'https://media2.giphy.com/media/abc/200w.gif', width: '200', height: '150', size: '1200000' },
                fixed_width_small: { url: 'https://media2.giphy.com/media/abc/100w.gif', width: '100', height: '75', size: '200000' },
                fixed_height_small: { url: 'https://media2.giphy.com/media/abc/100.gif', width: '133', height: '100', size: '70000' },
              },
            },
          ],
          pagination: { total_count: 500, count: 1, offset: Number(u.searchParams.get('offset')) },
        }),
      );
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const cfg = built.ctx.cfg;
    cfg.giphyApiKey = 'test-key';
    cfg.giphyApiBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
    try {
      expect((await alice.req('GET', '/api/gifs/config')).body).toEqual({ search: true });
      const r = await alice.req('GET', '/api/gifs/search?q=%20Funny%20%20CAT%20');
      expect(r.status).toBe(200);
      expect(r.body.items[0]).toMatchObject({ id: 'abc', title: 'Cat GIF', w: 320, h: 240 });
      expect(r.body.items[0].full).toBe(`/api/gifs/media?u=${encodeURIComponent('https://media2.giphy.com/media/abc/giphy.gif')}`);
      expect(r.body.items[0].preview).toBe(`/api/gifs/media?u=${encodeURIComponent('https://media2.giphy.com/media/abc/100.gif')}`);
      expect(r.body.next).toBe(1);
      expect(hits[0].pathname).toBe('/v1/gifs/search');
      expect(hits[0].searchParams.get('q')).toBe('funny cat');
      expect(hits[0].searchParams.get('rating')).toBe('pg-13');
      expect(hits[0].searchParams.get('api_key')).toBe('test-key');
      // Same normalized query: served from the cache, and the key never reaches the client.
      expect((await bob.req('GET', '/api/gifs/search?q=funny cat')).body.items).toHaveLength(1);
      expect(hits).toHaveLength(1);
      expect(JSON.stringify(r.body)).not.toContain('test-key');

      // Admins pick the rating and can turn search off.
      expect((await alice.req('PUT', '/api/admin/settings', { gifRating: 'g' })).status).toBe(403);
      expect((await admin.req('PUT', '/api/admin/settings', { gifRating: 'g' })).status).toBe(200);
      await alice.req('GET', '/api/gifs/trending');
      expect(hits.at(-1)!.pathname).toBe('/v1/gifs/trending');
      expect(hits.at(-1)!.searchParams.get('rating')).toBe('g');
      expect((await admin.req('GET', '/api/admin/settings')).body).toMatchObject({ gifSearch: true, gifSearchAvailable: true, gifRating: 'g' });

      // Media comes only from GIPHY's CDN.
      for (const u of ['http://media2.giphy.com/x.gif', 'https://evil.com/x.gif', 'https://media.giphy.com.evil.com/x.gif', 'https://127.0.0.1/x']) {
        expect((await alice.req('GET', `/api/gifs/media?u=${encodeURIComponent(u)}`)).status).toBe(400);
      }

      expect((await admin.req('PUT', '/api/admin/settings', { gifSearch: false })).status).toBe(200);
      expect((await alice.req('GET', '/api/gifs/config')).body).toEqual({ search: false });
      expect((await alice.req('GET', '/api/gifs/search?q=dog')).status).toBe(404);
      await admin.req('PUT', '/api/admin/settings', { gifSearch: true, gifRating: 'pg-13' });
    } finally {
      cfg.giphyApiKey = null;
      fake.close();
    }
  });
});

describe('files, admin and storage', () => {
  it('stores encrypted file blocks for members only', async () => {
    const im: Conversation = (await alice.req('POST', '/api/conversations/im', { userId: bob.id })).body;
    const f = await alice.req('POST', '/api/files', { convId: im.id, size: 10 });
    expect(f.body.upload.kind).toBe('local');
    const data = Buffer.from('ciphertext-bytes');
    expect((await alice.req('PUT', `${f.body.upload.url}/0`, undefined, data)).status).toBe(200);
    expect((await bob.req('PUT', `${f.body.upload.url}/1`, undefined, data)).status).toBe(404);
    expect((await alice.req('POST', `/api/files/${f.body.fileId}/commit`, { blocks: 1 })).body.size).toBe(data.length);
    const dl = await bob.req('GET', `/api/files/${f.body.fileId}/download`);
    expect((await bob.req('GET', dl.body.url)).body).toBe('ciphertext-bytes');
    expect((await carol.req('GET', dl.body.url)).status).toBe(404);
    expect((await alice.req('POST', '/api/files', { convId: im.id, size: 5 * 1024 ** 3 })).status).toBe(413);
  });

  it('resets a password with brand-new keys via an admin link', async () => {
    const r = await admin.req('POST', `/api/admin/users/${carol.id}/reset`);
    const token = new URL(r.body.link).searchParams.get('reset')!;
    const fresh = new Client('Carol');
    expect((await fresh.req('GET', `/api/auth/reset/${token}`)).body.screenName).toBe('Carol');
    const id = newIdentity();
    const salt = newSalt();
    const { authKey, wrapKey } = deriveFromPassword('new-pw', salt, KDF, { allowWeak: true });
    const res = await fresh.req('POST', '/api/auth/reset/finish', {
      resetToken: token,
      salt,
      kdf: KDF,
      authKey: toB64(authKey),
      boxPk: toB64(id.boxPk),
      signPk: toB64(id.signPk),
      wrappedKeys: wrapIdentity(id, wrapKey),
      recovery: makeRecovery(id, newRecoveryCode()),
    });
    expect(res.body.me.keyVersion).toBe(2);
    expect((await carol.req('GET', '/api/me')).status).toBe(401);
    expect((await fresh.req('GET', `/api/auth/reset/${token}`)).status).toBe(404);
  });

  it('never stores message plaintext', async () => {
    const dbFile = fs.readFileSync(path.join(dataDir, 'mol.db'));
    expect(dbFile.includes(Buffer.from(SECRET_MARKER))).toBe(false);
    expect(dbFile.includes(Buffer.from('first!'))).toBe(false);
  });

  it('pushes to people whose MOL is closed or hidden, not to people looking at it', async () => {
    const im: Conversation = (await admin.req('POST', '/api/conversations/im', { userId: bob.id })).body;
    const sent: { ids: string[]; convId?: string }[] = [];
    const real = built.ctx.push.notify;
    built.ctx.push.notify = async (ids, p) => void sent.push({ ids, convId: p.convId });
    try {
      const bws = await connect(bob);
      const ep = await admin.rotate(im.id);
      expect((await admin.send(im.id, ep, 'seen live')).status).toBe(200);
      expect(sent.at(-1)!.ids).toEqual([]);
      bws.send(JSON.stringify({ t: 'visible', visible: false }));
      await waitFor(() => !built.ctx.hub.isActive(bob.id));
      expect((await admin.send(im.id, ep, 'tab hidden')).status).toBe(200);
      expect(sent.at(-1)).toEqual({ ids: [bob.id], convId: im.id });
      bws.close();
    } finally {
      built.ctx.push.notify = real;
    }
    expect((await bob.req('POST', '/api/push/test')).body).toEqual({ sent: 0 });
  });
  it('sends one notification per conversation burst', () => {
    const t = new PushThrottle();
    expect(t.allow('u', 'c', 1000)).toBe(true);
    expect(t.allow('u', 'c', 5000)).toBe(false);
    expect(t.allow('u', 'other', 5000)).toBe(true);
    expect(t.allow('u', 'c', 1000 + PUSH_THROTTLE_MS)).toBe(true);
  });

  it('only accepts push subscriptions from real push services', async () => {    const keys = { p256dh: 'x', auth: 'y' };
    for (const endpoint of ['https://169.254.169.254/latest', 'https://localhost/push', 'https://fcm.googleapis.com.evil.example/x', 'http://fcm.googleapis.com/x']) {
      expect((await alice.req('POST', '/api/push/subscribe', { endpoint, keys })).body.error).toBe('bad_push_endpoint');
    }
    expect((await alice.req('POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status).toBe(200);
    await alice.req('POST', '/api/push/unsubscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
  });

  it('reports admin stats only to admins', async () => {
    expect((await alice.req('GET', '/api/admin/stats')).status).toBe(403);
    const s = await admin.req('GET', '/api/admin/stats');
    expect(s.body.users).toBe(6);
    expect(s.body.messages).toBeGreaterThan(5);
  });
});

describe('Bachelor Bash', () => {
  it('lets only admins switch the showroom performers off, and everyone can read it', async () => {
    expect((await alice.req('GET', '/api/bash/settings')).body).toEqual({ performers: true });
    expect((await alice.req('PUT', '/api/bash/settings', { performers: false })).status).toBe(403);
    expect((await admin.req('PUT', '/api/bash/settings', { performers: false })).body).toEqual({ performers: false });
    expect((await alice.req('GET', '/api/bash/settings')).body).toEqual({ performers: false });
    // New rounds pick the switch up.
    const off = bashModule.create({ seed: 1, mode: 'ffa.suite.10.25', room: 'public', emit: () => {} }, []);
    off.join({ id: 'u', name: 'U' });
    expect((off.snapshot('u') as { pf: unknown[] }).pf).toHaveLength(0);
    await admin.req('PUT', '/api/bash/settings', { performers: true });
    expect(performersOn(built.ctx.db)).toBe(true);
  });

  it('runs as a public game and records the best Survival wave per map and head count', async () => {
    const inst = bashModule.create({ seed: 3, mode: 'survival.rooftop.hard', room: 'public', emit: () => {} }, [
      { id: 'p1', name: 'Max' },
      { id: 'p2', name: 'Bob' },
    ]);
    expect(bashModule.modes).toContain('survival.rooftop.hard');
    inst.input('p1', { t: 'cmds', c: [{ s: 1, mx: 0, my: 1, yaw: 0, pitch: 0, b: 0, w: 0, v: 0 }] });
    inst.input('p2', { evil: true });
    // Nobody defends the Bachelor, so the mobs win eventually.
    let res = null;
    for (let i = 0; i < 20 * 60 * 10 && !res; i++) {
      inst.tick();
      res = inst.results();
    }
    expect(res?.map((r) => r.id).sort()).toEqual(['p1', 'p2']);
    const board = (await alice.req('GET', '/api/bash/leaderboard')).body.board;
    expect(board.rooftop['2'].wave).toBeGreaterThanOrEqual(1);
    expect(board.rooftop['2'].names.sort()).toEqual(['Bob', 'Max']);
    expect(recordSurvival(built.ctx.db, { map: 'rooftop', wave: 1, players: 2, names: ['x'] })).toBe(false);
    expect((await new Client('nobody').req('GET', '/api/bash/leaderboard')).status).toBe(401);
  });
});

function connect(c: Client): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: c.cookie, origin: base } });
    ws.once('message', () => resolve(ws));
    ws.once('error', reject);
  });
}

async function waitFor(fn: () => boolean, ms = 3000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}
