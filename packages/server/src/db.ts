import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/** Version 1: the schema as first deployed. Never edit it; add a migration below instead. */
const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  screen_name TEXT NOT NULL,
  sn_norm TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  kdf TEXT NOT NULL,
  auth_hash TEXT NOT NULL,
  box_pk TEXT NOT NULL,
  sign_pk TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  wrapped_keys TEXT NOT NULL,
  recovery_wrapped TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  profile TEXT,
  icon BLOB,
  icon_type TEXT,
  icon_version INTEGER NOT NULL DEFAULT 0,
  warning REAL NOT NULL DEFAULT 0,
  warning_at INTEGER NOT NULL DEFAULT 0,
  kicked_until INTEGER NOT NULL DEFAULT 0,
  vault TEXT,
  vault_version INTEGER NOT NULL DEFAULT 0,
  reset_hash TEXT,
  reset_expires INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  remember INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  created_by TEXT,
  max_uses INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT,
  im_key TEXT UNIQUE,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  auto_join INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL,
  last_read INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
CREATE TABLE IF NOT EXISTS room_invites (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (conv_id, user_id)
);
CREATE TABLE IF NOT EXISTS epochs (
  id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  ord INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS epochs_conv ON epochs(conv_id, ord);
CREATE TABLE IF NOT EXISTS epoch_keys (
  epoch_id TEXT NOT NULL REFERENCES epochs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  wrapped TEXT NOT NULL,
  PRIMARY KEY (epoch_id, user_id, key_version)
);
CREATE INDEX IF NOT EXISTS epoch_keys_user ON epoch_keys(user_id);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  epoch_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  ct TEXT NOT NULL,
  sig TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conv_id, seq);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  committed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS warn_log (
  warner_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_links (
  id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
-- People waiting to be let into a room. A member's client verifies and admits them (the server can't, it has no keys).
CREATE TABLE IF NOT EXISTS join_requests (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  link_id TEXT,
  proof TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (conv_id, user_id)
);
`;

export type Db = DatabaseSync;

/**
 * Ordered schema migrations. Each runs once, inside a transaction, and must only ADD things
 * (tables, columns, indexes) so existing chats and history are never dropped or rewritten.
 * Steps should be idempotent (IF NOT EXISTS / column checks) in case a database is partly there.
 */
export const MIGRATIONS: { version: number; name: string; up: (db: DatabaseSync) => void }[] = [
  {
    version: 2,
    name: 'shared library',
    up: (db) => {
      db.exec(`
-- Shared library: icons, pictures/GIFs and sounds that everyone on MOL can use (deliberately not E2E).
CREATE TABLE IF NOT EXISTS library (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  shared INTEGER NOT NULL DEFAULT 1,
  category TEXT,
  hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS library_owner_hash ON library(owner_id, hash);
CREATE INDEX IF NOT EXISTS library_kind ON library(kind, created_at);
`);
    },
  },
  {
    version: 3,
    name: 'shared desktop wallpaper',
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS wallpaper_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  position TEXT NOT NULL,
  color TEXT NOT NULL,
  changed_by TEXT,
  action TEXT NOT NULL DEFAULT 'changed',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallpaper_votes (
  history_id INTEGER NOT NULL REFERENCES wallpaper_history(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (history_id, user_id)
);`);
    },
  },
  {
    version: 4,
    name: 'server default sounds',
    up: (db) => {
      // The admin's default sound per slot. The file is a server-owned copy (key sound-default-<slot>-<version>),
      // so it keeps working if the library item it came from is deleted or made private.
      db.exec(`CREATE TABLE IF NOT EXISTS server_sounds (
  slot TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  version INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);`);
    },
  },
  {
    version: 5,
    name: 'display names',
    up: (db) => {
      db.exec(`ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN dn_norm TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_dn_norm ON users(dn_norm) WHERE dn_norm IS NOT NULL;
CREATE TABLE IF NOT EXISTS name_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  old_name TEXT,
  new_name TEXT,
  changed_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS name_changes_user ON name_changes(user_id, created_at);`);
    },
  },
  {
    version: 6,
    name: 'icon picks',
    up: (db) => {
      // Who picked which buddy icon (built-in 'b:<id>' or library 'lib:<id>'), for "Popular" sorting.
      db.exec(`CREATE TABLE IF NOT EXISTS icon_picks (
  key TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  n INTEGER NOT NULL DEFAULT 1,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (key, user_id)
);`);
    },
  },
  {
    version: 7,
    name: 'game scores',
    up: (db) => {
      // Results of public (server-run) game rounds, for the day/week leaderboards.
      db.exec(`CREATE TABLE IF NOT EXISTS game_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  round INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place INTEGER NOT NULL,
  players INTEGER NOT NULL,
  score TEXT NOT NULL,
  value REAL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS game_scores_game ON game_scores(game, mode, at);`);
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS.reduce((v, m) => Math.max(v, m.version), 1);

export function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
}

export interface MigrationResult {
  from: number;
  to: number;
  backup: string | null;
}

/** Brings the database up to SCHEMA_VERSION, taking a VACUUM INTO backup first when anything is pending. */
export function migrate(db: DatabaseSync, backupDir: string | null): MigrationResult {
  let version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const hasData = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (version === 0) {
    // Fresh database, or one created before versioning existed (that one is version 1).
    db.exec(SCHEMA_V1);
    db.exec('PRAGMA user_version = 1');
    version = 1;
  }
  const pending = MIGRATIONS.filter((m) => m.version > version).sort((a, b) => a.version - b.version);
  const result: MigrationResult = { from: version, to: version, backup: null };
  if (!pending.length) return result;
  if (hasData && backupDir) {
    fs.mkdirSync(backupDir, { recursive: true });
    const file = path.join(backupDir, `mol-v${version}-before-v${pending[pending.length - 1].version}-${Date.now()}.db`);
    db.prepare('VACUUM INTO ?').run(file);
    result.backup = file;
    pruneLocalBackups(backupDir, 5);
  }
  for (const m of pending) {
    tx(db, () => {
      m.up(db);
      db.exec(`PRAGMA user_version = ${m.version}`);
    });
    result.to = m.version;
  }
  return result;
}

function pruneLocalBackups(dir: string, keep: number): void {
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('mol-v') && f.endsWith('.db')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
}

export function openDb(dataDir: string | ':memory:'): { db: Db; migration: MigrationResult } {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    fs.mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, 'mol.db');
  }
  const db = new DatabaseSync(file);
  // App Service's /home is a network share, where WAL is unsafe; the classic rollback journal works there.
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const migration = migrate(db, dataDir === ':memory:' ? null : path.join(dataDir, 'backups'));
  return { db, migration };
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getSetting(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  );
}
