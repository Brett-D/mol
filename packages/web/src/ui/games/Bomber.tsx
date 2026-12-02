import './bomber/bomber.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RelayPayload } from '../../state/relay.ts';
import { userName, users } from '../../state/store.ts';
import { activeWin, closeWin } from '../../state/windows.ts';
import { BuddyIcon, isPhone, useWin } from '../components/common.tsx';
import * as S from './bomber/sim.ts';
import { COLOURS, TILE, blockSprite, bombSprite, flameSprite, floorSprite, itemIconUrl, itemSprite, playerSprite } from './bomber/sprites.ts';
import { GONE_MS, Lobby, type MatchRoom, useMatchRoom } from './lobby.tsx';
import type { Match } from './match.ts';

/**
 * Bomber Arena: 2-4 players in a maze of crates, dropping bombs. The host runs the simulation
 * (bomber/sim.ts) and broadcasts snapshots; everyone else sends inputs, predicts their own movement
 * and draws the others slightly in the past, interpolated.
 *
 * Relay messages: 'in' (player → host: t local tick, d direction, b bomb presses, i instance),
 * 'snap' (host → players: see sim.ts Snap), 'sync?' (asks the host for a full state), 'bye' (window closed).
 */

/** Players silent this long are out of the match. */
const OUT_MS = 30_000;
/** Snapshot every 2 ticks (10 Hz), a full state every 2 s. */
const SNAP_EVERY = 2;
const FULL_MS = 2_000;
const KEEPALIVE_MS = 500;
/** Other players are drawn this many ticks (~100 ms) behind the host, interpolated. */
const INTERP_TICKS = 2;
const ARENA_W = S.W * TILE;
const ARENA_H = S.H * TILE;

const KEY_DIRS: Record<string, number> = {
  ArrowUp: 1,
  KeyW: 1,
  ArrowRight: 2,
  KeyD: 2,
  ArrowDown: 3,
  KeyS: 3,
  ArrowLeft: 4,
  KeyA: 4,
};
const BOMB_KEYS = new Set(['Space', 'KeyX']);

const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : lo);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const nameOf = (id: string, mine: boolean) => (mine ? 'You' : userName(id));

interface Pt {
  x: number;
  y: number;
}

class Engine {
  ids: string[];
  me: number;
  readonly host: boolean;
  room: MatchRoom;
  w: S.World;

  /** Held direction keys (latest last), the touch D-pad and bomb presses so far. */
  keys: number[] = [];
  touch = 0;
  presses = 0;

  private timer = 0;
  private tickAt = 0;
  private lastSnapTick = -SNAP_EVERY;
  deathAt: number[] = [];
  private wasAlive: boolean[] = [];
  private anim: { x: number; y: number; at: number }[] = [];
  private frameAt = 0;

  // Host
  private inputs: (S.Input | undefined)[] = [];
  private acks: number[] = [];
  private pendAck: (number | null)[] = [];
  private inst: number[] = [];
  private lastHeard: number[] = [];
  private gone: boolean[] = [];
  private changed = new Set<number>();
  private lastFull = -Infinity;
  private needFull = true;
  private prev: Pt[] = [];
  private finished = false;

  // Players
  synced = false;
  hostLeft = false;
  lastSnapAt: number;
  private lastSnapT = -1;
  private lastSyncAsk = -Infinity;
  private buf: { t: number; p: Pt[] }[] = [];
  private base = 0;
  private baseSet = false;
  private lt = 0;
  private hist = new Map<number, { d: number; x: number; y: number }>();
  pred: S.Player | null = null;
  private off: Pt = { x: 0, y: 0 };
  private sentD = -1;
  private sentB = 0;
  private lastSent = -Infinity;
  private readonly instance = Math.floor(Math.random() * 1e9);

  constructor(match: Match, myId: string, room: MatchRoom) {
    this.room = room;
    this.host = match.host === myId;
    this.ids = match.players.slice(0, 4);
    this.me = this.ids.indexOf(myId);
    this.w = S.newMatch(match.seed, this.ids.length);
    this.lastSnapAt = performance.now();
    this.resetPlayers();
  }

