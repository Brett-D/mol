/**
 * Bomber Royale load test: 20 bots play full rounds and we measure what the server pays per tick.
 *
 *   npx tsx scripts/loadtest-bomber.mjs                 module only: tick + snapshot cost, snapshot sizes
 *   npx tsx scripts/loadtest-bomber.mjs --rounds 10     more rounds (different seeds)
 *   npx tsx scripts/loadtest-bomber.mjs --server        a real server (buildApp) with 20 WebSocket clients, one round (~4 min)
 *
 * Options: --players N (default 20), --rounds N (default 5; module mode), --seed N.
 * The target for the B1 plan (1 vCPU): well under 5 ms per tick, snapshots under ~6 KB.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? Number(args[i + 1]) : def;
};
const PLAYERS = opt('players', 20);
const ROUNDS = opt('rounds', 5);
const SEED = opt('seed', 20261202);
const SERVER = args.includes('--server');

const S = await import('@mol/shared/bomber');
const { mulberry32 } = S;

/** Tiles a bomb's blast would cover (it stops at pillars, walls and the first crate). */
function cross(w, i, range) {
  const out = [i];
  const x0 = i % w.W;
  const y0 = Math.floor(i / w.W);
  for (let d = 1; d <= 4; d++) {
    const [dx, dy] = S.DIRS[d];
    for (let k = 1; k <= range; k++) {
      const x = x0 + dx * k;
      const y = y0 + dy * k;
      const t = w.tiles[y * w.W + x];
      if (t === undefined || t === S.T_PILLAR || t === S.T_WALL) break;
      out.push(y * w.W + x);
      if (t === S.T_SOFT) break;
    }
  }
  return out;
}

/** 0 safe, 1 will burn (bomb blast zones, closing tiles), 2 burning now. */
function threats(w) {
  const danger = new Uint8Array(w.W * w.H);
  for (const b of w.bombs) for (const i of cross(w, b.i, b.range)) danger[i] = 1;
  for (const i of S.closingTiles(w)) danger[i] = 1;
  for (let i = 0; i < danger.length; i++) if (w.flame[i] > 0) danger[i] = 2;
  return danger;
}

/** The first step towards the nearest tile that's safe (and not in `extra`), within `depth` steps. */
function escape(w, from, danger, extra, depth) {
  const seen = new Map([[from, -1]]);
  let layer = [from];
  for (let k = 0; k <= depth && layer.length; k++) {
    const next = [];
    for (const i of layer) {
      if (!danger[i] && !extra.has(i)) {
        let s = i;
        while (seen.get(s) !== from && seen.get(s) !== -1) s = seen.get(s);
        return s;
      }
      const x = i % w.W;
      const y = Math.floor(i / w.W);
      for (let d = 1; d <= 4; d++) {
        const nx = x + S.DIRS[d][0];
        const ny = y + S.DIRS[d][1];
        const j = ny * w.W + nx;
        if (seen.has(j) || !S.passable(w, nx, ny) || danger[j] === 2) continue;
        seen.set(j, i);
        next.push(j);
      }
    }
    layer = next;
  }
  return -1;
}

/**
 * A bot that plays a bit like a person: it runs from blasts, drops bombs next to crates and other
 * players (only when it can get away), and wanders otherwise. It reads the authoritative world (this
 * is a test harness) and sends inputs the way the web client does: on change, plus a keepalive.
 */
class Bot {
  constructor(rng) {
    this.rng = rng;
    this.t = 0;
    this.d = 0;
    this.b = 0;
    this.next = -1;
    this.sentD = -1;
    this.sentB = -1;
    this.lastSent = -1e9;
  }

