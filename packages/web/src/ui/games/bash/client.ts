// Bachelor Bash networking on the client: a link to the server (or the in-page loopback), client-side
// prediction with server reconciliation, and interpolation of everyone else.
import {
  BashGame,
  type ClientMsg,
  type Cmd,
  CMD_DT,
  emptyFx,
  type GameEvent,
  type GameMap,
  getMap,
  type MatchConfig,
  movePlayer,
  type PlayerState,
  type RosterEntry,
  type ScoreRow,
  type Snapshot,
  TICK_DT,
} from '@mol/shared/bash';

/** How the client talks to a game: the in-page loopback today, the public-games framework after PR #2. */
export interface Link {
  send(msg: ClientMsg): void;
  close(): void;
}

export type LinkPhase = { phase: 'playing' } | { phase: 'results'; until: number; rows: { id: string; score: string }[]; winner: string };

/**
 * Offline practice: runs the real server simulation in this page with bots, so the game works without
 * a network (and before the public lobby exists).
 */
export class LocalServer implements Link {
  game: BashGame;
  private timer: ReturnType<typeof setInterval> | null = null;
  private round = 0;
  readonly userId = 'me';

  constructor(
    private cfg: MatchConfig,
    private bots: number,
    private name: string,
    private onSnap: (s: Snapshot) => void,
    private onPhase: (p: LinkPhase) => void,
    private botSkill = 0.5,
  ) {
    this.game = this.newGame();
  }

  private newGame(): BashGame {
    const g = new BashGame(this.cfg, (Date.now() + this.round++ * 7919) >>> 0, [{ id: this.userId, name: this.name }]);
    for (let i = 0; i < this.bots; i++) g.addBot(this.botSkill);
    return g;
  }

  start(): void {
    let results: LinkPhase | null = null;
    // Catch-up scheduling: some timers (Windows, background tabs) fire late, so run however many
    // ticks the clock says are due instead of trusting the interval.
    let next = performance.now();
    const step = () => {
      if (results && results.phase === 'results') {
        if (Date.now() < results.until) return;
        results = null;
        this.game = this.newGame();
        this.onPhase({ phase: 'playing' });
      }
      this.game.tick();
      this.onSnap(this.game.snapshot(this.userId));
      const res = this.game.results();
      if (res) {
        const names = new Map(this.game.roster().map((r) => [r.id, r.name]));
        results = {
          phase: 'results',
          until: Date.now() + 8000,
          rows: res.map((r) => ({ id: names.get(this.game.pidOf(r.id) ?? -1) ?? r.id, score: r.score })),
          winner: this.game.world.surv ? `The Bachelor got dragged home early! You reached wave ${this.game.world.surv.wave}.` : this.game.world.winner,
        };
        this.onPhase(results);
      }
    };
    this.timer = setInterval(() => {
      const now = performance.now();
      if (now - next > 1000) next = now;
      for (let n = 0; now >= next && n < 5; n++) {
        step();
        next += TICK_DT * 1000;
      }
    }, 10);
  }