  private resetPlayers(): void {
    const now = performance.now();
    const n = this.ids.length;
    this.inputs = Array.from({ length: n }, () => undefined);
    this.acks = Array(n).fill(0);
    this.pendAck = Array(n).fill(null);
    this.inst = Array(n).fill(-1);
    this.lastHeard = Array(n).fill(now);
    this.gone = Array(n).fill(false);
    this.deathAt = Array(n).fill(-Infinity);
    this.wasAlive = this.w.players.map((p) => p.alive);
    this.prev = this.w.players.map((p) => ({ x: p.x, y: p.y }));
    this.anim = [];
  }

  start(): void {
    this.tickAt = performance.now();
    this.timer = window.setInterval(() => this.pump(), 15);
    if (!this.host) this.askSync(performance.now());
  }

  stop(): void {
    clearInterval(this.timer);
    this.room.send('bye');
  }

  dir(): number {
    return this.touch || this.keys[this.keys.length - 1] || 0;
  }

  bomb(): void {
    this.presses++;
  }

  private pump(): void {
    const now = performance.now();
    let due = Math.floor((now - this.tickAt) / S.TICK_MS);
    if (due > 40) {
      // We were asleep (a hidden tab): skip ahead rather than fast-forward.
      this.tickAt = now - S.TICK_MS;
      due = 1;
    }
    for (; due > 0; due--) {
      this.tickAt += S.TICK_MS;
      if (this.host) this.hostTick(now);
      else this.playerTick(now);
    }
    if (this.host) {
      if (this.w.tick - this.lastSnapTick >= SNAP_EVERY) this.sendSnap(now);
    } else {
      if (!this.synced && now - this.lastSyncAsk > 1500) this.askSync(now);
      if (now - this.lastSnapAt > GONE_MS) this.hostLeft = true;
    }
  }

  /* ---------- Host ---------- */

  private hostTick(now: number): void {
    const w = this.w;
    if (w.tick % 10 === 0) this.checkPresence(now);
    this.prev = w.players.map((p) => ({ x: p.x, y: p.y }));
    if (this.me >= 0) this.inputs[this.me] = { d: this.dir(), b: this.presses };
    this.ids.forEach((_, i) => {
      if (i === this.me) return;
      const a = this.pendAck[i];
      if (a !== null) {
        this.acks[i] = a;
        this.pendAck[i] = null;
      } else this.acks[i]++;
    });
    const round = w.round;
    S.step(w, this.inputs);
    if (w.round !== round) {
      this.changed.clear();
      this.needFull = true;
      this.prev = w.players.map((p) => ({ x: p.x, y: p.y }));
    }
    for (const i of w.chg) this.changed.add(i);
    w.chg = [];
    this.noteDeaths(now);
    if (w.phase === S.PH_DONE && !this.finished) this.finish();
  }

  /** Marks quiet players as away (they stand still) and, after a while, out of the match. */
  private checkPresence(now: number): void {
    this.ids.forEach((id, i) => {
      const p = this.w.players[i];
      if (i === this.me || p.out) return;
      const here = !this.gone[i] && this.room.here.has(id);
      const quiet = now - this.lastHeard[i];
      p.dc = !here && quiet > GONE_MS;
      if (p.dc && quiet > OUT_MS) S.setOut(this.w, i);
    });
  }

  private sendSnap(now: number): void {
    const full = this.needFull || now - this.lastFull >= FULL_MS;
    const s = S.encodeSnap(this.w, full, this.changed, this.acks);
    if (full) {
      this.changed.clear();
      this.lastFull = now;
      this.needFull = false;
    }
    this.lastSnapTick = this.w.tick;
    this.room.send('snap', s as unknown as Record<string, unknown>);
  }

  private finish(): void {
    this.finished = true;
    if (this.room.match?.results) return;
    const ranking = S.ranking(this.w).map((i) => {
      const p = this.w.players[i];
      return { id: this.ids[i], score: `${p.wins} round win${p.wins === 1 ? '' : 's'}${p.out ? ' (left)' : ''}` };
    });
    this.room.finish(ranking, { rounds: this.w.round }).catch(() => setTimeout(() => (this.finished = false), 5000));
  }

  /* ---------- Messages ---------- */

