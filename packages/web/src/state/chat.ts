import {
  decryptMessage,
  encryptMessage,
  newEpochKey,
  newLinkSecret,
  openEpoch,
  randomId,
  resealEpoch,
  roomLinkProof,
  sealEpoch,
  verifyRoomLinkProof,
} from '@mol/shared/crypto';
import { fromB64 } from '@mol/shared/b64';
import { type Content, ContentSchema } from '@mol/shared/content';
import type {
  ClientWsMsg,
  Conversation,
  ConvState,
  EpochKeyRow,
  JoinRequest,
  PublicUser,
  RoomInvite,
  ServerWsMsg,
  WireMessage,
} from '@mol/shared/protocol';
import { expandAwayVars, type Rich, richToPlain } from '@mol/shared/rich';
import { api, ApiError, del, get, post, put } from '../lib/api.ts';
import { libraryVersion } from '../lib/library.ts';
import { forgetLibrarySound, playSound, serverSounds, type SoundName } from '../lib/sounds.ts';
import type { Socket } from '../lib/socket.ts';
import {
  blocks,
  type ChatMsg,
  conversations,
  convMessages,
  getIdentity,
  historyLoaded,
  idleSince,
  invites,
  keyChanged,
  me,
  mode,
  myAway,
  myJoins,
  sendRate,
  showBalloon,
  typing,
  userName,
  users,
  vault,
} from './store.ts';
import { pinnedSignPk, reconcileUsers, updateVault } from './vault.ts';
import { handleWallpaperMsg } from './wallpaper.ts';
import { dispatchRelay, RecentIds, type RelayPayload } from './relay.ts';
import { handlePgMessage } from './publicGames.ts';
import { activeWin, findWin, flashWin, openWin, closeKey } from './windows.ts';

const epochKeys = new Map<string, Uint8Array>();
const sendEpoch = new Map<string, { id: string; key: Uint8Array }>();
const keyLoads = new Map<string, Promise<void>>();
const autoReplied = new Set<string>();
let lastSeq = 0;
let socket: Socket | null = null;

export function setSocket(s: Socket | null): void {
  socket = s;
}

export function resetChatState(): void {
  epochKeys.clear();
  sendEpoch.clear();
  keyLoads.clear();
  autoReplied.clear();
  linkSecrets.clear();
  lastDoor.clear();
  lastSeq = 0;
}

export class KeyChangedError extends Error {
  constructor(public userId: string) {
    super(`${userName(userId)}'s security key changed. Open their Info to review it before sending.`);
  }
}

export function isMoo(c: Content): boolean {
  return c.type === 'text' && richToPlain(c.rich).trim().toLowerCase() === '/moo';
}

export function unreadTotal(): number {
  return [...conversations.value.values()].filter((c) => c.lastSeq > c.lastRead).length;
}

export function sound(name: SoundName): void {
  if (vault.value.prefs.sounds[name] !== false) playSound(name);
}

/** A user's signing keys to try: current first, then the one pinned when we first saw them. */
function signKeys(u: PublicUser): Uint8Array[] {
  const keys = [u.signPk];
  const pinned = pinnedSignPk(u.id);
  if (pinned && pinned !== u.signPk) keys.push(pinned);
  return keys.map(fromB64);
}

