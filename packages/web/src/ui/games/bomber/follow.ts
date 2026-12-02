import * as S from '@mol/shared/bomber';

/**
 * Following an authoritative Bomber world from snapshots (Bomber Arena's other players, and everyone
 * in Bomber Royale): other players are drawn ~100 ms in the past, interpolated between snapshots;
 * our own player is predicted locally from our inputs and smoothly corrected when the host disagrees.
 */

export interface Pt {
  x: number;
  y: number;
}

/** Where to draw a player: position in units, the way they face and whether they're walking. */
export interface Pos extends Pt {
  face: number;
  moving: boolean;
}

/** Other players are drawn this many ticks (~100 ms) behind the host. */
const INTERP_TICKS = 2;
const KEEPALIVE_MS = 500;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Remembers when players were knocked out (for the flash) and when they last moved (walk cycle). */
export class Looks {
  deathAt: number[] = [];
  private was: boolean[] = [];
  private anim: { x: number; y: number; at: number }[] = [];

  reset(w: S.World): void {
    this.deathAt = w.players.map(() => -Infinity);
    this.was = w.players.map((p) => p.alive);
    this.anim = [];
  }

  note(w: S.World, now: number): void {
    w.players.forEach((p, i) => {
      if (this.was[i] && !p.alive && !p.out) this.deathAt[i] = now;
      this.was[i] = p.alive;
    });
  }

  dress(pts: Pt[], w: S.World, now: number, face: (i: number) => number): Pos[] {
    return pts.map((q, i) => {
      const a = (this.anim[i] ??= { x: q.x, y: q.y, at: -Infinity });
      if (Math.abs(a.x - q.x) + Math.abs(a.y - q.y) > 0.5) Object.assign(a, { x: q.x, y: q.y, at: now });
      return { ...q, face: face(i) || w.players[i]?.face || 3, moving: now - a.at < 120 };
    });
  }
}

export type SnapResult = 'ok' | 'stale' | 'need-full';

export class Follower {
  w: S.World;
  /** Our player index (-1 when watching). */
  me: number;
  synced = false;
  lastSnapAt: number;
  readonly looks = new Looks();
  private lastSnapT = -1;
  private buf: { t: number; p: Pt[] }[] = [];
  private base = 0;
  private baseSet = false;
  private lt = 0;
  private hist = new Map<number, { d: number; x: number; y: number }>();
  pred: S.Player | null = null;
  private off: Pt = { x: 0, y: 0 };
  private frameAt = 0;
  private sentD = -1;
  private sentB = -1;
  private lastSent = -Infinity;

  constructor(w: S.World, me: number, now: number) {
    this.w = w;
    this.me = me;
    this.lastSnapAt = now;
    this.looks.reset(w);
  }

  /** Starts over with a new world (a new round in Royale, or a different player count). */
  reset(w: S.World, me: number): void {
    this.w = w;
    this.me = me;
    this.synced = false;
    this.lastSnapT = -1;
    this.buf = [];
    this.baseSet = false;
    this.pred = null;
    this.hist.clear();
    this.off = { x: 0, y: 0 };
    this.looks.reset(w);
  }

  apply(s: S.Snap, now: number): SnapResult {
    if (typeof s?.t !== 'number' || !Array.isArray(s.p)) return 'stale';
    this.lastSnapAt = now;
    // The host started over (its window was reopened, or a new round on the server).
    if (s.t < this.lastSnapT - 100) {
      this.lastSnapT = -1;
      this.synced = false;
      this.buf = [];
    }
    if (s.t <= this.lastSnapT) return 'stale';
    const acks = S.applySnap(this.w, s, !this.synced);
    if (!acks) return 'need-full';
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
    this.looks.note(this.w, now);
    return 'ok';
  }

  /** Moves our predicted position to where the host says we were, replaying our inputs since then. */
  private reconcile(ack: number): void {
    const w = this.w;
    const mp = w.players[this.me];
    if (!mp || w.phase !== S.PH_PLAY || !mp.alive || mp.dc) {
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

  /** One local tick (20 Hz) with direction `d` held: predicts our movement. Returns our tick number. */
  tick(d: number): number {
    this.lt++;
    if (this.pred && this.w.phase === S.PH_PLAY) S.movePlayer(this.w, this.pred, d);
    this.hist.set(this.lt, { d, x: this.pred?.x ?? 0, y: this.pred?.y ?? 0 });
    this.hist.delete(this.lt - 100);
    return this.lt;
  }

  /** Whether our input should be sent now: it changed, or it's time for a keepalive. */
  shouldSend(d: number, b: number, now: number): boolean {
    if (d === this.sentD && b === this.sentB && now - this.lastSent < KEEPALIVE_MS) return false;
    this.sentD = d;
    this.sentB = b;
    this.lastSent = now;
    return true;
  }

  /** Where to draw everyone now. */
  positions(now: number): Pos[] {
    const dt = this.frameAt ? now - this.frameAt : 0;
    this.frameAt = now;
    const pts = this.interp(now);
    if (this.me >= 0 && pts[this.me]) {
      if (this.pred) {
        const k = Math.pow(0.5, dt / 45);
        this.off = { x: this.off.x * k, y: this.off.y * k };
        pts[this.me] = { x: this.pred.x + this.off.x, y: this.pred.y + this.off.y };
      } else {
        const mp = this.w.players[this.me];
        pts[this.me] = { x: mp.x, y: mp.y };
      }
    }
    return this.looks.dress(pts, this.w, now, (i) => (i === this.me && this.pred ? this.pred.face : 0));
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
}