  think(w, me, danger) {
    const p = w.players[me];
    if (!p?.alive || w.phase !== S.PH_PLAY) {
      this.d = 0;
      this.next = -1;
      return;
    }
    const r = this.rng;
    const cur = S.standIdx(w, p);
    const cx = S.centre(cur % w.W);
    const cy = S.centre(Math.floor(cur / w.W));
    const centred = Math.abs(p.x - cx) <= 8 && Math.abs(p.y - cy) <= 8;
    const blocked = this.next >= 0 && this.next !== cur && (!S.passable(w, this.next % w.W, Math.floor(this.next / w.W)) || danger[this.next] === 2);
    if (this.next < 0 || blocked || (this.next === cur && centred)) {
      this.next = cur;
      if (danger[cur]) {
        const out = escape(w, cur, danger, new Set(), 8);
        if (out >= 0) this.next = out;
      } else {
        const mine = w.bombs.filter((b) => b.owner === me).length;
        const near = [1, 2, 3, 4].some((d) => w.tiles[cur + S.DIRS[d][0] + S.DIRS[d][1] * w.W] === S.T_SOFT);
        const foe = w.players.some((q, j) => j !== me && q.alive && Math.abs(q.x - p.x) + Math.abs(q.y - p.y) <= 2 * S.SUB && (S.tileOf(q.x) === S.tileOf(p.x) || S.tileOf(q.y) === S.tileOf(p.y)));
        if (mine < p.bombs && (near || foe) && r() < 0.6) {
          const out = escape(w, cur, danger, new Set(cross(w, cur, p.range)), 6);
          if (out >= 0) {
            this.b++;
            this.next = out;
          }
        }
        if (this.next === cur && r() < 0.85) {
          const opts = [1, 2, 3, 4]
            .map((d) => [d, cur + S.DIRS[d][0] + S.DIRS[d][1] * w.W])
            .filter(([d, j]) => S.passable(w, (cur % w.W) + S.DIRS[d][0], Math.floor(cur / w.W) + S.DIRS[d][1]) && !danger[j]);
          const same = opts.find(([d]) => d === this.d);
          const pick = same && r() < 0.7 ? same : opts[Math.floor(r() * opts.length)];
          if (pick) this.next = pick[1];
        }
      }
    }
    const tx = S.centre(this.next % w.W);
    const ty = S.centre(Math.floor(this.next / w.W));
    const dx = tx - p.x;
    const dy = ty - p.y;
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) this.d = 0;
    else if (Math.abs(dx) >= Math.abs(dy)) this.d = dx > 0 ? 2 : 4;
    else this.d = dy > 0 ? 3 : 1;
  }

  /** One 50 ms tick; returns the input to send, or null. */
  input() {
    this.t++;
    if (this.d === this.sentD && this.b === this.sentB && this.t - this.lastSent < 10) return null;
    this.sentD = this.d;
    this.sentB = this.b;
    this.lastSent = this.t;
    return { t: this.t, d: this.d, b: this.b };
  }
}

/** Every bot thinks about the current world, then says what it's pressing. */
function botInputs(w, bots) {
  const danger = threats(w);
  return bots.map((bot, i) => {
    bot.think(w, i, danger);
    return bot.input();
  });
}

const ids = (n) => Array.from({ length: n }, (_, i) => ({ id: `u${String(i).padStart(2, '0')}${'x'.repeat(19)}`, name: `Bot ${i + 1}` }));

