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

  constructor(private db: Db) {}

  add(userId: string, ws: WebSocket, sessionId?: string): boolean {
    if (sessionId) this.sessions.set(ws, sessionId);
    let set = this.conns.get(userId);
    const first = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.conns.set(userId, set);
    }
    set.add(ws);
    return first;
  }

  /** Returns true when the user's last connection closed. */
  remove(userId: string, ws: WebSocket): boolean {
    const set = this.conns.get(userId);
    if (!set) return false;
    set.delete(ws);
    this.sessions.delete(ws);
    this.hidden.delete(ws);
    if (set.size === 0) {
      this.conns.delete(userId);
      this.status.delete(userId);
      return true;
    }
    return false;
  }

  isOnline(userId: string): boolean {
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
    for (const set of this.conns.values()) for (const ws of set) ws.terminate();
  }
}
