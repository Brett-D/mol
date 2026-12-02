import { z } from 'zod';
import { RichSchema, type Rich } from './rich.ts';

const b64 = (max: number) => z.string().max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/);
const id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);

export const KdfSchema = z.object({
  alg: z.literal('argon2id13'),
  ops: z.number().int().min(1).max(10),
  mem: z.number().int().min(8 * 1024 * 1024).max(1024 * 1024 * 1024),
});
export type Kdf = z.infer<typeof KdfSchema>;

export const RecoverySchema = z.object({ wrapped: b64(4096), auth: b64(64) });

export const SignupBody = z.object({
  screenName: z.string().min(3).max(16),
  salt: b64(64),
  kdf: KdfSchema,
  authKey: b64(64),
  boxPk: b64(64),
  signPk: b64(64),
  wrappedKeys: b64(4096),
  recovery: RecoverySchema,
  invite: z.string().max(64).optional(),
  signupToken: z.string().max(64).optional(),
  adminCode: z.string().max(128).optional(),
  /** A room share link id also works as a sign-up invite while it's valid. */
  roomLink: z.string().max(64).optional(),
  device: z.string().max(80).default('Browser'),
  remember: z.boolean().default(false),
});

export const PreloginBody = z.object({ screenName: z.string().min(1).max(32) });

export const LoginBody = z.object({
  screenName: z.string().min(1).max(32),
  authKey: b64(64),
  device: z.string().max(80).default('Browser'),
  remember: z.boolean().default(false),
});

export const PasswordBody = z.object({
  oldAuthKey: b64(64),
  salt: b64(64),
  kdf: KdfSchema,
  authKey: b64(64),
  wrappedKeys: b64(4096),
});

export const RecoveryUpdateBody = z.object({ authKey: b64(64), recovery: RecoverySchema });

export const RecoverStartBody = z.object({ screenName: z.string().min(1).max(32), recoveryAuth: b64(64) });
export const RecoverFinishBody = RecoverStartBody.extend({
  salt: b64(64),
  kdf: KdfSchema,
  authKey: b64(64),
  wrappedKeys: b64(4096),
  recovery: RecoverySchema,
});

/** Admin-issued reset: the user picks a new password and gets brand-new keys (old history is lost). */
export const ResetFinishBody = z.object({
  resetToken: z.string().min(16).max(128),
  salt: b64(64),
  kdf: KdfSchema,
  authKey: b64(64),
  boxPk: b64(64),
  signPk: b64(64),
  wrappedKeys: b64(4096),
  recovery: RecoverySchema,
});

export const VaultBody = z.object({ vault: b64(512 * 1024), version: z.number().int().min(0) });

export const ProfileBody = z.object({ profile: RichSchema });

export const WrapSchema = z.object({ userId: id, keyVersion: z.number().int().min(1), wrapped: b64(512) });
export const EpochBody = z.object({ id, wraps: z.array(WrapSchema).min(1).max(200) });

export const ImBody = z.object({ userId: id });
export const RoomBody = z.object({ name: z.string().min(1).max(48), epoch: EpochBody });
export const InviteBody = z.object({
  userId: id,
  message: z.string().max(300).default(''),
  wraps: z
    .array(z.object({ epochId: id, keyVersion: z.number().int().min(1), wrapped: b64(512) }))
    .max(5000),
});

export const MessageBody = z.object({
  id,
  epochId: id,
  nonce: b64(64),
  ct: b64(96 * 1024),
  sig: b64(128),
});

export const LinkCreateBody = z.object({ id, expiresDays: z.number().int().min(1).max(30).default(7) });
export const JoinBody = z.object({ proof: b64(128) });
export const AdmitBody = z.object({
  userId: id,
  wraps: z
    .array(z.object({ epochId: id, keyVersion: z.number().int().min(1), wrapped: b64(512) }))
    .max(5000),
});
export const AdminRoomPatch = z.object({ autoJoin: z.boolean() });

export const ReadBody = z.object({ seq: z.number().int().min(0) });
export const WarnBody = z.object({ userId: id, anonymous: z.boolean().default(false) });
export const FileCreateBody = z.object({ convId: id, size: z.number().int().min(1) });
export const FileCommitBody = z.object({ blocks: z.number().int().min(1).max(2000) });
export const PushSubBody = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({ p256dh: z.string().max(256), auth: z.string().max(128) }),
});