  onMsg(from: string, p: RelayPayload): void {
    const now = performance.now();
    if (this.host) {
      const i = this.ids.indexOf(from);
      if (i < 0 || i === this.me) return;
      this.lastHeard[i] = now;
      this.gone[i] = false;
      if (p.k === 'in') {
        const b = num(p.b, 0, 1e9);
        const inst = num(p.i, 0, 1e9);
        // A freshly opened window starts counting bomb presses again: that's not a press.
        if (inst !== this.inst[i]) {
          this.inst[i] = inst;
          this.w.players[i].bc = b;
        }
        this.inputs[i] = { d: num(p.d, 0, 4), b };
        this.pendAck[i] = num(p.t, 0, 1e9);
      } else if (p.k === 'sync?') this.needFull = true;
      else if (p.k === 'bye') {
        this.gone[i] = true;
        this.lastHeard[i] = now - GONE_MS;
      }
      return;
    }
    if (from !== this.room.match?.host) return;
    this.lastSnapAt = now;
    if (p.k === 'snap') this.onSnap(p as unknown as S.Snap, now);
    else if (p.k === 'bye') this.hostLeft = true;
  }

  private askSync(now: number): void {
    this.lastSyncAsk = now;
    this.room.send('sync?');
  }

  private onSnap(s: S.Snap, now: number): void {
    if (typeof s.t !== 'number' || !Array.isArray(s.p)) return;
    // The host's window was reopened (its match started again): start over with it.
    if (s.t < this.lastSnapT - 100) {
      this.lastSnapT = -1;
      this.synced = false;
      this.buf = [];
    }
    if (s.t <= this.lastSnapT) return;
    const n = Math.max(1, Math.min(4, s.p.length));
    if (n !== this.w.n) {
      // Someone joined after the start (they watch): follow the host's player list.
      this.ids = (this.room.match?.players ?? this.ids).slice(0, n);
      this.me = this.ids.indexOf(this.room.myId);
      this.w = S.newMatch(this.w.seed, n);
      this.synced = false;
      this.resetPlayers();
    }
    const acks = S.applySnap(this.w, s, !this.synced);
    if (!acks) {
      if (now - this.lastSyncAsk > 500) this.askSync(now);
      return;
    }
    if (typeof s.G === 'string') this.synced = true;
    this.lastSnapT = s.t;
    const sample = now - s.t * S.TICK_MS;
    if (!this.baseSet || Math.abs(sample - this.base) > 1000) {
      this.base = sample;
      this.baseSet = true;
      this.buf = [];
    } else this.base += (sample - this.base) * 0.1;
    this.buf.push({ t: s.t, p: this.w.players.map((p) => ({ x: p.x, y: p.y })) });
    if (this.buf.length > 30) this.buf.shift();
    if (this.me >= 0) this.reconcile(acks[this.me] ?? 0);
    this.noteDeaths(now);
  }

  /** Moves our predicted position to where the host says we were, replaying our inputs since then. */
  private reconcile(ack: number): void {
    const w = this.w;
    const mp = w.players[this.me];
    if (w.phase !== S.PH_PLAY || !mp.alive || mp.dc) {
      this.pred = null;
      this.hist.clear();
      this.off = { x: 0, y: 0 };
      return;
    }
    if (!this.pred) {
      this.pred = { ...mp };
      this.hist.clear();
      return;
    }
    this.pred.speed = mp.speed;
    const h = this.hist.get(ack);
    if (h && h.x === mp.x && h.y === mp.y) return;
    const p = { ...mp };
    for (let t = ack + 1; t <= this.lt; t++) {
      const e = this.hist.get(t);
      if (!e) continue;
      S.movePlayer(w, p, e.d);
      e.x = p.x;
      e.y = p.y;
    }
    const dx = this.pred.x - p.x;
    const dy = this.pred.y - p.y;
    if (Math.abs(dx) + Math.abs(dy) > S.SUB * 1.5) this.off = { x: 0, y: 0 };
    else this.off = { x: this.off.x + dx, y: this.off.y + dy };
    this.pred.x = p.x;
    this.pred.y = p.y;
  }

  private playerTick(now: number): void {
    this.lt++;
    const d = this.dir();
    if (this.pred && this.w.phase === S.PH_PLAY) S.movePlayer(this.w, this.pred, d);
    this.hist.set(this.lt, { d, x: this.pred?.x ?? 0, y: this.pred?.y ?? 0 });
    this.hist.delete(this.lt - 100);
    if (this.me < 0) return;
    if (d !== this.sentD || this.presses !== this.sentB || now - this.lastSent >= KEEPALIVE_MS) {
      this.sentD = d;
      this.sentB = this.presses;
      this.lastSent = now;
      this.room.send('in', { t: this.lt, d, b: this.presses, i: this.instance });
    }
  }

