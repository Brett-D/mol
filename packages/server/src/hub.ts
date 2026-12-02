import type { WebSocket } from 'ws';
import type { Presence, ServerWsMsg } from '@mol/shared/protocol';
import type { Rich } from '@mol/shared/rich';
import type { Db } from './db.ts';
import { warningOf } from './warn.ts';

export interface UserStatus {
  away: Rich | null;
  idleSince: number | null;
}

/** Tracks live WebSocket connections, presence and away/idle state. */
export class Hub {
  private conns = new Map<string, Set<WebSocket>>();
  private sessions = new Map<WebSocket, string>();
  private status = new Map<string, UserStatus>();
  private hidden = new Set<WebSocket>();
  private grace = new Map<string, { timer: ReturnType<typeof setTimeout>; idleBefore: number | null }>();

  constructor(
    private db: Db,
    /** How long a dropped connection stays signed on (0 = sign off at once). */
    public graceMs = 90_000,
  ) {}

  /** Returns true when this is a real sign-on (the user wasn't online or reconnecting). */
  add(userId: string, ws: WebSocket, sessionId?: string): boolean {
    if (sessionId) this.sessions.set(ws, sessionId);
    const pending = this.grace.get(userId);
    if (pending) {
      // Back within the grace period: no sign-on, just drop the "idle while away" we showed.
      clearTimeout(pending.timer);
      this.grace.delete(userId);
      const st = this.status.get(userId);
      if (st) this.status.set(userId, { ...st, idleSince: pending.idleBefore });
    }
    let set = this.conns.get(userId);
    const first = !set;
    if (!set) {
      set = new Set();
      this.conns.set(userId, set);
    }
    set.add(ws);
    return first;
  }

  /**
   * A connection closed. Phones drop their socket whenever MOL goes to the background or the network
   * changes, so a lost connection keeps the user online (shown as idle) for a grace period and only
   * then signs them off. `immediate` (a real Sign Off, kick or disable) signs off right away.
   * Returns true when the user just went offline and everyone should be told.
   */
  remove(userId: string, ws: WebSocket, immediate = false): boolean {
    const set = this.conns.get(userId);
    if (!set) return false;
    set.delete(ws);
    this.sessions.delete(ws);
    this.hidden.delete(ws);
    if (set.size > 0) return false;
    if (immediate || this.graceMs <= 0) {
      this.goOffline(userId);
      return true;
    }
    if (!this.grace.has(userId)) {
      const st = this.getStatus(userId);
      this.status.set(userId, { ...st, idleSince: st.idleSince ?? Date.now() });
      const timer = setTimeout(() => {
        this.grace.delete(userId);
        if ((this.conns.get(userId)?.size ?? 0) > 0) return;
        this.goOffline(userId);
        this.broadcastPresence(userId);
      }, this.graceMs);
      timer.unref?.();
      this.grace.set(userId, { timer, idleBefore: st.idleSince });
      this.broadcastPresence(userId);
    }
    return false;
  }

  private goOffline(userId: string): void {
    const g = this.grace.get(userId);
    if (g) clearTimeout(g.timer);
    this.grace.delete(userId);
    this.conns.delete(userId);
    this.status.delete(userId);
  }

  /** Signed on, possibly just reconnecting (what everyone else sees). */
  isOnline(userId: string): boolean {
    return this.conns.has(userId);
  }

  /** Has at least one live connection right now (push notifications use this, not the grace period). */
  isConnected(userId: string): boolean {
    return (this.conns.get(userId)?.size ?? 0) > 0;
  }

  setVisible(ws: WebSocket, visible: boolean): void {
    if (visible) this.hidden.delete(ws);
    else this.hidden.add(ws);
  }

  /** Has MOL open and on screen somewhere (otherwise they should get a push notification). */
  isActive(userId: string): boolean {
    for (const ws of this.conns.get(userId) ?? []) if (!this.hidden.has(ws)) return true;
    return false;
  }

  onlineUserIds(): string[] {
    return [...this.conns.keys()];
  }

  setStatus(userId: string, s: UserStatus): void {
    this.status.set(userId, s);
  }

  getStatus(userId: string): UserStatus {
    return this.status.get(userId) ?? { away: null, idleSince: null };
  }

  blockedEither(a: string, b: string): boolean {
    return !!this.db
      .prepare(
        'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      )
      .get(a, b, b, a);
  }

  presence(userId: string, viewerId: string | null): Presence {
    const hidden = viewerId !== null && viewerId !== userId && this.blockedEither(userId, viewerId);
    const online = !hidden && this.isOnline(userId);
    const st = online ? this.getStatus(userId) : { away: null, idleSince: null };
    return { online, away: st.away, idleSince: st.idleSince, warning: warningOf(this.db, userId) };
  }

  send(userId: string, msg: ServerWsMsg): void {
    const set = this.conns.get(userId);
    if (!set) return;
    const data = JSON.stringify(msg);
    for (const ws of set) if (ws.readyState === 1) ws.send(data);
  }

  /** Sends an already-serialized message (used to serialize a game snapshot once for many players). */
  sendRaw(userId: string, data: string): void {
    for (const ws of this.conns.get(userId) ?? []) if (ws.readyState === 1) ws.send(data);
  }

  broadcast(msg: ServerWsMsg, except?: string): void {
    for (const id of this.conns.keys()) if (id !== except) this.send(id, msg);
  }

  broadcastPresence(userId: string): void {
    for (const viewer of this.conns.keys()) {
      if (viewer === userId) continue;
      this.send(viewer, { t: 'presence', userId, presence: this.presence(userId, viewer) });
    }
    this.send(userId, { t: 'presence', userId, presence: this.presence(userId, userId) });
  }

  /** Closes the sockets belonging to these sessions (after logout or revocation). */
  disconnectSessions(sessionIds: string[], code = 4001, reason = 'signed off'): void {
    const ids = new Set(sessionIds);
    for (const [ws, sid] of this.sessions) if (ids.has(sid)) ws.close(code, reason);
  }

  /** Sends a per-viewer message to everyone online (so blocked peers get filtered presence). */
  broadcastEach(make: (viewerId: string) => ServerWsMsg): void {
    for (const id of this.conns.keys()) this.send(id, make(id));
  }

  disconnect(userId: string, code = 4001, reason = 'signed off'): void {
    const set = this.conns.get(userId);
    if (!set) return;
    for (const ws of [...set]) ws.close(code, reason);
  }

  closeAll(): void {
    for (const g of this.grace.values()) clearTimeout(g.timer);
    this.grace.clear();
    for (const set of this.conns.values()) for (const ws of set) ws.terminate();
  }
}
