// Bachelor Bash network load test: N bot players sign up, connect over WebSockets and play in the
// public lobby of a running MOL server, like real people would.
//
//   ADMIN_SETUP_CODE=xyz node packages/server/dist/server.mjs     (a fresh test server, never production)
//   node scripts/bash-ws-loadtest.mjs --url http://localhost:8080 --admin-code xyz [--players 20] [--seconds 60]
//
// It makes an admin (the first sign-up), opens sign-ups, creates the bot accounts, then reports what the
// players saw: snapshot rate and gaps, bandwidth, and round-trip time. Measure the server's CPU and
// memory alongside it (Task Manager, top, or the App Service metrics).
import WebSocket from 'ws';
import { cryptoReady, deriveFromPassword, makeRecovery, newIdentity, newRecoveryCode, newSalt, wrapIdentity } from '../packages/shared/src/crypto.ts';
import { toB64 } from '../packages/shared/src/b64.ts';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const base = arg('url', 'http://localhost:8080').replace(/\/$/, '');
const players = Number(arg('players', 20));
const seconds = Number(arg('seconds', 60));
const mode = arg('mode', 'ffa.suite.0.0');
const adminCode = arg('admin-code', process.env.ADMIN_SETUP_CODE ?? '');
const KDF = { alg: 'argon2id13', ops: 1, mem: 8 * 1024 * 1024 };
const run = Date.now().toString(36).slice(-4);

async function call(cookie, method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'x-mol': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie?.().find((c) => c.startsWith('mol_sid='));
  return { status: res.status, body: await res.json().catch(() => null), cookie: set ? set.split(';')[0] : cookie };
}

async function signup(name, extra) {
  const identity = newIdentity();
  const salt = newSalt();
  const { authKey, wrapKey } = deriveFromPassword(`pw-${name}`, salt, KDF, { allowWeak: true });
  const r = await call('', 'POST', '/api/auth/signup', {
    screenName: name,
    salt,
    kdf: KDF,
    authKey: toB64(authKey),
    boxPk: toB64(identity.boxPk),
    signPk: toB64(identity.signPk),
    wrappedKeys: wrapIdentity(identity, wrapKey),
    recovery: makeRecovery(identity, newRecoveryCode()),
    ...extra,
  });
  if (r.status !== 200) throw new Error(`sign-up ${name}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.cookie;
}

await cryptoReady();
const admin = await signup(`LoadAdmin${run}`, { adminCode });
await call(admin, 'PUT', '/api/admin/settings', { signupMode: 'open' });
const token = new URL((await call(admin, 'GET', '/api/admin/settings')).body.signupLink).searchParams.get('join');
const cookies = [];
for (let i = 0; i < players; i++) cookies.push(await signup(`Bot${run}x${i + 1}`, { signupToken: token }));
console.log(`Signed up ${players} bot players. Playing ${mode} for ${seconds}s...`);

// Per player: snapshots and bytes from its first snapshot on (not counting sign-on or the lobby countdown).
const stats = cookies.map(() => ({ snaps: 0, bytes: 0, gaps: [], first: 0, last: 0, rtt: [] }));
const sockets = [];
let stop = false;

function bot(i, cookie) {
  const st = stats[i];
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws', { headers: { cookie, origin: base } });
  sockets.push(ws);
  let seq = 0;
  let me = null;
  let ps = [];
  let k = 0;
  let strafe = 1;
  let yaw = Math.random() * 6;
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.t === 'hello') ws.send(JSON.stringify({ t: 'pg-join', game: 'bash', room: 'public', mode }));
    if (msg.t === 'pong' && st.pingAt) st.rtt.push(performance.now() - st.pingAt);
    if (msg.t !== 'pg-snap') return;
    const now = performance.now();
    st.snaps++;
    st.bytes += raw.length;
    if (st.last) st.gaps.push(now - st.last);
    else st.first = now;
    st.last = now;
    me = msg.snap.me;
    ps = msg.snap.ps;
    k = msg.snap.k;
  });
  const timer = setInterval(() => {
    if (stop || ws.readyState !== 1 || !me) return;
    // Aim at the nearest other player; strafe about and fire when close.
    let best = null;
    for (const r of ps) {
      if (r[0] === me.id || r[8] & 256) continue;
      const d = Math.hypot(r[1] / 100 - me.x, r[2] / 100 - me.y);
      if (!best || d < best.d) best = { d, x: r[1] / 100, y: r[2] / 100 };
    }
    if (best) yaw = Math.atan2(best.y - me.y, best.x - me.x) + (Math.random() - 0.5) * 0.2;
    if (Math.random() < 0.05) strafe = -strafe;
    const c = [];
    for (let n = 0; n < 2; n++) c.push({ s: ++seq, mx: strafe, my: best && best.d < 3 ? -0.5 : 1, yaw, pitch: 0, b: best && best.d < 12 ? 1 : 0, w: 0, v: k * 0.05 - 0.1 });
    ws.send(JSON.stringify({ t: 'pg-in', game: 'bash', room: 'public', input: { t: 'cmds', c } }));
  }, 33);
  const ping = setInterval(() => {
    if (ws.readyState !== 1) return;
    st.pingAt = performance.now();
    ws.send(JSON.stringify({ t: 'ping' }));
  }, 1000);
  ws.on('close', () => {
    clearInterval(timer);
    clearInterval(ping);
  });
}

cookies.forEach((c, i) => setTimeout(() => bot(i, c), i * 100));
const t0 = performance.now();
await new Promise((r) => setTimeout(r, seconds * 1000 + players * 100));
stop = true;
const elapsed = (performance.now() - t0) / 1000;
for (const ws of sockets) ws.close(1000);

const all = stats.flatMap((s) => s.gaps).sort((a, b) => a - b);
const rtt = stats.flatMap((s) => s.rtt).sort((a, b) => a - b);
const pct = (arr, p) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0);
const snaps = stats.reduce((n, s) => n + s.snaps, 0);
const bytes = stats.reduce((n, s) => n + s.bytes, 0);
/** Summed seconds each player was actually receiving snapshots. */
const active = stats.reduce((n, s) => n + (s.last > s.first ? (s.last - s.first) / 1000 : 0), 0) || 1;
console.log(`Bachelor Bash network load test: ${players} players over WebSockets, ${mode}, ${seconds}s, ${base}`);
console.log(`Snapshots: ${(snaps / active).toFixed(1)}/s per player while playing (target 20), gap p50 ${pct(all, 0.5).toFixed(1)} ms, p95 ${pct(all, 0.95).toFixed(1)} ms, p99 ${pct(all, 0.99).toFixed(1)} ms, max ${(all[all.length - 1] ?? 0).toFixed(1)} ms`);
console.log(`Bandwidth: ${(bytes / snaps / 1024).toFixed(2)} KB per snapshot, ${(bytes / active / 1024).toFixed(1)} KB/s per player, ${((bytes / active) * players / 1024).toFixed(0)} KB/s total with everyone in`);
console.log(`WebSocket round trip: p50 ${pct(rtt, 0.5).toFixed(1)} ms, p95 ${pct(rtt, 0.95).toFixed(1)} ms`);
process.exit(0);