  private noteDeaths(now: number): void {
    this.w.players.forEach((p, i) => {
      if (this.wasAlive[i] && !p.alive && !p.out) this.deathAt[i] = now;
      this.wasAlive[i] = p.alive;
    });
  }

  /* ---------- Drawing helpers ---------- */

  /** Where to draw each player now (in units), the way they face and whether they're walking. */
  positions(now: number): (Pt & { face: number; moving: boolean })[] {
    const w = this.w;
    const dt = this.frameAt ? now - this.frameAt : 0;
    this.frameAt = now;
    let pts: Pt[];
    if (this.host) {
      const a = clamp01((now - this.tickAt) / S.TICK_MS);
      pts = w.players.map((p, i) => {
        const q = this.prev[i] ?? p;
        if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > S.SUB * 2) return { x: p.x, y: p.y };
        return { x: q.x + (p.x - q.x) * a, y: q.y + (p.y - q.y) * a };
      });
    } else {
      pts = this.interp(now);
      if (this.pred && this.me >= 0) {
        const k = Math.pow(0.5, dt / 45);
        this.off = { x: this.off.x * k, y: this.off.y * k };
        pts[this.me] = { x: this.pred.x + this.off.x, y: this.pred.y + this.off.y };
      } else if (this.me >= 0) {
        const mp = w.players[this.me];
        pts[this.me] = { x: mp.x, y: mp.y };
      }
    }
    return pts.map((q, i) => {
      const a = (this.anim[i] ??= { x: q.x, y: q.y, at: -Infinity });
      if (Math.abs(a.x - q.x) + Math.abs(a.y - q.y) > 0.5) Object.assign(a, { x: q.x, y: q.y, at: now });
      const face = i === this.me && this.pred ? this.pred.face : (w.players[i]?.face ?? 3);
      return { ...q, face, moving: now - a.at < 120 };
    });
  }

  private interp(now: number): Pt[] {
    const buf = this.buf;
    const last = buf[buf.length - 1];
    if (!last) return this.w.players.map((p) => ({ x: p.x, y: p.y }));
    const rt = (now - this.base) / S.TICK_MS - INTERP_TICKS;
    let a = buf[0];
    let b = buf[0];
    if (rt >= last.t) a = b = last;
    else {
      for (let j = buf.length - 1; j >= 0; j--) {
        if (buf[j].t <= rt) {
          a = buf[j];
          b = buf[j + 1] ?? buf[j];
          break;
        }
      }
    }
    const f = b.t > a.t ? clamp01((rt - a.t) / (b.t - a.t)) : 0;
    return a.p.map((pa, i) => {
      const pb = b.p[i] ?? pa;
      if (Math.abs(pb.x - pa.x) + Math.abs(pb.y - pa.y) > S.SUB * 2) return pb;
      return { x: pa.x + (pb.x - pa.x) * f, y: pa.y + (pb.y - pa.y) * f };
    });
  }

  /** Changes whenever the HUD or banner needs redrawing. */
  hudKey(): string {
    const w = this.w;
    const waiting = !this.host && performance.now() - this.lastSnapAt > 3000;
    const secs = w.phase === S.PH_PLAY ? Math.ceil((S.ROUND_T - w.timer) / S.TICK_HZ) : Math.ceil(w.timer / 4);
    return [
      w.phase,
      w.round,
      secs,
      w.winner,
      this.synced,
      this.hostLeft,
      waiting,
      this.ids.length,
      this.me,
      ...w.players.map((p) => `${+p.alive}${+p.dc}${+p.out}${p.bombs}.${p.range}.${p.speed}.${p.wins}`),
    ].join('|');
  }
}

/* ---------- Rendering ---------- */