function tryKeys<T>(u: PublicUser, fn: (pk: Uint8Array) => T): T {
  let last: unknown;
  for (const pk of signKeys(u)) {
    try {
      return fn(pk);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

export async function loadKeys(convId: string): Promise<void> {
  const inflight = keyLoads.get(convId);
  if (inflight) return inflight;
  const p = (async () => {
    const rows = await get<EpochKeyRow[]>(`/api/conversations/${convId}/keys`);
    const myKv = me.value!.keyVersion;
    for (const r of rows) {
      if (epochKeys.has(r.epochId) || r.keyVersion !== myKv) continue;
      const creator = users.value.get(r.creatorId);
      if (!creator) continue;
      try {
        epochKeys.set(
          r.epochId,
          tryKeys(creator, (pk) => openEpoch(r.wrapped, convId, r.epochId, getIdentity(), pk)),
        );
      } catch {
        /* not for us or forged: messages under it will show as unreadable */
      }
    }
  })().finally(() => keyLoads.delete(convId));
  keyLoads.set(convId, p);
  return p;
}

const sameSet = (a: { userId: string; keyVersion: number }[], b: { userId: string; keyVersion: number }[]) => {
  if (a.length !== b.length) return false;
  const k = (x: { userId: string; keyVersion: number }) => `${x.userId}:${x.keyVersion}`;
  const sa = new Set(a.map(k));
  return b.every((x) => sa.has(k(x)));
};

async function ensureSendEpoch(convId: string, force = false): Promise<{ id: string; key: Uint8Array }> {
  if (!force) {
    const cached = sendEpoch.get(convId);
    if (cached) return cached;
  }
  const st = await get<ConvState>(`/api/conversations/${convId}/state`);
  const latest = st.latestEpoch;
  if (latest && sameSet(st.recipients, latest.covered)) {
    if (!epochKeys.has(latest.id)) await loadKeys(convId);
    const key = epochKeys.get(latest.id);
    if (key) {
      const ep = { id: latest.id, key };
      sendEpoch.set(convId, ep);
      return ep;
    }
  }
  if (st.recipients.some((r) => users.value.get(r.userId)?.keyVersion !== r.keyVersion)) await refreshUsers();
  const key = newEpochKey();
  const id = randomId();
  const wraps = st.recipients.map((r) => {
    const u = users.value.get(r.userId);
    if (!u) throw new Error('Someone in this conversation is unknown. Try again.');
    if (keyChanged.value.has(u.id)) throw new KeyChangedError(u.id);
    return { userId: r.userId, keyVersion: r.keyVersion, wrapped: sealEpoch(key, convId, id, getIdentity(), fromB64(u.boxPk)) };
  });
  await post(`/api/conversations/${convId}/epochs`, { id, wraps });
  epochKeys.set(id, key);
  const ep = { id, key };
  sendEpoch.set(convId, ep);
  return ep;
}

const linkSecrets = new Map<string, string>();

function upsertMsg(convId: string, msg: ChatMsg): void {
  if (msg.content?.type === 'link') linkSecrets.set(msg.content.link.id, msg.content.link.secret);
  const s = convMessages(convId);
  const list = s.value.filter((m) => m.id !== msg.id);
  list.push(msg);
  list.sort((a, b) => (a.pending ? Infinity : a.seq) - (b.pending ? Infinity : b.seq) || a.createdAt - b.createdAt);
  s.value = list;
}

export function addSystemLine(convId: string, text: string): void {
  upsertMsg(convId, {
    id: `sys-${randomId()}`,
    seq: lastSeq + 0.5,
    convId,
    senderId: '',
    createdAt: Date.now(),
    system: text,
  });
}

export async function sendContent(convId: string, content: Content): Promise<void> {
  const myId = me.value!.id;
  const msgId = randomId();
  const local: ChatMsg = { id: msgId, seq: Number.MAX_SAFE_INTEGER, convId, senderId: myId, createdAt: Date.now(), content, pending: true };
  upsertMsg(convId, local);
  try {
    for (let attempt = 0; ; attempt++) {
      const ep = await ensureSendEpoch(convId, attempt > 0);
      const wire = encryptMessage({ convId, epochId: ep.id, msgId, senderId: myId }, ep.key, getIdentity().signSk, content);
      try {
        const res = await post<WireMessage>(`/api/conversations/${convId}/messages`, { id: msgId, epochId: ep.id, ...wire });
        upsertMsg(convId, { ...local, seq: res.seq, createdAt: res.createdAt, pending: false });
        bumpConv(convId, res.seq, true);
        if (isMoo(content)) sound('moo');
        else if (content.type !== 'text' || !content.auto) sound('im-send');
        return;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'recipients_changed' && attempt < 3) {
          sendEpoch.delete(convId);
          continue;
        }
        throw e;
      }
    }
  } catch (e) {
    const text =
      e instanceof ApiError
        ? ({ unavailable: 'This user is not available.', rate_limited: 'You are sending messages too fast. Slow down!' }[e.code] ??
          `Not sent (${e.code}).`)
        : (e as Error).message;
    upsertMsg(convId, { ...local, pending: false, failed: text });
    throw e;
  }
}

const relaySeen = new RecentIds();

/** Sends live game traffic to the conversation's online members (encrypted and signed; never stored). */
/** When each conversation's send epoch was last checked for live game traffic. */
const relayEpochChecked = new Map<string, number>();
const RELAY_EPOCH_CHECK_MS = 20_000;
/** Epochs a relay frame used that we couldn't open, and when we last tried (so we don't refetch per frame). */
const relayKeyMisses = new Map<string, number>();
const RELAY_KEY_RETRY_MS = 5_000;

export async function sendRelay(convId: string, payload: RelayPayload): Promise<void> {
  // Relay frames aren't checked by the server like messages are, so re-check the send epoch now and then:
  // if someone joined (or changed keys), a new epoch that covers them gets made.
  const now = Date.now();
  if (now - (relayEpochChecked.get(convId) ?? 0) > RELAY_EPOCH_CHECK_MS) {
    relayEpochChecked.set(convId, now);
    sendEpoch.delete(convId);
  }
  const ep = await ensureSendEpoch(convId);
  const id = randomId();
  const wire = encryptMessage({ convId, epochId: ep.id, msgId: id, senderId: me.value!.id }, ep.key, getIdentity().signSk, payload);
  socket?.send({ t: 'relay', convId, id, epochId: ep.id, ...wire });
}

async function handleRelay(m: { convId: string; senderId: string; id: string; epochId: string; nonce: string; ct: string; sig: string }) {
  if (!relaySeen.add(`${m.senderId}:${m.id}`)) return;
  if (!epochKeys.has(m.epochId)) {
    // Fetch keys for an unknown epoch at most every few seconds, not for every 10 Hz frame.
    if (Date.now() - (relayKeyMisses.get(m.epochId) ?? 0) < RELAY_KEY_RETRY_MS) return;
    await loadKeys(m.convId).catch(() => undefined);
    if (!epochKeys.has(m.epochId)) {
      relayKeyMisses.set(m.epochId, Date.now());
      if (relayKeyMisses.size > 200) relayKeyMisses.delete(relayKeyMisses.keys().next().value!);
      return;
    }
  }
  const key = epochKeys.get(m.epochId);
  const sender = users.value.get(m.senderId);
  if (!key || !sender || blocks.value.has(m.senderId)) return;
  try {
    const payload = tryKeys(sender, (pk) => decryptMessage({ convId: m.convId, epochId: m.epochId, msgId: m.id, senderId: m.senderId }, m, key, pk));
    dispatchRelay(m.convId, m.senderId, payload);
  } catch {
    /* forged or not for us */
  }
}

export function sendText(convId: string, rich: Rich): Promise<void> {
  return sendContent(convId, { v: 1, type: 'text', rich });
}

async function decryptWire(w: WireMessage): Promise<ChatMsg> {
  const base: ChatMsg = { id: w.id, seq: w.seq, convId: w.convId, senderId: w.senderId, createdAt: w.createdAt };
  if (!epochKeys.has(w.epochId)) await loadKeys(w.convId).catch(() => undefined);
  const key = epochKeys.get(w.epochId);
  const sender = users.value.get(w.senderId);
  if (!key || !sender) return { ...base, error: 'This message was sent before you could read this conversation.' };
  try {
    const raw = tryKeys(sender, (pk) =>
      decryptMessage({ convId: w.convId, epochId: w.epochId, msgId: w.id, senderId: w.senderId }, w, key, pk),
    );
    const parsed = ContentSchema.safeParse(raw);
    if (!parsed.success) return { ...base, error: 'This message could not be displayed.' };
    return { ...base, content: parsed.data };
  } catch {
    return { ...base, error: 'This message failed its security check and was hidden.' };
  }
}

export async function loadHistory(convId: string, older = false): Promise<number> {
  if (!older && historyLoaded.has(convId)) return 0;
  const cur = convMessages(convId).value.filter((m) => !m.system && !m.pending);
  const before = older && cur.length ? Math.min(...cur.map((m) => m.seq)) : undefined;
  const rows = await get<WireMessage[]>(
    `/api/conversations/${convId}/messages?limit=100${before ? `&before=${before}` : ''}`,
  );
  historyLoaded.add(convId);
  await loadKeys(convId).catch(() => undefined);
  for (const w of rows) {
    upsertMsg(convId, await decryptWire(w));
    lastSeq = Math.max(lastSeq, w.seq);
  }
  return rows.length;
}

function bumpConv(convId: string, seq: number, read: boolean): void {
  const c = conversations.value.get(convId);
  if (!c) return;
  const next = new Map(conversations.value);
  next.set(convId, { ...c, lastSeq: Math.max(c.lastSeq, seq), lastRead: read ? Math.max(c.lastRead, seq) : c.lastRead });
  conversations.value = next;
}

let readTimers = new Map<string, ReturnType<typeof setTimeout>>();
export function markRead(convId: string): void {
  const c = conversations.value.get(convId);
  if (!c || c.lastRead >= c.lastSeq) return;
  bumpConv(convId, c.lastSeq, true);
  clearTimeout(readTimers.get(convId));
  readTimers.set(
    convId,
    setTimeout(() => void post(`/api/conversations/${convId}/read`, { seq: c.lastSeq }).catch(() => undefined), 400),
  );
}

export function unreadCount(c: Conversation): number {
  return c.lastSeq > c.lastRead ? 1 : 0;
}

export function convWindowKey(c: Conversation): string {
  return `${c.type}:${c.id}`;
}

export function convTitle(c: Conversation): string {
  if (c.type === 'room') return c.name ?? 'Chat';
  const other = c.members.find((m) => m !== me.value?.id);
  return other ? userName(other) : 'IM';
}

function windowIsActive(key: string): boolean {
  return activeWin.value?.key === key && document.visibilityState === 'visible';
}

async function handleIncoming(w: WireMessage, quiet = false): Promise<void> {
  lastSeq = Math.max(lastSeq, w.seq);
  const myId = me.value!.id;
  if (!conversations.value.has(w.convId)) await refreshConversations();
  const c = conversations.value.get(w.convId);
  if (!c) return;
  const existing = convMessages(w.convId).value.find((m) => m.id === w.id);
  if (existing && !existing.pending) return;
  if (w.senderId === myId) {
    if (existing?.pending) return;
    historyLoaded.has(w.convId) && upsertMsg(w.convId, await decryptWire(w));
    bumpConv(w.convId, w.seq, true);
    return;
  }
  const msg = await decryptWire(w);
  if (c.type === 'room' && blocks.value.has(w.senderId)) return;
  if (!historyLoaded.has(w.convId)) await loadHistory(w.convId).catch(() => undefined);
  upsertMsg(w.convId, msg);
  const key = convWindowKey(c);
  const active = windowIsActive(key);
  bumpConv(w.convId, w.seq, active);
  const isAuto = msg.content?.type === 'text' && msg.content.auto;
  if (msg.content?.type === 'link') return;

  const hadWindow = !!findWin(key);
  if (mode.value === 'xp') {
    const win = findWin(key);
    if (!win) openWin(c.type === 'im' ? 'im' : 'room', { convId: c.id }, { key, focus: false, flash: true });
    else if (!active) flashWin(win.id, true);
  } else if (!active && !quiet) {
    const preview = msg.content?.type === 'text' ? richToPlain(msg.content.rich).slice(0, 80) : 'sent a file';
    showBalloon(c.type === 'im' ? userName(w.senderId) : `${userName(w.senderId)} in ${c.name}`, preview, () =>
      openWin(c.type === 'im' ? 'im' : 'room', { convId: c.id }, { key }),
    );
  }
  if (!quiet) {
    sound(
      msg.content && isMoo(msg.content)
        ? 'moo'
        : msg.content?.type === 'file'
          ? 'file'
          : c.type === 'room'
            ? 'chat-in'
            : hadWindow
              ? 'im-receive'
              : 'newmail',
    );
    notifyLocal(c, w.senderId, msg);
  }

  if (c.type === 'im' && myAway.value && msg.content?.type === 'text' && !isAuto && !autoReplied.has(c.id)) {
    autoReplied.add(c.id);
    void sendContent(c.id, {
      v: 1,
      type: 'text',
      rich: expandAwayVars(myAway.value, userName(w.senderId)),
      auto: true,
    }).catch(() => undefined);
  }
}

function notifyLocal(c: Conversation, senderId: string, msg: ChatMsg): void {
  if (document.visibilityState === 'visible' || !vault.value.prefs.notify) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const body = msg.content?.type === 'text' ? richToPlain(msg.content.rich).slice(0, 120) : 'Sent you a file';
  const n = new Notification(c.type === 'im' ? userName(senderId) : `${userName(senderId)} in ${c.name}`, {
    body,
    icon: '/app-icons/mol-icon-192.png',
    tag: c.id,
  });
  n.onclick = () => {
    window.focus();
    openWin(c.type === 'im' ? 'im' : 'room', { convId: c.id }, { key: convWindowKey(c) });
    n.close();
  };
}

export async function refreshUsers(firstRun = false): Promise<void> {
  const list = await get<PublicUser[]>('/api/users');
  users.value = new Map(list.map((u) => [u.id, u]));
  reconcileUsers(list, firstRun);
}

export async function refreshConversations(): Promise<void> {
  const list = await get<Conversation[]>('/api/conversations');
  conversations.value = new Map(list.map((c) => [c.id, c]));
  invites.value = await get<RoomInvite[]>('/api/invites');
}

export async function refreshBlocks(): Promise<void> {
  blocks.value = new Set(await get<string[]>('/api/blocks'));
}

/** After a reconnect, fetch anything we missed while offline. */
export async function syncMissed(quietAll = false): Promise<void> {
  if (!lastSeq) {
    const all = [...conversations.value.values()];
    lastSeq = all.reduce((m, c) => Math.max(m, c.lastRead), 0);
  }
  for (let i = 0; i < 20; i++) {
    const rows = await get<WireMessage[]>(`/api/sync?since=${lastSeq}`);
    for (const w of rows) await handleIncoming(w, quietAll || rows.length > 3);
    if (rows.length < 500) break;
  }
}

/** Door sounds and sign-on balloons at most once per buddy per DOOR_QUIET_MS, and not in the burst after we (re)connect. */
const DOOR_QUIET_MS = 2 * 60 * 1000;
const lastDoor = new Map<string, number>();
let connectedAt = 0;
export function markConnected(): void {
  connectedAt = Date.now();
}
function doorAllowed(userId: string): boolean {
  const now = Date.now();
  if (now - connectedAt < 5000) return false;
  if (now - (lastDoor.get(userId) ?? -Infinity) < DOOR_QUIET_MS) return false;
  lastDoor.set(userId, now);
  return true;
}

function setPresence(userId: string, presence: PublicUser['presence']): void {
  const u = users.value.get(userId);
  if (!u) return;
  const wasOnline = u.presence.online;
  const next = new Map(users.value);
  next.set(userId, { ...u, presence });
  users.value = next;
  if (userId === me.value?.id) return;
  const isBuddy = vault.value.groups.some((g) => g.ids.includes(userId));
  if (!wasOnline && presence.online) {
    if (isBuddy && doorAllowed(userId)) {
      sound('door-open');
      showBalloon('MOL', `${userName(u.id)} has signed on.`);
    }
    imLine(userId, `${userName(u.id)} signed on at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
  } else if (wasOnline && !presence.online) {
    if (isBuddy && doorAllowed(userId)) sound('door-close');
    imLine(userId, `${userName(u.id)} signed off at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
    clearTyping(userId);
  }
}

function imLine(userId: string, text: string): void {
  for (const c of conversations.value.values()) {
    if (c.type === 'im' && c.members.includes(userId) && findWin(convWindowKey(c))) addSystemLine(c.id, text);
  }
}

function clearTyping(userId: string): void {
  let changed = false;
  const next = new Map(typing.value);
  for (const [convId, m] of next) {
    if (m.has(userId)) {
      const mm = new Map(m);
      mm.delete(userId);
      next.set(convId, mm);
      changed = true;
    }
  }
  if (changed) typing.value = next;
}

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function handleServerMessage(msg: ServerWsMsg, onKicked: (until: number) => void): void {
  switch (msg.t) {
    case 'hello':
      me.value = msg.me;
      break;
    case 'presence':
      setPresence(msg.userId, msg.presence);
      if (msg.userId === me.value?.id && me.value) me.value = { ...me.value, warning: msg.presence.warning };
      break;
    case 'user': {
      const prev = users.value.get(msg.user.id);
      const next = new Map(users.value);
      next.set(msg.user.id, { ...msg.user, presence: prev?.presence ?? msg.user.presence });
      users.value = next;
      if (me.value && msg.user.id === me.value.id) me.value = { ...me.value, screenName: msg.user.screenName, displayName: msg.user.displayName };
      if (prev && prev.keyVersion !== msg.user.keyVersion) {
        for (const [convId, c] of conversations.value) if (c.members.includes(msg.user.id)) sendEpoch.delete(convId);
      }
      reconcileUsers([...users.value.values()], false);
      break;
    }
    case 'msg':
      void handleIncoming(msg.msg);
      break;
    case 'typing': {
      const next = new Map(typing.value);
      const m = new Map(next.get(msg.convId) ?? []);
      if (msg.state === 'none') m.delete(msg.userId);
      else m.set(msg.userId, msg.state);
      next.set(msg.convId, m);
      typing.value = next;
      const tk = `${msg.convId}:${msg.userId}`;
      clearTimeout(typingTimers.get(tk));
      if (msg.state !== 'none') {
        typingTimers.set(
          tk,
          setTimeout(() => handleServerMessage({ t: 'typing', convId: msg.convId, userId: msg.userId, state: 'none' }, onKicked), 15_000),
        );
      }
      break;
    }
    case 'conv': {
      const next = new Map(conversations.value);
      const prev = next.get(msg.conv.id);
      next.set(msg.conv.id, { ...msg.conv, lastSeq: Math.max(msg.conv.lastSeq, prev?.lastSeq ?? 0) });
      conversations.value = next;
      sendEpoch.delete(msg.conv.id);
      const waiting = myJoins.value.find((j) => j.convId === msg.conv.id);
      if (!prev && waiting && msg.conv.members.includes(me.value?.id ?? '')) {
        myJoins.value = myJoins.value.filter((j) => j.convId !== msg.conv.id);
        sound('invite');
        showBalloon('MOL', `You joined ${msg.conv.name}.`, () => openWin('room', { convId: msg.conv.id }, { key: convWindowKey(msg.conv) }));
        if (mode.value === 'xp') openWin('room', { convId: msg.conv.id }, { key: convWindowKey(msg.conv), focus: false, flash: true });
      }
      if (prev && msg.conv.type === 'room') {
        for (const id of msg.conv.members) if (!prev.members.includes(id)) addSystemLine(msg.conv.id, `${userName(id)} has entered the room.`);
        for (const id of prev.members) if (!msg.conv.members.includes(id)) addSystemLine(msg.conv.id, `${userName(id)} has left the room.`);
      }
      break;
    }
    case 'conv-gone': {
      const c = conversations.value.get(msg.convId);
      const next = new Map(conversations.value);
      next.delete(msg.convId);
      conversations.value = next;
      if (c) closeKey(convWindowKey(c));
      break;
    }
    case 'invite':
      invites.value = [...invites.value.filter((i) => i.convId !== msg.invite.convId), msg.invite];
      sound('invite');
      openWin('invite-in', { convId: msg.invite.convId }, { key: `invite-in:${msg.invite.convId}`, focus: true });
      break;
    case 'join-request':
      void processJoinRequests();
      break;
    case 'wallpaper':
      handleWallpaperMsg(msg);
      break;
    case 'relay':
      void handleRelay(msg);
      break;
    case 'pg-lobby':
    case 'pg-snap':
    case 'pg-event':
    case 'pg-summary':
    case 'pg-left':
    case 'pg-error':
      handlePgMessage(msg);
      break;
    case 'rate':
      // Our own clock, so a phone whose clock is off still refills correctly.
      sendRate.value = { tokens: msg.tokens, cost: msg.cost, at: Date.now() };
      break;
    case 'sound-defaults':
      serverSounds.value = msg.defaults;
      break;
    case 'library':
      libraryVersion.value++;
      if (!msg.shared && (msg.gone || msg.ownerId !== me.value?.id)) {
        forgetLibrarySound(msg.id);
        // It isn't available to us anymore: those sound slots go back to the MOL default.
        const choice = vault.value.prefs.soundChoice ?? {};
        if (Object.values(choice).includes(msg.id)) {
          updateVault((v) => {
            const c = { ...(v.prefs.soundChoice ?? {}) };
            for (const k of Object.keys(c) as (keyof typeof c)[]) if (c[k] === msg.id) delete c[k];
            v.prefs.soundChoice = c;
            return v;
          });
        }
      }
      break;
    case 'warned':
      if (me.value) me.value = { ...me.value, warning: msg.level };
      sound('warn');
      openWin(
        'alert',
        {
          title: 'You have been warned',
          text: `You have been warned${msg.by ? ` by ${userName(msg.by)}` : ' anonymously'}. Your warning level is now ${msg.level}%.`,
        },
        { key: `alert:warn:${Date.now()}` },
      );
      break;
    case 'kicked':
      onKicked(msg.until);
      break;
  }
}

// ---- Actions ----

export async function openIM(userId: string): Promise<Conversation> {
  const c = await post<Conversation>('/api/conversations/im', { userId });
  const next = new Map(conversations.value);
  next.set(c.id, c);
  conversations.value = next;
  openWin('im', { convId: c.id }, { key: convWindowKey(c) });
  return c;
}

export async function createRoom(name: string): Promise<Conversation> {
  // The server assigns the room id, so the creator first registers a placeholder key for itself
  // and then rotates to a key bound to the real id before any message is sent.
  const tmpKey = newEpochKey();
  const epochId = randomId();
  const id = getIdentity();
  const c = await post<Conversation>('/api/conversations/room', {
    name,
    epoch: {
      id: epochId,
      wraps: [{ userId: me.value!.id, keyVersion: me.value!.keyVersion, wrapped: sealEpoch(tmpKey, 'pending', epochId, id, id.boxPk) }],
    },
  });
  const next = new Map(conversations.value);
  next.set(c.id, c);
  conversations.value = next;
  await ensureSendEpoch(c.id, true);
  historyLoaded.add(c.id);
  return c;
}

export async function inviteToRoom(convId: string, userId: string, message: string): Promise<void> {
  const wraps = await wrapsFor(convId, userId);
  await post(`/api/conversations/${convId}/invite`, { userId, message, wraps });
  sendEpoch.delete(convId);
}

/** Re-seals every room key we can verify for a new member, so they get the full history. */
async function wrapsFor(convId: string, userId: string) {
  const target = users.value.get(userId);
  if (!target) throw new Error('Unknown buddy');
  if (keyChanged.value.has(userId)) throw new KeyChangedError(userId);
  const rows = await get<EpochKeyRow[]>(`/api/conversations/${convId}/keys`);
  const myKv = me.value!.keyVersion;
  const wraps: { epochId: string; keyVersion: number; wrapped: string }[] = [];
  for (const r of rows) {
    if (r.keyVersion !== myKv) continue;
    try {
      // Only share keys whose creator signature checks out, so we never pass along a forged key.
      const creator = users.value.get(r.creatorId);
      if (!creator) continue;
      tryKeys(creator, (pk) => openEpoch(r.wrapped, convId, r.epochId, getIdentity(), pk));
      wraps.push({ epochId: r.epochId, keyVersion: target.keyVersion, wrapped: resealEpoch(r.wrapped, getIdentity(), fromB64(target.boxPk)) });
    } catch {
      /* skip keys we can't open */
    }
  }
  return wraps;
}

// ---- Share links and auto-join ----

const AUTO_JOIN_MAX_AGE = 14 * 24 * 60 * 60 * 1000;

export async function createRoomLink(convId: string, expiresDays = 7): Promise<{ url: string; expiresAt: number }> {
  const id = randomId();
  const secret = newLinkSecret();
  const link = await post<{ expiresAt: number }>(`/api/conversations/${convId}/links`, { id, expiresDays });
  // Members learn the secret from this (encrypted) message, so any of them can let people in.
  await sendContent(convId, { v: 1, type: 'link', link: { id, secret, expiresAt: link.expiresAt } });
  return { url: `${location.origin}/?room=${id}#${secret}`, expiresAt: link.expiresAt };
}

export function linkUrl(id: string): string | null {
  const s = linkSecrets.get(id);
  return s ? `${location.origin}/?room=${id}#${s}` : null;
}

export async function joinViaLink(linkId: string, secret: string): Promise<{ convId: string; name: string; status: string }> {
  const m = me.value!;
  const u = users.value.get(m.id)!;
  const proof = roomLinkProof(secret, linkId, m.id, u.boxPk, u.signPk);
  const r = await post<{ convId: string; name: string; status: string }>(`/api/room-links/${linkId}/join`, { proof });
  await refreshMyJoins();
  return r;
}

export async function refreshMyJoins(): Promise<void> {
  myJoins.value = await get<{ convId: string; name: string; kind: string }[]>('/api/my-joins').catch(() => myJoins.value);
}

async function findLinkSecret(convId: string, linkId: string): Promise<string | undefined> {
  if (!historyLoaded.has(convId)) await loadHistory(convId).catch(() => undefined);
  for (let page = 0; page < 20 && !linkSecrets.has(linkId); page++) {
    const n = await loadHistory(convId, true).catch(() => 0);
    if (n === 0) break;
  }
  return linkSecrets.get(linkId);
}

let processing: Promise<void> | null = null;
let again = false;

/** Lets in people who asked to join our rooms: link holders with a valid proof, and new members for auto-join rooms. */
export function processJoinRequests(): Promise<void> {
  if (processing) {
    again = true;
    return processing;
  }
  processing = (async () => {
    do {
      again = false;
      const reqs = await get<JoinRequest[]>('/api/join-requests').catch(() => [] as JoinRequest[]);
      if (reqs.some((r) => !users.value.has(r.userId))) await refreshUsers().catch(() => undefined);
      for (const r of reqs) {
        const u = users.value.get(r.userId);
        if (!u || keyChanged.value.has(u.id) || u.id === me.value?.id) continue;
        let ok = false;
        if (r.kind === 'auto') {
          // The server vouches for brand-new sign-ups in "everyone" rooms; we only accept recent accounts.
          ok = Date.now() - u.createdAt < AUTO_JOIN_MAX_AGE;
        } else if (r.linkId && r.proof) {
          const secret = await findLinkSecret(r.convId, r.linkId);
          if (!secret) continue;
          ok = verifyRoomLinkProof(r.proof, secret, r.linkId, u.id, u.boxPk, u.signPk);
          if (!ok) {
            await del(`/api/conversations/${r.convId}/join-requests/${r.userId}`).catch(() => undefined);
            continue;
          }
        }
        if (!ok) continue;
        try {
          const wraps = await wrapsFor(r.convId, r.userId);
          await post(`/api/conversations/${r.convId}/admit`, { userId: r.userId, wraps });
          sendEpoch.delete(r.convId);
        } catch {
          /* someone else admitted them first, or they left */
        }
      }
    } while (again);
  })().finally(() => {
    processing = null;
  });
  return processing;
}

/** Admin: add every member to an auto-join room. Runs in the admin's browser, which holds the room keys. */
export async function addEveryone(convId: string): Promise<{ added: number; failed: number }> {
  const c = conversations.value.get(convId);
  if (!c) throw new Error("You need to be in this room to add people. Join it first.");
  await refreshUsers();
  let added = 0;
  let failed = 0;
  for (const u of users.value.values()) {
    if (c.members.includes(u.id)) continue;
    try {
      await post(`/api/conversations/${convId}/admit`, { userId: u.id, wraps: await wrapsFor(convId, u.id) });
      added++;
    } catch {
      failed++;
    }
  }
  sendEpoch.delete(convId);
  return { added, failed };
}

/** First admin: make a "MOL Lounge" everyone joins automatically. */
export async function createLobby(): Promise<void> {
  const c = await createRoom('MOL Lounge');
  await api('PATCH', `/api/admin/rooms/${c.id}`, { autoJoin: true });
  await sendText(c.id, { runs: [{ text: 'Welcome to the MOL Lounge! Everyone who signs up joins this room. ' }, { smiley: 'smile' }] });
}

export async function acceptInvite(convId: string): Promise<void> {
  const c = await post<Conversation>(`/api/conversations/${convId}/accept`);
  invites.value = invites.value.filter((i) => i.convId !== convId);
  const next = new Map(conversations.value);
  next.set(c.id, c);
  conversations.value = next;
  closeKey(`invite-in:${convId}`);
  openWin('room', { convId }, { key: convWindowKey(c) });
}

export async function declineInvite(convId: string): Promise<void> {
  await post(`/api/conversations/${convId}/decline`).catch(() => undefined);
  invites.value = invites.value.filter((i) => i.convId !== convId);
  closeKey(`invite-in:${convId}`);
}

export async function leaveRoom(convId: string): Promise<void> {
  await post(`/api/conversations/${convId}/leave`);
  const c = conversations.value.get(convId);
  const next = new Map(conversations.value);
  next.delete(convId);
  conversations.value = next;
  if (c) closeKey(convWindowKey(c));
}

let lastTyping = new Map<string, { state: string; at: number }>();
export function sendTyping(convId: string, state: 'typing' | 'entered' | 'none'): void {
  const prev = lastTyping.get(convId);
  const now = Date.now();
  if (prev && prev.state === state && (state !== 'typing' || now - prev.at < 4000)) return;
  lastTyping.set(convId, { state, at: now });
  socket?.send({ t: 'typing', convId, state });
}

/** Tells the server whether MOL is on screen, so it knows when to send push notifications instead. */
export function sendVisible(): void {
  socket?.send({ t: 'visible', visible: document.visibilityState === 'visible' });
}

/** A chat a notification asked for before we were signed on; opened once sign-on finishes. */
let pendingConv: string | null = null;

/** Opens a conversation (from a notification tap), or remembers it until you've signed on. */
export function openConversation(convId: string): void {
  const c = me.value ? conversations.value.get(convId) : undefined;
  if (!c) {
    pendingConv = convId;
    return;
  }
  pendingConv = null;
  openWin(c.type === 'im' ? 'im' : 'room', { convId: c.id }, { key: convWindowKey(c) });
}

export function openPendingConversation(): void {
  const id = pendingConv;
  pendingConv = null;
  if (id && conversations.value.has(id)) openConversation(id);
}

/** Sends a raw WebSocket message (games). Dropped while disconnected. */
export function sendWs(msg: ClientWsMsg): void {
  socket?.send(msg);
}

export function sendStatus(): void {
  socket?.send({ t: 'status', away: myAway.value, idleSince: idleSince.value });
}

export function setAway(rich: Rich | null): void {
  myAway.value = rich;
  autoReplied.clear();
  sendStatus();
}

export async function warnUser(userId: string, anonymous: boolean): Promise<number> {
  const r = await post<{ level: number }>('/api/warn', { userId, anonymous });
  return r.level;
}

export async function setBlocked(userId: string, on: boolean): Promise<void> {
  if (on) await put(`/api/blocks/${userId}`);
  else await del(`/api/blocks/${userId}`);
  const next = new Set(blocks.value);
  if (on) next.add(userId);
  else next.delete(userId);
  blocks.value = next;
}
