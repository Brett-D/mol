import {
  DEFAULT_KDF,
  deriveFromPassword,
  identityFromRaw,
  makeRecovery,
  newIdentity,
  newRecoveryCode,
  newSalt,
  recoveryKeys,
  unwrapIdentity,
  wrapIdentity,
  type Identity,
} from '@mol/shared/crypto';
import { toB64 } from '@mol/shared/b64';
import type { Kdf, Me } from '@mol/shared/protocol';
import { ApiError, get, post } from '../lib/api.ts';
import { clearIdentity, loadIdentity, saveIdentity } from '../lib/keystore.ts';
import { Socket } from '../lib/socket.ts';
import {
  convWindowKey,
  createLobby,
  handleServerMessage,
  joinViaLink,
  processJoinRequests,
  refreshMyJoins,
  refreshBlocks,
  refreshConversations,
  refreshUsers,
  resetChatState,
  sendStatus,
  sendVisible,
  markConnected,
  openPendingConversation,
  setSocket,
  sound,
  syncMissed,
  unreadTotal,
} from './chat.ts';
import { connected, conversations, getIdentity, idleSince, me, resetState, setIdentity, showBalloon, signOnStage } from './store.ts';
import { flushVault, loadVault, resetVaultState, VaultLockedError } from './vault.ts';
import { loadWallpaper } from './wallpaper.ts';
import { loadServerSounds } from '../lib/sounds.ts';
import { closeAll, openWin } from './windows.ts';

let socket: Socket | null = null;
let idleTimer: ReturnType<typeof setInterval> | null = null;
let lastActivity = Date.now();
const IDLE_AFTER = 10 * 60 * 1000;

const REMEMBER_KEY = 'mol.names';
const AUTO_KEY = 'mol.autologin';

export function rememberedNames(): string[] {
  try {
    return JSON.parse(localStorage.getItem(REMEMBER_KEY) ?? '[]');
  } catch {
    return [];
  }
}

function rememberName(name: string): void {
  const list = [name, ...rememberedNames().filter((n) => n.toLowerCase() !== name.toLowerCase())].slice(0, 5);
  localStorage.setItem(REMEMBER_KEY, JSON.stringify(list));
}

export function autoLogin(): boolean {
  return localStorage.getItem(AUTO_KEY) === '1';
}

function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

const tick = () => new Promise((r) => setTimeout(r, 30));

async function derive(password: string, salt: string, kdf: Kdf) {
  await tick();
  return deriveFromPassword(password, salt, kdf);
}

export interface SignupInput {
  screenName: string;
  password: string;
  invite?: string;
  signupToken?: string;
  adminCode?: string;
  remember: boolean;
}

const JOIN_KEY = 'mol.join';

/** Saves a room link from the address bar (?room=<id>#<secret>) so it survives sign-on or sign-up. */
export function capturePendingJoin(): void {
  const q = new URLSearchParams(location.search);
  const linkId = q.get('room');
  const secret = location.hash.slice(1);
  if (!linkId || !secret) return;
  sessionStorage.setItem(JOIN_KEY, JSON.stringify({ linkId, secret }));
  q.delete('room');
  history.replaceState(null, '', location.pathname + (q.size ? `?${q}` : ''));
}

export function pendingJoin(): { linkId: string; secret: string } | null {
  try {
    return JSON.parse(sessionStorage.getItem(JOIN_KEY) ?? 'null');
  } catch {
    return null;
  }
}

async function finishPendingJoin(): Promise<void> {
  const pj = pendingJoin();
  if (!pj) return;
  sessionStorage.removeItem(JOIN_KEY);
  try {
    const r = await joinViaLink(pj.linkId, pj.secret);
    const c = conversations.value.get(r.convId);
    // A member may have let us in before this request even returned; open the room if we're already in it.
    if (c && c.members.includes(me.value?.id ?? '')) openWin('room', { convId: c.id }, { key: convWindowKey(c) });
    else showBalloon(`Joining ${r.name}`, "A member's MOL lets you in automatically as soon as one of them is online.");
  } catch (e) {
    openWin('alert', { title: 'Chat room link', text: e instanceof ApiError && e.code === 'link_expired' ? 'That chat room link has expired or was turned off. Ask for a new one.' : String(e) }, { key: 'alert:join' });
  }
}