export const AdminUserPatch = z.object({ disabled: z.boolean().optional(), isAdmin: z.boolean().optional() });
export const AdminInviteBody = z.object({
  maxUses: z.number().int().min(1).max(100).default(1),
  expiresDays: z.number().int().min(1).max(365).default(14),
  note: z.string().max(100).default(''),
});
export const SignupModes = ['invite', 'open', 'both', 'closed'] as const;
export type SignupMode = (typeof SignupModes)[number];
export const AdminSettingsBody = z.object({
  signupMode: z.enum(SignupModes).optional(),
  /** GIF search through GIPHY (only works when the server has a GIPHY_API_KEY). */
  gifSearch: z.boolean().optional(),
  gifRating: z.enum(['g', 'pg', 'pg-13', 'r']).optional(),
});
export const AdminPurgeBody = z.object({ before: z.number().int().min(0), files: z.boolean().default(true) });

/** Away messages and idle state are shared with everyone (like the original service), so they are plaintext. */
export const StatusSchema = z.object({
  away: RichSchema.nullable(),
  idleSince: z.number().int().nullable(),
});

export const ClientWs = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ping') }),
  z.object({ t: z.literal('typing'), convId: id, state: z.enum(['typing', 'entered', 'none']) }),
  z.object({ t: z.literal('status'), away: RichSchema.nullable(), idleSince: z.number().int().nullable() }),
  /** Whether this tab is on screen; people get push notifications when none of their tabs are. */
  z.object({ t: z.literal('visible'), visible: z.boolean() }),
  /**
   * Live game traffic: encrypted and signed with the conversation's key like a message, forwarded to
   * the members who are online, and never stored.
   */
  z.object({
    t: z.literal('relay'),
    convId: id,
    id: z.string().min(8).max(64),
    epochId: z.string().max(64),
    nonce: z.string().max(64),
    ct: z.string().max(8192),
    sig: z.string().max(128),
  }),
  /** Public (server-run) games, see docs/games-api.md. room = 'public' or a chat invite's session id. */
  z.object({ t: z.literal('pg-join'), game: z.string().max(32), room: z.string().max(64).default('public'), mode: z.string().max(32).optional() }),
  z.object({ t: z.literal('pg-leave'), game: z.string().max(32), room: z.string().max(64).default('public') }),
  z.object({ t: z.literal('pg-in'), game: z.string().max(32), room: z.string().max(64).default('public'), input: z.unknown() }),
]);
export type ClientWsMsg = z.infer<typeof ClientWs>;

// ---- Response types ----

export interface Presence {
  online: boolean;
  away: Rich | null;
  idleSince: number | null;
  warning: number;
}

export interface PublicUser {
  id: string;
  /** The login name; Get Info always shows it. */
  screenName: string;
  /** What everyone sees (defaults to the screen name). */
  displayName: string;
  boxPk: string;
  signPk: string;
  keyVersion: number;
  iconVersion: number;
  createdAt: number;
  isAdmin: boolean;
  presence: Presence;
}

export interface Me {
  id: string;
  screenName: string;
  displayName: string;
  isAdmin: boolean;
  warning: number;
  keyVersion: number;
}

export interface Conversation {
  id: string;
  type: 'im' | 'room';
  name: string | null;
  createdBy: string;
  createdAt: number;
  members: string[];
  pending: string[];
  lastSeq: number;
  lastRead: number;
}

export interface WireMessage {
  seq: number;
  id: string;
  convId: string;
  senderId: string;
  epochId: string;
  nonce: string;
  ct: string;
  sig: string;
  createdAt: number;
}

export interface EpochKeyRow {
  epochId: string;
  creatorId: string;
  createdAt: number;
  keyVersion: number;
  wrapped: string;
}

export interface ConvState {
  recipients: { userId: string; keyVersion: number }[];
  latestEpoch: { id: string; creatorId: string; covered: { userId: string; keyVersion: number }[] } | null;
}

export interface RoomInvite {
  convId: string;
  name: string;
  inviterId: string;
  message: string;
  createdAt: number;
}

export interface JoinRequest {
  convId: string;
  userId: string;
  kind: 'link' | 'auto';
  linkId: string | null;
  proof: string | null;
  createdAt: number;
}

export interface RoomLink {
  id: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
}

/** Every sound event (slot). The web client adds labels; the server uses this to validate admin defaults. */
export const SOUND_SLOT_IDS = [
  'door-open',
  'door-close',
  'im-receive',
  'im-send',
  'newmail',
  'chat-in',
  'invite',
  'file',
  'warn',
  'drop',
  'moo',
  'cash',
  'voice-start',
  'voice-end',
  'voice-stop',
  'welcome',
  'goodbye',
  'gotmail',
] as const;
export type SoundSlotId = (typeof SOUND_SLOT_IDS)[number];

/** The admin's default for one slot. Its file lives at /api/sounds/defaults/<slot>?v=<version>. */
export interface ServerSound {
  name: string;
  version: number;
}
export type ServerSounds = Partial<Record<SoundSlotId, ServerSound>>;

