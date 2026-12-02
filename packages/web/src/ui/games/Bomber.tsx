import './bomber/bomber.css';
import * as S from '@mol/shared/bomber';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RelayPayload } from '../../state/relay.ts';
import { userName, users } from '../../state/store.ts';
import { closeWin } from '../../state/windows.ts';
import { BuddyIcon, isPhone, useWin } from '../components/common.tsx';
import { Pad, Stats, TouchPad, useFrames, usePadKeys } from './bomber/controls.tsx';
import { drawWorld } from './bomber/draw.ts';
import { Follower, Looks, type Pos, type Pt } from './bomber/follow.ts';
import { COLOURS, TILE } from './bomber/sprites.ts';
import { GONE_MS, Lobby, type MatchRoom, useMatchRoom } from './lobby.tsx';
import type { Match } from './match.ts';

/**
 * Bomber Arena: 2-4 players in a maze of crates, dropping bombs. The host runs the simulation
 * (@mol/shared/bomber) and broadcasts snapshots; everyone else sends inputs, predicts their own
 * movement and draws the others slightly in the past, interpolated (bomber/follow.ts).
 *
 * Relay messages: 'in' (player → host: t local tick, d direction, b bomb presses, i instance),
 * 'snap' (host → players: see Snap in the sim), 'sync?' (asks the host for a full state), 'bye' (window closed).
 */

/** Players silent this long are out of the match. */
const OUT_MS = 30_000;
/** Snapshot every 2 ticks (10 Hz), a full state every 2 s. */
const SNAP_EVERY = 2;
const FULL_MS = 2_000;
const ARENA_W = S.W * TILE;
const ARENA_H = S.H * TILE;

const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : lo);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const nameOf = (id: string, mine: boolean) => (mine ? 'You' : userName(id));

class Engine {
  ids: string[];
  readonly host: boolean;
  room: MatchRoom;
  readonly pad = new Pad();

  private timer = 0;
  private tickAt = 0;
  private lastSnapTick = -SNAP_EVERY;

  // Host
  private hw: S.World;
  private hme: number;
  private looks = new Looks();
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
  private f: Follower | null = null;
  hostLeft = false;
  private lastSyncAsk = -Infinity;
  private readonly instance = Math.floor(Math.random() * 1e9);

  constructor(match: Match, myId: string, room: MatchRoom) {
    this.room = room;
    this.host = match.host === myId;
    this.ids = match.players.slice(0, 4);
    this.hme = this.ids.indexOf(myId);
    this.hw = S.newMatch(match.seed, this.ids.length);
    if (!this.host) this.f = new Follower(this.hw, this.hme, performance.now());
    this.resetPlayers();
  }

  get w(): S.World {
    return this.f ? this.f.w : this.hw;
  }

  get me(): number {
    return this.f ? this.f.me : this.hme;
  }

  get synced(): boolean {
    return this.f ? this.f.synced : true;
  }

  get lastSnapAt(): number {
    return this.f ? this.f.lastSnapAt : performance.now();
  }