function stats(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const pick = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
  return { n: s.length, avg: s.reduce((a, b) => a + b, 0) / (s.length || 1), p50: pick(0.5), p99: pick(0.99), max: s[s.length - 1] ?? 0 };
}
const ms = (v) => `${v.toFixed(3)} ms`;
const kb = (v) => `${(v / 1024).toFixed(2)} KB`;
const mmss = (ticks) => {
  const s = Math.round(ticks / 20);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

async function moduleMode() {
  const { bomberRoyale } = await import('../packages/server/src/games/bomber/royale.ts');
  console.log(`Bomber Royale load test (module only): ${PLAYERS} bots, ${ROUNDS} rounds, ${bomberRoyale.tickHz} Hz, snapshot every ${bomberRoyale.snapEvery} ticks`);
  const tick = [];
  const tickSnap = [];
  const sizes = [];
  const full = [];
  const delta = [];
  let events = 0;
  let eventBytes = 0;
  let totalTicks = 0;
  for (let r = 0; r < ROUNDS; r++) {
    const seed = (SEED + r * 7919) % 0x7fffffff || 1;
    const players = ids(PLAYERS);
    const inst = bomberRoyale.create(
      {
        seed,
        mode: 'royale',
        room: 'public',
        emit: (e) => {
          events++;
          eventBytes += JSON.stringify({ t: 'pg-event', game: 'bomber-royale', room: 'public', event: e }).length;
        },
      },
      players,
    );
    const rng = mulberry32(seed);
    const bots = players.map(() => new Bot(rng));
    let n = 0;
    let res = null;
    while (!res && n < bomberRoyale.maxRoundSec * bomberRoyale.tickHz) {
      // Inputs arrive as JSON, as they would over the WebSocket.
      botInputs(inst.w, bots).forEach((inp, i) => {
        if (inp) inst.input(players[i].id, JSON.parse(JSON.stringify(inp)));
      });
      const t0 = performance.now();
      inst.tick();
      const t1 = performance.now();
      n++;
      if (n % bomberRoyale.snapEvery === 0) {
        // What the lobby does: one snapshot object for everyone, serialized once.
        const snap = inst.snapshot(players[0].id);
        const data = JSON.stringify({ t: 'pg-snap', game: 'bomber-royale', room: 'public', tick: n, snap });
        const t2 = performance.now();
        tickSnap.push(t2 - t0);
        sizes.push(data.length);
        (snap.G ? full : delta).push(data.length);
      } else tickSnap.push(t1 - t0);
      tick.push(t1 - t0);
      res = inst.results();
    }
    totalTicks += n;
    const top = res?.[0];
    console.log(`  round ${r + 1} (seed ${seed}): ${mmss(n)} (${n} ticks) · ${top ? `${top.id.slice(0, 3)} ${top.score}` : 'no result (time limit)'}`);
  }
  const t = stats(tick);
  const ts = stats(tickSnap);
  const sz = stats(sizes);
  console.log('');
  console.log(`tick only        avg ${ms(t.avg)}  p50 ${ms(t.p50)}  p99 ${ms(t.p99)}  max ${ms(t.max)}  (${t.n} ticks)`);
  console.log(`tick + snapshot  avg ${ms(ts.avg)}  p50 ${ms(ts.p50)}  p99 ${ms(ts.p99)}  max ${ms(ts.max)}  (budget at 20 Hz: 50 ms)`);
  console.log(`snapshot JSON    avg ${kb(sz.avg)}  p50 ${kb(sz.p50)}  p99 ${kb(sz.p99)}  max ${kb(sz.max)}  (${sz.n} snapshots)`);
  console.log(`  full (grid)    avg ${kb(stats(full).avg)}  max ${kb(stats(full).max)}  · delta avg ${kb(stats(delta).avg)}  max ${kb(stats(delta).max)}`);
  const perSec = (sz.avg * 20) / 2;
  console.log(`per client       ~${kb(perSec)}/s down (+ ${((events / totalTicks) * 20).toFixed(2)} events/s, ${kb((eventBytes / totalTicks) * 20)}/s)`);
  console.log(`whole lobby      ~${kb(perSec * PLAYERS)}/s for ${PLAYERS} players`);
}

async function serverMode() {
  const { default: WebSocket } = await import('ws');
  const { buildApp } = await import('../packages/server/src/app.ts');
  const { loadConfig } = await import('../packages/server/src/config.ts');
  const { getSetting } = await import('../packages/server/src/db.ts');
  const crypto = await import('@mol/shared/crypto');
  const { toB64 } = await import('@mol/shared/b64');
  await crypto.cryptoReady();

  const dataDir = path.join(root, '.loadtest-bomber-data');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const built = await buildApp(loadConfig({ dataDir, adminSetupCode: 'loadtest-setup', logLevel: 'silent', webDist: path.join(dataDir, 'nope'), presenceGraceMs: 0 }));
  const base = await built.app.listen({ port: 0, host: '127.0.0.1' });
  const KDF = { alg: 'argon2id13', ops: 1, mem: 8 * 1024 * 1024 };

  async function signup(name, extra) {
    const identity = crypto.newIdentity();
    const salt = crypto.newSalt();
    const { authKey, wrapKey } = crypto.deriveFromPassword(`pw-${name}`, salt, KDF, { allowWeak: true });
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      headers: { 'x-mol': '1' },
      payload: {
        screenName: name,
        salt,
        kdf: KDF,
        authKey: toB64(authKey),
        boxPk: toB64(identity.boxPk),
        signPk: toB64(identity.signPk),
        wrappedKeys: crypto.wrapIdentity(identity, wrapKey),
        recovery: crypto.makeRecovery(identity, crypto.newRecoveryCode()),
        ...extra,
      },
    });
    if (res.statusCode !== 200) throw new Error(`signup ${name}: ${res.statusCode} ${res.body}`);
    const set = [res.headers['set-cookie']].flat().find((s) => s?.startsWith('mol_sid='));
    return { id: res.json().me.id, name, cookie: set.split(';')[0] };
  }

  console.log(`Bomber Royale load test (real server): ${PLAYERS} WebSocket clients, one round`);
  const admin = await signup('Load Admin', { adminCode: 'loadtest-setup' });
  await built.app.inject({ method: 'PUT', url: '/api/admin/settings', headers: { 'x-mol': '1', cookie: admin.cookie }, payload: { signupMode: 'both' } });
  const token = getSetting(built.ctx.db, 'signup_token');
  const users = [admin];
  for (let i = 1; i < PLAYERS; i++) users.push(await signup(`Bomb Bot ${i}`, { signupToken: token }));

  const sizes = [];
  let phase = 'waiting';
  let results = null;
  const conns = await Promise.all(
    users.map(
      (u) =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { cookie: u.cookie, origin: base } });
          ws.once('message', () => resolve(ws));
          ws.once('error', reject);
        }),
    ),
  );
  conns.forEach((ws, i) =>
    ws.on('message', (data) => {
      const s = String(data);
      if (!s.startsWith('{"t":"pg-')) return;
      const m = JSON.parse(s);
      if (m.t === 'pg-snap' && i === 0) sizes.push(s.length);
      if (m.t === 'pg-lobby' && i === 0) {
        phase = m.lobby.phase;
        if (m.lobby.results) results = m.lobby.results;
      }
    }),
  );
  for (const ws of conns) ws.send(JSON.stringify({ t: 'pg-join', game: 'bomber-royale' }));
  const until = async (fn, maxMs) => {
    const start = Date.now();
    while (!fn()) {
      if (Date.now() - start > maxMs) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  await until(() => phase === 'playing', 30_000);

  // Time each lobby step (tick + snapshot + sending to everyone).
  const lobby = built.ctx.lobbies.lobby('bomber-royale');
  const step = lobby.step.bind(lobby);
  const steps = [];
  lobby.step = () => {
    const t0 = performance.now();
    step();
    steps.push(performance.now() - t0);
  };
  const rng = mulberry32(SEED);
  const bots = lobby.inst.ids.map(() => new Bot(rng));
  // The bots read the server's world (indexed like its players), but their inputs go over the WebSockets.
  const inst = lobby.inst;
  const order = inst.ids.map((id) => users.findIndex((u) => u.id === id));
  const timer = setInterval(() => {
    botInputs(inst.w, bots).forEach((inp, i) => {
      if (inp) conns[order[i]].send(JSON.stringify({ t: 'pg-in', game: 'bomber-royale', input: inp }));
    });
  }, 50);
  const cpu0 = process.cpuUsage();
  const wall0 = performance.now();
  let lastLog = wall0;
  await until(() => {
    if (performance.now() - lastLog > 30_000) {
      lastLog = performance.now();
      console.log(`  ${Math.round((lastLog - wall0) / 1000)} s: ${steps.length} ticks, ${sizes.length} snapshots`);
    }
    return phase === 'results';
  }, 330_000);
  const cpu = process.cpuUsage(cpu0);
  const wall = performance.now() - wall0;
  clearInterval(timer);

  const st = stats(steps);
  const sz = stats(sizes);
  console.log('');
  console.log(`round            ${(wall / 1000).toFixed(0)} s, ${steps.length} ticks · winner: ${results?.[0] ? `${users.find((u) => u.id === results[0].id)?.name} (${results[0].score})` : '-'}`);
  console.log(`lobby step       avg ${ms(st.avg)}  p50 ${ms(st.p50)}  p99 ${ms(st.p99)}  max ${ms(st.max)}  (tick + snapshot + send to ${PLAYERS})`);
  const worst = steps.indexOf(st.max);
  console.log(`  slowest step   #${worst + 1} of ${steps.length}${worst === steps.length - 1 ? ' (the last one: the round ends and the results are saved)' : worst < 3 ? ' (one of the first: warm-up)' : ''}; without it max ${ms(Math.max(...steps.filter((_, i) => i !== worst)))}`);
  console.log(`snapshot JSON    avg ${kb(sz.avg)}  p99 ${kb(sz.p99)}  max ${kb(sz.max)}`);
  console.log(`process CPU      ${(((cpu.user + cpu.system) / 1000 / wall) * 100).toFixed(1)}% of one core (server + the ${PLAYERS} test clients in the same process)`);

  for (const ws of conns) ws.close(1000);
  await built.app.close();
  built.ctx.db.close();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows may still hold the db file briefly */
  }
}

await (SERVER ? serverMode() : moduleMode());
process.exit(0);