/** Creates the account and returns the one-time recovery code to show the user. */
export async function signup(input: SignupInput): Promise<string> {
  signOnStage.value = 'Creating your keys...';
  try {
    const identity = newIdentity();
    const salt = newSalt();
    const { authKey, wrapKey } = await derive(input.password, salt, DEFAULT_KDF);
    const code = newRecoveryCode();
    const r = await post<{ me: Me }>('/api/auth/signup', {
      screenName: input.screenName.trim(),
      salt,
      kdf: DEFAULT_KDF,
      authKey: toB64(authKey),
      boxPk: toB64(identity.boxPk),
      signPk: toB64(identity.signPk),
      wrappedKeys: wrapIdentity(identity, wrapKey),
      recovery: makeRecovery(identity, code),
      invite: input.invite || undefined,
      signupToken: input.signupToken || undefined,
      adminCode: input.adminCode || undefined,
      roomLink: pendingJoin()?.linkId,
      device: deviceName(),
      remember: input.remember,
    });
    await start(r.me, identity, input.remember, true);
    if (input.adminCode) void createLobby().catch(() => undefined);
    return code;
  } finally {
    signOnStage.value = null;
  }
}

export async function signOn(screenName: string, password: string, remember: boolean, auto: boolean): Promise<void> {
  try {
    signOnStage.value = 'Connecting...';
    const pre = await post<{ salt: string; kdf: Kdf }>('/api/auth/prelogin', { screenName });
    signOnStage.value = 'Verifying screen name and password...';
    const { authKey, wrapKey } = await derive(password, pre.salt, pre.kdf);
    const r = await post<{ me: Me; wrappedKeys: string }>('/api/auth/login', {
      screenName,
      authKey: toB64(authKey),
      device: deviceName(),
      remember,
    });
    signOnStage.value = 'Starting services...';
    const identity = unwrapIdentity(r.wrappedKeys, wrapKey);
    localStorage.setItem(AUTO_KEY, remember && auto ? '1' : '0');
    await start(r.me, identity, remember, false);
  } finally {
    signOnStage.value = null;
  }
}

/**
 * Signs back in with this device's saved keys if the session cookie is still valid.
 * opts carries the Sign On checkboxes so un-ticking them takes effect.
 */
export async function resume(opts: { remember?: boolean; auto?: boolean } = {}): Promise<boolean> {
  const saved = await loadIdentity();
  if (!saved) return false;
  try {
    const r = await get<{ me: Me }>('/api/me');
    if (r.me.id !== saved.userId) return false;
    const remember = opts.remember ?? true;
    if (opts.auto !== undefined) localStorage.setItem(AUTO_KEY, remember && opts.auto ? '1' : '0');
    await start(r.me, identityFromRaw(saved.raw), remember, false);
    return true;
  } catch (e) {
    if (e instanceof VaultLockedError) throw e;
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) await clearIdentity();
    return false;
  } finally {
    saved.raw.fill(0);
  }
}

async function start(m: Me, identity: Identity, remember: boolean, fresh: boolean): Promise<void> {
  setIdentity(identity);
  me.value = m;
  rememberName(m.screenName);
  if (remember) await saveIdentity(m.id, m.screenName, identity);
  else await clearIdentity();
  let hadVault: boolean;
  try {
    hadVault = await loadVault();
  } catch (e) {
    // Fail closed: never continue with an empty buddy list and no trusted keys.
    await post('/api/auth/logout').catch(() => undefined);
    await clearIdentity();
    resetChatState();
    resetVaultState();
    resetState();
    throw e;
  }
  await refreshUsers(fresh || !hadVault);
  await Promise.all([refreshConversations(), refreshBlocks()]);
  closeAll();
  openWin('buddylist');
  openPendingConversation();
  connect();
  trackIdle();
  if (!fresh)
    void syncMissed(true)
      .then(() => unreadTotal() > 0 && sound('gotmail'))
      .catch(() => undefined);
  void refreshMyJoins().then(finishPendingJoin);
  void processJoinRequests();
  void loadWallpaper().catch(() => undefined);
  void flushVault().catch(() => undefined);
  sound('door-open');
  setTimeout(() => sound('welcome'), 700);
}

function connect(): void {
  socket?.stop();
  socket = new Socket(
    (msg) => handleServerMessage(msg, kicked),
    () => {
      markConnected();
      window.dispatchEvent(new Event('mol:reconnected'));
      sendStatus();
      sendVisible();
      void processJoinRequests();
      void refreshUsers().catch(() => undefined);
      void loadWallpaper().catch(() => undefined);
      void loadServerSounds();
      void refreshConversations()
        .then(() => syncMissed())
        .catch(() => undefined);
    },
    (on, code) => {
      if (!on && connected.value && code !== 1000 && (code ?? 0) < 4001) sound('drop');
      connected.value = on;
      if (!on && code === 4001) void signOff(false);
      if (!on && code === 4003)
        void signOff(false).then(() =>
          openWin('alert', { title: 'Signed off', text: 'Your MOL account was disabled or removed by an admin.' }, { key: 'alert:disabled' }),
        );
    },
  );
  setSocket(socket);
  socket.start();
}