  send(msg: ClientMsg): void {
    this.game.input(this.userId, msg);
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export interface Interp {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const INTERP_DELAY = 0.1;

export class BashClient {
  readonly map: GameMap;
  roster = new Map<number, RosterEntry>();
  scores = new Map<number, ScoreRow>();
  snaps: Snapshot[] = [];
  latest: Snapshot | null = null;
  me: PlayerState | null = null;
  yaw = 0;
  pitch = 0;
  private pending: Cmd[] = [];
  private outbox: Cmd[] = [];
  private seq = 0;
  private acc = 0;
  private offset = 0;
  private synced = false;
  private lastFlush = 0;
  /** Visual smoothing of prediction corrections. */
  errX = 0;
  errY = 0;
  onEvent?: (e: GameEvent, s: Snapshot) => void;

  constructor(
    readonly cfg: MatchConfig,
    private link: Link,
  ) {
    this.map = getMap(cfg.map);
  }

  get you(): number {
    return this.me?.id ?? -1;
  }

  serverNow(): number {
    return performance.now() / 1000 + this.offset;
  }

  renderTime(): number {
    return this.serverNow() - INTERP_DELAY;
  }

  onSnap(s: Snapshot): void {
    const st = s.k * TICK_DT;
    const sample = st - performance.now() / 1000;
    if (!this.synced || Math.abs(sample - this.offset) > 0.5) {
      this.offset = sample;
      this.synced = true;
    } else this.offset += (sample - this.offset) * 0.05;
    if (s.roster) {
      this.roster = new Map(s.roster.map((r) => [r.id, r]));
    }
    if (s.sc) this.scores = new Map(s.sc.map((r) => [r.id, r]));
    // A new round restarts the tick count: forget the old round's positions.
    if (this.latest && s.k < this.latest.k) this.snaps = [];
    this.snaps.push(s);
    while (this.snaps.length > 30) this.snaps.shift();
    this.latest = s;
    const spawnedMe = s.me && s.ev.some((e) => e.e === 'spawn' && e.p === s.me!.id);
    for (const e of s.ev) this.onEvent?.(e, s);
    if (!s.me) {
      this.me = null;
      return;
    }
    const before = this.me;
    const firstOrSpawn = !before || spawnedMe || before.st !== s.me.st;
    this.me = { ...s.me, fx: { ...emptyFx(), ...s.me.fx }, ammo: [...s.me.ammo] };
    if (firstOrSpawn) {
      this.yaw = s.me.yaw;
      this.pitch = 0;
      this.pending = [];
      this.errX = this.errY = 0;
      return;
    }
    // Replay what the server hasn't seen yet.
    this.pending = this.pending.filter((c) => c.s > s.ack);
    for (const c of this.pending) movePlayer(this.map, this.me, c, CMD_DT);
    const dx = before.x - this.me.x;
    const dy = before.y - this.me.y;
    if (Math.hypot(dx, dy) > 1.5) {
      this.errX = this.errY = 0;
    } else {
      this.errX += dx;
      this.errY += dy;
    }
  }

  /** Samples input into fixed-rate commands, predicts them locally and queues them for the server. */
  step(dt: number, mx: number, my: number, buttons: number, weapon: number): void {
    this.acc = Math.min(this.acc + dt, 0.25);
    const decay = Math.exp(-dt * 12);
    this.errX *= decay;
    this.errY *= decay;
    while (this.acc >= CMD_DT) {
      this.acc -= CMD_DT;
      const c: Cmd = { s: ++this.seq, mx, my, yaw: this.yaw, pitch: this.pitch, b: buttons, w: weapon, v: Math.round(this.renderTime() * 1000) / 1000 };
      if (this.me) movePlayer(this.map, this.me, c, CMD_DT);
      this.pending.push(c);
      this.outbox.push(c);
    }
    if (this.pending.length > 120) this.pending.splice(0, this.pending.length - 120);
    const now = performance.now();
    // ~30 messages a second (the framework allows 60).
    if (this.outbox.length && now - this.lastFlush > 32) {
      this.lastFlush = now;
      this.link.send({ t: 'cmds', c: this.outbox.splice(0, 12) });
    }
  }

  send(msg: ClientMsg): void {
    this.link.send(msg);
  }

  /** The two snapshots around render time and the blend factor. */
  bracket(): { a: Snapshot; b: Snapshot; f: number } | null {
    if (!this.snaps.length) return null;
    const rt = this.renderTime() / TICK_DT;
    const list = this.snaps;
    let a = list[0];
    let b = list[list.length - 1];
    if (rt <= a.k) return { a, b: a, f: 0 };
    if (rt >= b.k) return { a: b, b, f: 0 };
    for (let i = list.length - 1; i > 0; i--) {
      if (list[i - 1].k <= rt) {
        a = list[i - 1];
        b = list[i];
        break;
      }
    }
    return { a, b, f: (rt - a.k) / Math.max(1, b.k - a.k) };
  }
}

export function lerpAngle(a: number, b: number, f: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * f;
}

/** Interpolates rows keyed by id (first element) from two snapshot arrays. */
export function lerpRows(a: number[][], b: number[][], f: number, lin: number[], ang = -1): number[][] {
  const prev = new Map(a.map((r) => [r[0], r]));
  return b.map((rb) => {
    const ra = prev.get(rb[0]);
    if (!ra) return rb;
    const out = rb.slice();
    for (const i of lin) out[i] = ra[i] + (rb[i] - ra[i]) * f;
    if (ang >= 0) out[ang] = lerpAngle(ra[ang] / 100, rb[ang] / 100, f) * 100;
    return out;
  });
}