function drawArena(g: CanvasRenderingContext2D, k: number, eng: Engine, now: number): void {
  const T = TILE * k;
  const w = eng.w;
  g.imageSmoothingEnabled = false;
  for (let y = 0; y < S.H; y++) {
    for (let x = 0; x < S.W; x++) {
      const i = S.idx(x, y);
      const t = w.tiles[i];
      if (t === S.T_FLOOR) {
        g.drawImage(floorSprite(y > 0 && w.tiles[i - S.W] !== S.T_FLOOR), x * T, y * T, T, T);
        const item = w.items[i];
        if (item) g.drawImage(itemSprite(item), x * T, y * T - (Math.floor(now / 400) % 2) * k, T, T);
      } else g.drawImage(blockSprite(t), x * T, y * T, T, T);
    }
  }
  for (const b of w.bombs) {
    const f = Math.floor(now / (b.fuse < 16 ? 70 : 150)) % 3;
    g.drawImage(bombSprite(f), (b.i % S.W) * T, Math.floor(b.i / S.W) * T, T, T);
  }
  for (let i = 0; i < w.flame.length; i++) {
    const left = w.flame[i];
    if (left <= 0) continue;
    const frame = left > 6 ? Math.floor(now / 60) % 2 : left > 3 ? 1 : 2;
    g.drawImage(flameSprite(w.fbits[i] || S.F_CENTER, frame), (i % S.W) * T, Math.floor(i / S.W) * T, T, T);
  }

  const pos = eng.positions(now);
  const shown: { i: number; x: number; y: number }[] = [];
  const order = pos.map((_, i) => i).sort((a, b) => pos[a].y - pos[b].y);
  for (const i of order) {
    const p = w.players[i];
    const q = pos[i];
    if (!p) continue;
    let flash = false;
    let alpha = p.dc ? 0.55 : 1;
    if (!p.alive) {
      const since = now - (eng.deathAt[i] ?? -Infinity);
      if (p.out || since > 900) continue;
      flash = Math.floor(since / 90) % 2 === 0;
      alpha = 1 - since / 900;
    }
    const frame = p.alive && q.moving ? 1 + (Math.floor(now / 130) % 2) : 0;
    const X = Math.round((q.x / S.SUB) * T - T / 2);
    const Y = Math.round((q.y / S.SUB) * T - T / 2 - 3 * k);
    g.globalAlpha = alpha;
    g.drawImage(playerSprite(i, q.face, frame, flash), X, Y, T, T);
    g.globalAlpha = 1;
    if (p.alive) shown.push({ i, x: X + T / 2, y: Y });
  }

  // Name tags above everyone still in the round.
  const fs = Math.max(9, Math.round(4.5 * k));
  g.font = `bold ${fs}px Tahoma, Verdana, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const { i, x, y } of shown) {
    let label = nameOf(eng.ids[i] ?? '', i === eng.me);
    if (label.length > 12) label = `${label.slice(0, 11)}…`;
    if (w.players[i].dc) label += ' (away)';
    const tw = Math.ceil(g.measureText(label).width + fs * 0.6);
    const th = Math.round(fs * 1.3);
    const bar = Math.max(1, Math.round(k / 2));
    const tx = Math.round(x - tw / 2);
    const ty = Math.max(0, y - th);
    g.fillStyle = 'rgba(12,12,20,0.72)';
    g.fillRect(tx, ty, tw, th);
    g.fillStyle = COLOURS[i].main;
    g.fillRect(tx, ty + th - bar, tw, bar);
    g.fillStyle = '#fff';
    g.fillText(label, x, ty + th / 2);
  }
}

/* ---------- UI ---------- */

interface Banner {
  big: string;
  small?: string;
  count?: boolean;
  close?: boolean;
}

function banner(eng: Engine): Banner | null {
  const w = eng.w;
  const who = (i: number) => (i === eng.me ? 'You' : userName(eng.ids[i] ?? ''));
  if (w.phase === S.PH_DONE) {
    const top = S.ranking(w)[0];
    return { big: top === eng.me ? 'You win the match!' : `${who(top)} wins the match!`, small: 'The results are in the chat.', close: true };
  }
  if (eng.hostLeft) return { big: 'The host left — game over', close: true };
  if (!eng.host && !eng.synced) return { big: 'Connecting…', small: `Waiting for ${userName(eng.room.match?.host ?? '')}` };
  if (w.phase === S.PH_COUNT) {
    const s = Math.max(1, Math.ceil((S.COUNT_T - w.timer) / S.TICK_HZ));
    return { big: String(s), small: `Round ${w.round} · first to ${S.WIN_ROUNDS} wins`, count: true };
  }
  if (w.phase === S.PH_OVER) {
    if (w.winner === -2) return { big: 'Draw!', small: 'Nobody gets the round.' };
    if (w.winner >= 0) return { big: w.winner === eng.me ? 'You win the round!' : `${who(w.winner)} wins the round!` };
    return null;
  }
  if (w.timer < 12) return { big: 'Go!', count: true };
  if (w.timer >= S.ROUND_T && w.timer < S.ROUND_T + 50) return { big: 'Hurry up!', small: 'The arena is closing in.' };
  if (eng.me >= 0 && w.players[eng.me]?.out) return { big: '', small: "You were away too long, so you're out of this match." };
  return null;
}

function Hud({ eng }: { eng: Engine }) {
  const w = eng.w;
  let clock = '';
  let hurry = false;
  if (w.phase === S.PH_PLAY) {
    const left = Math.max(0, Math.ceil((S.ROUND_T - w.timer) / S.TICK_HZ));
    hurry = left === 0;
    clock = hurry ? 'Hurry!' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  } else if (w.phase === S.PH_COUNT) clock = 'Ready';
  return (
    <div class="bomb-hud">
      {eng.ids.map((id, i) => {
        const p = w.players[i];
        if (!p) return null;
        const cls = ['bomb-pl', !p.alive && 'dead', p.dc && 'dc', p.out && 'out', i === eng.me && 'me'].filter(Boolean).join(' ');
        return (
          <div key={id} class={cls} style={`--pc:${COLOURS[i].main}`} title={`${COLOURS[i].name}: ${nameOf(id, i === eng.me)}`}>
            <BuddyIcon user={users.value.get(id)} class="bomb-face" />
            <div class="bomb-pl-info">
              <b class="bomb-name">{nameOf(id, i === eng.me)}</b>
              <span class="bomb-stars" title={`${p.wins} round wins`}>
                {'★'.repeat(Math.min(p.wins, S.WIN_ROUNDS))}
                {'☆'.repeat(Math.max(0, S.WIN_ROUNDS - p.wins))}
                {p.out ? <small> left</small> : p.dc ? <small> away</small> : null}
              </span>
              <span class="bomb-stats">
                <img src={itemIconUrl(S.I_BOMB)} alt="" title="Bombs" />
                {p.bombs}
                <img src={itemIconUrl(S.I_FIRE)} alt="" title="Blast range" />
                {p.range}
                <img src={itemIconUrl(S.I_SPEED)} alt="" title="Speed" />
                {p.speed + 1}
              </span>
            </div>
          </div>
        );
      })}
      <div class={`bomb-clock${hurry ? ' hurry' : ''}`}>
        <small>Round {w.round}</small>
        <span>{clock || '–'}</span>
      </div>
    </div>
  );
}

function TouchPad({ eng }: { eng: Engine }) {
  const dpad = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    if (e.type === 'pointerdown') el.setPointerCapture(e.pointerId);
    else if (!el.hasPointerCapture(e.pointerId)) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) < r.width * 0.12 ? 0 : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 4) : dy > 0 ? 3 : 1;
    eng.touch = d;
    el.dataset.dir = String(d);
  };
  const release = (e: PointerEvent) => {
    eng.touch = 0;
    (e.currentTarget as HTMLElement).dataset.dir = '0';
  };
  return (
    <div class="bomb-pad">
      <div class="bomb-dpad" data-dir="0" onPointerDown={dpad} onPointerMove={dpad} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
        <span class="u">▲</span>
        <span class="r">▶</span>
        <span class="d">▼</span>
        <span class="l">◀</span>
      </div>
      <button
        class="bomb-bombbtn"
        aria-label="Drop a bomb"
        onPointerDown={(e) => {
          e.preventDefault();
          eng.bomb();
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        Bomb
      </button>
    </div>
  );
}

function Game({ eng }: { eng: Engine }) {
  const win = useWin();
  const phone = isPhone();
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ css: 2, k: 2 });
  const [, redraw] = useState(0);

  useEffect(() => {
    eng.start();
    return () => eng.stop();
  }, [eng]);

  useEffect(() => {
    let last = '';
    const t = setInterval(() => {
      const key = eng.hudKey();
      if (key !== last) {
        last = key;
        redraw((n) => n + 1);
      }
    }, 100);
    return () => clearInterval(t);
  }, [eng]);

  // Fit the arena: whole-number scaling on the desktop, the full width on phones.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const f = Math.min(r.width / ARENA_W, r.height / ARENA_H);
      const css = phone || f < 1 ? f : Math.floor(f);
      const k = Math.max(1, Math.min(8, Math.ceil(css * (window.devicePixelRatio || 1))));
      setSize((o) => (o.css === css && o.k === k ? o : { css, k }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone]);

  // 60 fps drawing, paused while the tab is hidden.
  useEffect(() => {
    const g = cv.current?.getContext('2d');
    if (!g) return;
    let raf = 0;
    const frame = () => {
      raf = 0;
      if (document.hidden) return;
      drawArena(g, size.k, eng, performance.now());
      raf = requestAnimationFrame(frame);
    };
    const vis = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [eng, size.k]);

  // Keyboard: only while this is the active window (always on phones).
  useEffect(() => {
    const mine = () => isPhone() || activeWin.value?.id === win.id;
    const down = (e: KeyboardEvent) => {
      if (!mine() || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const d = KEY_DIRS[e.code];
      if (d) {
        e.preventDefault();
        if (!eng.keys.includes(d)) eng.keys = [...eng.keys, d];
      } else if (BOMB_KEYS.has(e.code)) {
        e.preventDefault();
        if (!e.repeat) eng.bomb();
      }
    };
    const up = (e: KeyboardEvent) => {
      const d = KEY_DIRS[e.code];
      if (d) eng.keys = eng.keys.filter((x) => x !== d);
    };
    const release = () => {
      eng.keys = [];
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    const off = activeWin.subscribe(() => {
      if (!mine()) release();
    });
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
      off();
    };
  }, [eng, win.id]);

  const b = banner(eng);
  const waiting = !eng.host && !eng.hostLeft && eng.synced && performance.now() - eng.lastSnapAt > 3000;
  return (
    <div class={`bomb-root${phone ? ' bomb-phone' : ''}`}>
      <Hud eng={eng} />
      <div class="bomb-arena" ref={wrap}>
        <canvas
          ref={cv}
          class="bomb-canvas"
          width={ARENA_W * size.k}
          height={ARENA_H * size.k}
          style={{ width: `${ARENA_W * size.css}px`, height: `${ARENA_H * size.css}px` }}
        />
        {b && (b.big || b.small) && (
          <div class={`bomb-banner${b.count ? ' count' : ''}${b.close ? ' final' : ''}`}>
            {b.big && <b>{b.big}</b>}
            {b.small && <small>{b.small}</small>}
            {b.close && (
              <button class="btn" onClick={() => closeWin(win.id)}>
                Close
              </button>
            )}
          </div>
        )}
        {waiting && <div class="bomb-note">Waiting for {userName(eng.room.match?.host ?? '')}…</div>}
        {eng.me < 0 && <div class="bomb-note">You're watching this match.</div>}
      </div>
      {phone ? <TouchPad eng={eng} /> : <div class="bomb-help">Arrow keys or WASD to move · Space to drop a bomb</div>}
    </div>
  );
}

function HowTo() {
  return (
    <div class="bomb-howto">
      <b>How to play</b>
      <div>Drop bombs to blast crates and other players. Crates can hide power-ups: more bombs, a bigger blast and more speed.</div>
      <div>Last one standing wins the round; the first to win {S.WIN_ROUNDS} rounds takes the match. After two minutes the arena starts closing in!</div>
      <div class="muted">{isPhone() ? 'Use the pad to move and the Bomb button to drop a bomb.' : 'Arrow keys or WASD to move, Space to drop a bomb.'}</div>
    </div>
  );
}

function Finished({ match }: { match: Match }) {
  const win = useWin();
  const ranking = (match.results?.ranking as { id: string; score: string }[] | undefined) ?? [];
  return (
    <div class="pad game-lobby">
      <b>This Bomber Arena match is over.</b>
      <ol>
        {ranking.map((r) => (
          <li key={r.id}>
            {userName(r.id)} <span class="muted">{r.score}</span>
          </li>
        ))}
      </ol>
      <button class="btn" onClick={() => closeWin(win.id)}>
        Close
      </button>
    </div>
  );
}

export default function Bomber() {
  const eng = useRef<Engine | null>(null);
  const room = useMatchRoom((from, p) => eng.current?.onMsg(from, p));
  const m = room.match;
  if (m?.started && !m.cancelled) {
    if (!eng.current) {
      if (m.results) return <Finished match={m} />;
      eng.current = new Engine(m, room.myId, room);
    }
    eng.current.room = room;
    return <Game eng={eng.current} />;
  }
  return (
    <Lobby room={room}>
      <HowTo />
    </Lobby>
  );
}