// ---- Public (server-run) games: docs/games-api.md ----

export type PgPhase = 'waiting' | 'countdown' | 'playing' | 'results';

export interface PgPlayer {
  id: string;
  name: string;
  team?: number;
}

export interface PgLobbyState {
  game: string;
  room: string;
  mode: string;
  phase: PgPhase;
  /** Everyone in the lobby (playing or waiting/spectating). */
  members: PgPlayer[];
  /** Who's in the current round. */
  playing: string[];
  countdownEndsAt: number | null;
  /** The coming round's seed, known from the countdown on (so clients can build the course early). */
  seed?: number | null;
  round: number;
  /** Last round's ranking (shown during 'results'). */
  results: { id: string; score: string }[] | null;
  min: number;
  max: number;
  tickHz: number;
}

/** Who's in each public lobby, for the Games folder and the "N people are skiing" toast. */
export interface PgSummary {
  game: string;
  members: number;
  phase: PgPhase;
}

export const WALLPAPER_BUILTINS = ['hills', 'dunes', 'night', 'ocean', 'autumn', 'mol'] as const;
export const WallpaperPositions = ['center', 'tile', 'stretch', 'fill'] as const;
export const WallpaperBody = z.object({
  /** 'builtin:<name>', 'lib:<library id>' or 'none' (solid colour). */
  source: z.string().max(80).regex(/^(none|builtin:[a-z]+|lib:[A-Za-z0-9_-]{8,64})$/),
  position: z.enum(WallpaperPositions),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export const AdminWallpaperBody = z.object({
  locked: z.boolean().optional(),
  cooldownMin: z.number().int().min(0).max(1440).optional(),
  threshold: z.number().int().min(1).max(100).optional(),
});

export const NamesBody = z.object({
  /** null puts your screen name back. */
  displayName: z.string().max(80).nullable().optional(),
  /** Same screen name with different capitals or spaces (AIM's \"Format Screen Name\"). */
  screenName: z.string().max(32).optional(),
});

export const LibraryVisibilityBody = z.object({
  ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)).min(1).max(500),
  shared: z.boolean(),
});

export interface WallpaperEntry {
  id: number;
  source: string;
  position: (typeof WallpaperPositions)[number];
  color: string;
  changedBy: string | null;
  action: 'changed' | 'restored' | 'undone' | 'reverted' | 'admin';
  createdAt: number;
}

export interface WallpaperState {
  current: WallpaperEntry | null;
  votes: number;
  /** Thumbs-downs needed right now (the setting, or a majority of people online if that is smaller). */
  threshold: number;
  /** The admin's configured number of thumbs-downs. */
  voteSetting: number;
  locked: boolean;
  cooldownMin: number;
}

export interface UploadTarget {
  kind: 'local' | 'blob';
  /** Base URL. For blob: SAS URL of the blob; for local: /api/files/:id/blocks */
  url: string;
}

export type ServerWsMsg =
  | { t: 'hello'; me: Me }
  | { t: 'pong' }
  | { t: 'presence'; userId: string; presence: Presence }
  | { t: 'user'; user: PublicUser }
  | { t: 'msg'; msg: WireMessage }
  | { t: 'typing'; convId: string; userId: string; state: 'typing' | 'entered' | 'none' }
  | { t: 'conv'; conv: Conversation }
  | { t: 'conv-gone'; convId: string }
  | { t: 'invite'; invite: RoomInvite }
  | { t: 'join-request'; convId: string }
  | { t: 'sound-defaults'; defaults: ServerSounds }
  | { t: 'pg-lobby'; lobby: PgLobbyState }
  | { t: 'pg-snap'; game: string; room: string; tick: number; snap: unknown }
  | { t: 'pg-event'; game: string; room: string; event: Record<string, unknown> }
  | { t: 'pg-summary'; games: PgSummary[] }
  /** This account left a lobby because one of its tabs/devices joined another one. */
  | { t: 'pg-left'; game: string; room: string }
  /** Joining a lobby failed. */
  | { t: 'pg-error'; game: string; room: string; code: 'full' | 'no_such_game' }
  | { t: 'relay'; convId: string; senderId: string; id: string; epochId: string; nonce: string; ct: string; sig: string }
  /** Your send-rate bucket after a send (drives the bars under Send). */
  | { t: 'rate'; tokens: number; cost: number; at: number }
  | { t: 'library'; id: string; kind: 'icon' | 'picture' | 'sound'; ownerId: string; shared: boolean; gone?: boolean }
  | { t: 'wallpaper'; state: WallpaperState; by: string | null; action: WallpaperEntry['action'] | 'voted' | 'settings' }
  | { t: 'warned'; level: number; by: string | null }
  | { t: 'kicked'; until: number }
  | { t: 'error'; code: string };

