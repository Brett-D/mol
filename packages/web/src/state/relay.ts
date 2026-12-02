/**
 * Live game traffic for one match ("session"): encrypted and signed with the conversation's key,
 * relayed by the server to whoever is online, and never stored. Games subscribe by session id.
 */
export type RelayListener = (senderId: string, payload: RelayPayload) => void;

export interface RelayPayload {
  /** Match id (the same as in the game's invite message). */
  session: string;
  /** Message type within the game, e.g. 'state', 'ready', 'finish'. */
  k: string;
  [field: string]: unknown;
}

const listeners = new Map<string, Set<RelayListener>>();

export function onRelay(session: string, cb: RelayListener): () => void {
  let set = listeners.get(session);
  if (!set) listeners.set(session, (set = new Set()));
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (!set!.size) listeners.delete(session);
  };
}

export function isRelayPayload(p: unknown): p is RelayPayload {
  return (
    !!p &&
    typeof p === 'object' &&
    typeof (p as RelayPayload).session === 'string' &&
    (p as RelayPayload).session.length <= 64 &&
    typeof (p as RelayPayload).k === 'string'
  );
}

export function dispatchRelay(senderId: string, payload: unknown): void {
  if (!isRelayPayload(payload)) return;
  for (const cb of listeners.get(payload.session) ?? []) {
    try {
      cb(senderId, payload);
    } catch (e) {
      console.error('game relay listener failed', e);
    }
  }
}

/** Remembers recent relay ids so a replayed frame is ignored. */
export class RecentIds {
  private seen = new Set<string>();
  private order: string[] = [];
  constructor(private max = 2000) {}
  add(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.order.push(id);
    if (this.order.length > this.max) this.seen.delete(this.order.shift()!);
    return true;
  }
}