function kicked(until: number): void {
  const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
  void signOff(false).then(() =>
    openWin('alert', {
      title: 'Signed off',
      text: `Your warning level reached 100%, so you were signed off. You can sign back on in about ${mins} minute${mins === 1 ? '' : 's'}.`,
    }),
  );
}

document.addEventListener('visibilitychange', () => sendVisible());

function trackIdle(): void {
  const bump = () => {
    lastActivity = Date.now();
    if (idleSince.value !== null) {
      idleSince.value = null;
      sendStatus();
    }
  };
  for (const ev of ['pointerdown', 'keydown', 'pointermove', 'touchstart']) window.addEventListener(ev, bump, { passive: true });
  if (idleTimer) clearInterval(idleTimer);
  idleTimer = setInterval(() => {
    if (idleSince.value === null && Date.now() - lastActivity > IDLE_AFTER) {
      idleSince.value = lastActivity;
      sendStatus();
    }
  }, 30_000);
}

export async function signOff(callServer = true): Promise<void> {
  if (callServer && me.value) sound('goodbye');
  await flushVault().catch(() => undefined);
  if (callServer) await post('/api/auth/logout').catch(() => undefined);
  if (callServer) {
    await clearIdentity();
    localStorage.setItem(AUTO_KEY, '0');
  }
  socket?.stop();
  socket = null;
  setSocket(null);
  if (idleTimer) clearInterval(idleTimer);
  resetChatState();
  resetVaultState();
  resetState();
  closeAll();
  openWin('signon');
}

export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  const m = me.value!;
  const pre = await post<{ salt: string; kdf: Kdf }>('/api/auth/prelogin', { screenName: m.screenName });
  const old = await derive(oldPassword, pre.salt, pre.kdf);
  const salt = newSalt();
  const next = await derive(newPassword, salt, DEFAULT_KDF);
  await post('/api/auth/password', {
    oldAuthKey: toB64(old.authKey),
    salt,
    kdf: DEFAULT_KDF,
    authKey: toB64(next.authKey),
    wrappedKeys: wrapIdentity(getIdentity(), next.wrapKey),
  });
}

/** Makes a new recovery code (the old one stops working). Needs the current password. */
export async function regenerateRecovery(password: string): Promise<string> {
  const m = me.value!;
  const pre = await post<{ salt: string; kdf: Kdf }>('/api/auth/prelogin', { screenName: m.screenName });
  const { authKey } = await derive(password, pre.salt, pre.kdf);
  const code = newRecoveryCode();
  await post('/api/auth/recovery', { authKey: toB64(authKey), recovery: makeRecovery(getIdentity(), code) });
  return code;
}

/** Forgot password: the recovery code unlocks the same keys, so all history stays readable. */
export async function recoverAccount(screenName: string, code: string, newPassword: string): Promise<string> {
  const rk = recoveryKeys(code);
  const start1 = await post<{ recoveryWrapped: string }>('/api/auth/recover/start', {
    screenName,
    recoveryAuth: toB64(rk.authKey),
  });
  const identity = unwrapIdentity(start1.recoveryWrapped, rk.wrapKey);
  const salt = newSalt();
  const { authKey, wrapKey } = await derive(newPassword, salt, DEFAULT_KDF);
  const newCode = newRecoveryCode();
  const r = await post<{ me: Me }>('/api/auth/recover/finish', {
    screenName,
    recoveryAuth: toB64(rk.authKey),
    salt,
    kdf: DEFAULT_KDF,
    authKey: toB64(authKey),
    wrappedKeys: wrapIdentity(identity, wrapKey),
    recovery: makeRecovery(identity, newCode),
  });
  await start(r.me, identity, false, false);
  return newCode;
}

/** Admin reset link: brand-new keys, so older messages can no longer be decrypted. */
export async function finishReset(token: string, newPassword: string): Promise<string> {
  const identity = newIdentity();
  const salt = newSalt();
  const { authKey, wrapKey } = await derive(newPassword, salt, DEFAULT_KDF);
  const code = newRecoveryCode();
  const r = await post<{ me: Me }>('/api/auth/reset/finish', {
    resetToken: token,
    salt,
    kdf: DEFAULT_KDF,
    authKey: toB64(authKey),
    boxPk: toB64(identity.boxPk),
    signPk: toB64(identity.signPk),
    wrappedKeys: wrapIdentity(identity, wrapKey),
    recovery: makeRecovery(identity, code),
  });
  await start(r.me, identity, false, true);
  return code;
}

export async function enablePush(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await get<{ publicKey: string }>('/api/push/key');
  const pad = '='.repeat((4 - (publicKey.length % 4)) % 4);
  const raw = atob((publicKey + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  await post('/api/push/subscribe', sub.toJSON());
  return true;
}
