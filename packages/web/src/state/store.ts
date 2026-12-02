import { SEND_CAPACITY, type SendRate } from '@mol/shared/rate';
import { signal, type Signal } from '@preact/signals';
import type { Identity } from '@mol/shared/crypto';
import type { Content } from '@mol/shared/content';
import type { Conversation, Me, PublicUser, RoomInvite } from '@mol/shared/protocol';
import type { Rich } from '@mol/shared/rich';
import { SOUND_SLOTS, type SoundName } from '../lib/sounds.ts';

export type Mode = 'xp' | 'messenger';

const MODE_KEY = 'mol.mode';

function loadMode(): Mode | null {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return m === 'xp' || m === 'messenger' ? m : null;
  } catch {
    return null;
  }
}

/** Per-device choice between the simulated Windows XP desktop and the touch-friendly MOL Messenger. */
export const mode = signal<Mode | null>(loadMode());

export function setMode(m: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    /* private browsing */
  }
  mode.value = m;
}

export function suggestedMode(): Mode {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return coarse || window.innerWidth < 760 ? 'messenger' : 'xp';
}

export interface Prefs {
  sounds: Record<SoundName, boolean>;
  /** Shared-library sound chosen for each event (library item id); default MOL sound when unset. */
  soundChoice?: Partial<Record<SoundName, string>>;
  font: { font?: Rich['runs'][number]['font']; size?: number; color?: string };
  timestamps: boolean;
  notify: boolean;
  autoAddNew: boolean;
  /** Show 24px instead of 48px buddy icons in the Buddy List. */
  smallListIcons?: boolean;
  /**
   * Light (the default), Dark, or follow the device. Left out of the defaults on purpose: unset means "not
   * chosen yet", so the device's last theme stays on screen while the vault is still loading.
   */
  theme?: 'light' | 'dark' | 'system';
  /** Windows XP colour scheme used with the light theme. Default 'blue'. */
  xpScheme?: 'blue' | 'olive' | 'silver';
}

export interface Vault {
  v: 1;
  groups: { name: string; ids: string[]; collapsed?: boolean }[];
  /** First-seen public keys per user (trust on first use). */
  pins: Record<string, string>;
  known: string[];
  away: { title: string; rich: Rich }[];
  prefs: Prefs;
}

export function defaultVault(): Vault {
  return {
    v: 1,
    groups: [
      { name: 'Buddies', ids: [] },
      { name: 'Family', ids: [] },
      { name: 'Co-Workers', ids: [] },
    ],
    pins: {},
    known: [],
    away: [
      { title: 'Be right back', rich: { runs: [{ text: 'I stepped away from the computer. Be right back!' }] } },
      { title: 'At lunch', rich: { runs: [{ text: 'Out to lunch. Back at ' }, { text: '%t', b: true }, { text: '-ish :-)' }] } },
      { title: 'Sleeping', rich: { runs: [{ text: 'zzz... Sleeping. Leave a message, %n!' }] } },
    ],
    prefs: {
      sounds: Object.fromEntries(SOUND_SLOTS.map((s) => [s.id, true])) as Record<SoundName, boolean>,
      font: {},
      timestamps: false,
      notify: true,
      autoAddNew: true,
    },
  };
}

export interface ChatMsg {
  id: string;
  seq: number;
  convId: string;
  senderId: string;
  createdAt: number;
  content?: Content;
  error?: string;
  pending?: boolean;
  failed?: string;
  /** Local-only status lines like "Bob has signed off." */
  system?: string;
}

export interface Balloon {
  id: number;
  title: string;
  text: string;
  onClick?: () => void;
}

export const me = signal<Me | null>(null);
export const users = signal<Map<string, PublicUser>>(new Map());
export const conversations = signal<Map<string, Conversation>>(new Map());
export const invites = signal<RoomInvite[]>([]);
/** Rooms I asked to join (by link or auto-join) that a member hasn't let me into yet. */
export const myJoins = signal<{ convId: string; name: string; kind: string }[]>([]);
export const typing = signal<Map<string, Map<string, 'typing' | 'entered'>>>(new Map());
export const blocks = signal<Set<string>>(new Set());
export const keyChanged = signal<Set<string>>(new Set());
export const connected = signal(false);
export const vault = signal<Vault>(defaultVault());
export const myAway = signal<Rich | null>(null);
export const idleSince = signal<number | null>(null);
export const balloons = signal<Balloon[]>([]);
/** The server's send-rate bucket for me (see @mol/shared/rate). */
export const sendRate = signal<SendRate>({ tokens: SEND_CAPACITY, cost: 1, at: Date.now() });
export const signOnStage = signal<string | null>(null);

let identity: Identity | null = null;
export const getIdentity = (): Identity => {
  if (!identity) throw new Error('Not signed on');
  return identity;
};
export const setIdentity = (id: Identity | null) => {
  identity = id;
};

const msgSignals = new Map<string, Signal<ChatMsg[]>>();
export function convMessages(convId: string): Signal<ChatMsg[]> {
  let s = msgSignals.get(convId);
  if (!s) {
    s = signal<ChatMsg[]>([]);
    msgSignals.set(convId, s);
  }
  return s;
}
export const historyLoaded = new Set<string>();

export function resetState(): void {
  me.value = null;
  users.value = new Map();
  conversations.value = new Map();
  invites.value = [];
  myJoins.value = [];
  balloons.value = [];
  typing.value = new Map();
  blocks.value = new Set();
  keyChanged.value = new Set();
  connected.value = false;
  vault.value = defaultVault();
  myAway.value = null;
  idleSince.value = null;
  msgSignals.clear();
  historyLoaded.clear();
  identity = null;
}

export function userName(id: string): string {
  const u = users.value.get(id);
  return u ? u.displayName || u.screenName : 'Someone';
}

let balloonSeq = 0;
export function showBalloon(title: string, text: string, onClick?: () => void): void {
  const b = { id: ++balloonSeq, title, text, onClick };
  balloons.value = [...balloons.value.slice(-2), b];
  setTimeout(() => {
    balloons.value = balloons.value.filter((x) => x.id !== b.id);
  }, 6000);
}

export function iconUrl(u: PublicUser | undefined): string | null {
  if (!u || !u.iconVersion) return null;
  return `/api/icons/${u.id}?v=${u.iconVersion}`;
}
