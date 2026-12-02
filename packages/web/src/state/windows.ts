import { computed, signal } from '@preact/signals';

export type WinKind =
  | 'signon'
  | 'signup'
  | 'recover'
  | 'reset'
  | 'recovery-code'
  | 'buddylist'
  | 'im'
  | 'room'
  | 'info'
  | 'away'
  | 'prefs'
  | 'admin'
  | 'addbuddy'
  | 'newroom'
  | 'invite'
  | 'invite-in'
  | 'alert'
  | 'readme'
  | 'computer'
  | 'recycle'
  | 'profile'
  | 'password'
  | 'chats'
  | 'about'
  | 'roomlink'
  | 'display'
  | 'uploads'
  | 'notify'
  | 'picture'
  | 'games'
  | 'game';

export interface Win {
  id: string;
  kind: WinKind;
  key: string;
  props: Record<string, any>;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  min: boolean;
  max: boolean;
  flash: boolean;
}

const SIZES: Partial<Record<WinKind, [number, number]>> = {
  signon: [300, 470],
  signup: [360, 470],
  recover: [360, 400],
  reset: [360, 420],
  'recovery-code': [420, 330],
  buddylist: [270, 560],
  im: [600, 460],
  room: [660, 480],
  info: [380, 420],
  away: [420, 420],
  prefs: [460, 480],
  admin: [640, 520],
  addbuddy: [340, 380],
  newroom: [340, 300],
  invite: [360, 380],
  'invite-in': [340, 220],
  alert: [320, 160],
  readme: [520, 440],
  computer: [460, 340],
  recycle: [380, 260],
  profile: [640, 560],
  password: [340, 300],
  chats: [320, 420],
  about: [320, 330],
  roomlink: [420, 400],
  display: [420, 540],
  uploads: [480, 460],
  notify: [420, 420],
  picture: [680, 540],
  games: [460, 380],
};

export const wins = signal<Win[]>([]);
let seq = 0;
let zTop = 10;

/** Phones show one screen at a time: the newest open window that isn't a tab (Buddy List, Chats). */
export const PHONE_TAB_KINDS: ReadonlySet<WinKind> = new Set<WinKind>(['buddylist', 'chats']);
export const phoneTopWin = computed(() => {
  const stack = wins.value.filter((w) => !w.min && !PHONE_TAB_KINDS.has(w.kind));
  return stack.length ? stack.reduce((a, b) => (a.z > b.z ? a : b)) : null;
});

export const activeWin = computed(() => {
  const visible = wins.value.filter((w) => !w.min);
  return visible.length ? visible.reduce((a, b) => (a.z > b.z ? a : b)) : null;
});

function place(kind: WinKind, w: number, h: number): { x: number; y: number } {
  const vw = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 768 : window.innerHeight - 30;
  if (kind === 'buddylist') return { x: Math.max(8, vw - w - 24), y: 16 };
  if (kind === 'signon') return { x: Math.max(8, vw - w - 40), y: Math.max(8, (vh - h) / 2 - 40) };
  const n = wins.value.length % 8;
  return {
    x: Math.max(8, Math.min(vw - w - 8, (vw - w) / 2 - 120 + n * 26)),
    y: Math.max(8, Math.min(vh - h - 8, (vh - h) / 2 - 60 + n * 26)),
  };
}

/** Must-acknowledge dialogs (the recovery code) stay above every other window until they're closed. */
const ON_TOP: ReadonlySet<WinKind> = new Set<WinKind>(['recovery-code']);
const onTopWin = () => wins.value.find((w) => ON_TOP.has(w.kind));

/** After raising a window, lifts the must-acknowledge dialog (if any) back above it. */
function keepOnTop(raised: string): void {
  const top = onTopWin();
  if (top && top.id !== raised) updateWin(top.id, { z: ++zTop });
}

export function openWin(
  kind: WinKind,
  props: Record<string, any> = {},
  opts: { key?: string; focus?: boolean; flash?: boolean; size?: [number, number] } = {},
): Win {
  const key = opts.key ?? kind;
  const existing = wins.value.find((w) => w.key === key);
  if (existing) {
    if (opts.focus !== false) focusWin(existing.id);
    else if (opts.flash) flashWin(existing.id, true);
    if (Object.keys(props).length) updateWin(existing.id, { props: { ...existing.props, ...props } });
    return wins.value.find((w) => w.id === existing.id)!;
  }
  const [w, h] = opts.size ?? SIZES[kind] ?? [400, 320];
  const vw = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 768 : window.innerHeight - 30;
  const ww = Math.min(w, vw - 16);
  const hh = Math.min(h, vh - 16);
  // Windows that open while the recovery code is showing (e.g. a room from a share link) go behind it.
  const focus = opts.focus !== false && (ON_TOP.has(kind) || !onTopWin());
  // A background window goes just under the active one (which is lifted above it), never on top.
  const active = focus ? null : activeWin.value;
  const win: Win = {
    id: `w${++seq}`,
    kind,
    key,
    props,
    ...place(kind, ww, hh),
    w: ww,
    h: hh,
    z: ++zTop,
    min: false,
    max: false,
    flash: !!opts.flash,
  };
  wins.value = [...wins.value, win].map((w) => (active && w.id === active.id ? { ...w, z: ++zTop } : w));
  return win;
}

export function updateWin(id: string, patch: Partial<Win>): void {
  wins.value = wins.value.map((w) => (w.id === id ? { ...w, ...patch } : w));
}

export function focusWin(id: string): void {
  const w = wins.value.find((x) => x.id === id);
  if (!w) return;
  if (w.z === zTop && !w.min && !w.flash) return;
  updateWin(id, { z: ++zTop, min: false, flash: false });
  keepOnTop(id);
}

export function closeWin(id: string): void {
  wins.value = wins.value.filter((w) => w.id !== id);
}

export function closeKind(kind: WinKind): void {
  wins.value = wins.value.filter((w) => w.kind !== kind);
}

export function closeKey(key: string): void {
  wins.value = wins.value.filter((w) => w.key !== key);
}

export function minimizeWin(id: string): void {
  updateWin(id, { min: true });
}

export function toggleMax(id: string): void {
  const w = wins.value.find((x) => x.id === id);
  if (w) {
    updateWin(id, { max: !w.max, z: ++zTop });
    keepOnTop(id);
  }
}

export function flashWin(id: string, on: boolean): void {
  updateWin(id, { flash: on });
}

export function findWin(key: string): Win | undefined {
  return wins.value.find((w) => w.key === key);
}

export function closeAll(): void {
  wins.value = [];
}