  get deathAt(): number[] {
    return this.f ? this.f.looks.deathAt : this.looks.deathAt;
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
    this.prev = this.hw.players.map((p) => ({ x: p.x, y: p.y }));
    this.looks.reset(this.hw);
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
      if (this.hw.tick - this.lastSnapTick >= SNAP_EVERY) this.sendSnap(now);
    } else {
      if (!this.synced && now - this.lastSyncAsk > 1500) this.askSync(now);
      if (now - this.lastSnapAt > GONE_MS) this.hostLeft = true;
    }
  }

  /* ---------- Host ---------- */

  private hostTick(now: number): void {
    const w = this.hw;
    if (w.tick % 10 === 0) this.checkPresence(now);
    this.prev = w.players.map((p) => ({ x: p.x, y: p.y }));
    if (this.hme >= 0) this.inputs[this.hme] = { d: this.pad.dir(), b: this.pad.presses };
    this.ids.forEach((_, i) => {
      if (i === this.hme) return;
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
    this.looks.note(w, now);
    if (w.phase === S.PH_DONE && !this.finished) this.finish();
  }

  /** Marks quiet players as away (they stand still) and, after a while, out of the match. */
  private checkPresence(now: number): void {
    this.ids.forEach((id, i) => {
      const p = this.hw.players[i];
      if (i === this.hme || p.out) return;
      const here = !this.gone[i] && this.room.here.has(id);
      const quiet = now - this.lastHeard[i];
      p.dc = !here && quiet > GONE_MS;
      if (p.dc && quiet > OUT_MS) S.setOut(this.hw, i);
    });
  }

  private sendSnap(now: number): void {
    const full = this.needFull || now - this.lastFull >= FULL_MS;
    const s = S.encodeSnap(this.hw, full, this.changed, this.acks);
    if (full) {
      this.changed.clear();
      this.lastFull = now;
      this.needFull = false;
    }
    this.lastSnapTick = this.hw.tick;
    this.room.send('snap', s as unknown as Record<string, unknown>);
  }

  private finish(): void {
    this.finished = true;
    if (this.room.match?.results) return;
    const ranking = S.ranking(this.hw).map((i) => {
      const p = this.hw.players[i];
      return { id: this.ids[i], score: `${p.wins} round win${p.wins === 1 ? '' : 's'}${p.out ? ' (left)' : ''}` };
    });
    this.room.finish(ranking, { rounds: this.hw.round }).catch(() => setTimeout(() => (this.finished = false), 5000));
  }

  /* ---------- Messages ---------- */

  onMsg(from: string, p: RelayPayload): void {
    const now = performance.now();
    if (this.host) {
      const i = this.ids.indexOf(from);
      if (i < 0 || i === this.hme) return;
      this.lastHeard[i] = now;
      this.gone[i] = false;
      if (p.k === 'in') {
        const b = num(p.b, 0, 1e9);
        const inst = num(p.i, 0, 1e9);
        // A freshly opened window starts counting bomb presses again: that's not a press.
        if (inst !== this.inst[i]) {
          this.inst[i] = inst;
          this.hw.players[i].bc = b;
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
    const f = this.f;
    if (!f || from !== this.room.match?.host) return;
    f.lastSnapAt = now;
    if (p.k === 'snap') this.onSnap(f, p as unknown as S.Snap, now);
    else if (p.k === 'bye') this.hostLeft = true;
  }

  private askSync(now: number): void {
    this.lastSyncAsk = now;
    this.room.send('sync?');
  }

  private onSnap(f: Follower, s: S.Snap, now: number): void {
    if (!Array.isArray(s.p)) return;
    const n = Math.max(1, Math.min(4, s.p.length));
    if (n !== f.w.n) {
      // Someone joined after the start (they watch): follow the host's player list.
      this.ids = (this.room.match?.players ?? this.ids).slice(0, n);
      f.reset(S.newMatch(f.w.seed, n), this.ids.indexOf(this.room.myId));
    }
    if (f.apply(s, now) === 'need-full' && now - this.lastSyncAsk > 500) this.askSync(now);
  }

  private playerTick(now: number): void {
    const f = this.f!;
    const d = this.pad.dir();
    const t = f.tick(d);
    if (f.me >= 0 && f.shouldSend(d, this.pad.presses, now)) this.room.send('in', { t, d, b: this.pad.presses, i: this.instance });
  }

  /** Where to draw each player now. */
  positions(now: number): Pos[] {
    if (this.f) return this.f.positions(now);
    const a = clamp01((now - this.tickAt) / S.TICK_MS);
    const pts = this.hw.players.map((p, i) => {
      const q = this.prev[i] ?? p;
      if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > S.SUB * 2) return { x: p.x, y: p.y };
      return { x: q.x + (p.x - q.x) * a, y: q.y + (p.y - q.y) * a };
    });
    return this.looks.dress(pts, this.hw, now, () => 0);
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
              <Stats p={p} />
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
  useFrames(
    (now) => {
      const g = cv.current?.getContext('2d');
      if (!g) return;
      drawWorld(
        g,
        eng.w,
        {
          k: size.k,
          camX: 0,
          camY: 0,
          vw: ARENA_W * size.k,
          vh: ARENA_H * size.k,
          pos: eng.positions(now),
          deathAt: eng.deathAt,
          me: eng.me,
          label: (i) => nameOf(eng.ids[i] ?? '', i === eng.me),
        },
        now,
      );
    },
    [eng, size.k],
  );

  usePadKeys(eng.pad, win.id);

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
      {phone ? <TouchPad pad={eng.pad} /> : <div class="bomb-help">Arrow keys or WASD to move · Space to drop a bomb</div>}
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
