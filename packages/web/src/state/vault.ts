import { openVault, sealVault, vaultKey } from '@mol/shared/crypto';
import type { PublicUser } from '@mol/shared/protocol';
import { api, ApiError, get } from '../lib/api.ts';
import { defaultVault, getIdentity, keyChanged, me, type Vault, vault } from './store.ts';

let version = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Edits not yet confirmed by the server. They stay queued until a save succeeds. */
let pending: ((v: Vault) => Vault)[] = [];
let flushing: Promise<void> | null = null;

export class VaultLockedError extends Error {
  constructor() {
    super("Your buddy list and trusted keys couldn't be unlocked, so MOL stopped to keep them safe. Please contact a MOL admin.");
  }
}

function migrate(v: Partial<Vault>): Vault {
  const d = defaultVault();
  return {
    ...d,
    ...v,
    prefs: { ...d.prefs, ...(v.prefs ?? {}), sounds: { ...d.prefs.sounds, ...(v.prefs?.sounds ?? {}) } },
  } as Vault;
}

/** Fetches and decrypts the server copy. Throws VaultLockedError rather than silently starting over. */
async function fetchVault(): Promise<Vault | null> {
  const r = await get<{ vault: string | null; version: number }>('/api/vault');
  version = r.version;
  if (!r.vault) return null;
  try {
    return migrate(openVault<Vault>(r.vault, vaultKey(getIdentity())));
  } catch {
    throw new VaultLockedError();
  }
}

export async function loadVault(): Promise<boolean> {
  const v = await fetchVault();
  vault.value = v ?? defaultVault();
  return !!v;
}

/** Applies a change locally right away and saves the encrypted vault shortly after. */
export function updateVault(fn: (v: Vault) => Vault): void {
  vault.value = fn(structuredClone(vault.value));
  pending.push(fn);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushVault().catch(() => undefined), 600);
}

async function saveOnce(): Promise<void> {
  for (let attempt = 0; attempt < 5 && pending.length && me.value; attempt++) {
    const count = pending.length;
    const key = vaultKey(getIdentity());
    try {
      const body = JSON.stringify({ vault: sealVault(vault.value, key), version });
      // When the page is going away, keepalive lets the save finish after the tab closes (browsers cap it at 64 KB).
      const keepalive = typeof document !== 'undefined' && document.visibilityState === 'hidden' && body.length < 60_000;
      const r = await api<{ version: number }>('PUT', '/api/vault', JSON.parse(body), { keepalive });
      version = r.version;
      pending.splice(0, count);
      if (pending.length) continue;
      return;
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'vault_conflict') throw e;
      // Another device saved first: start from theirs and replay every edit we still have queued.
      const base = (await fetchVault()) ?? defaultVault();
      let v = base;
      for (const fn of pending) v = fn(structuredClone(v));
      vault.value = v;
    }
  }
}

/** Saves queued edits. Calls are serialized; a failure keeps the edits queued for the next try. */
export function flushVault(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  // Keep one promise: callers handle its errors, and it clears itself from `flushing` when it settles.
  const run: Promise<void> = (flushing ?? Promise.resolve())
    .catch(() => undefined)
    .then(saveOnce)
    .finally(() => {
      if (flushing === run) flushing = null;
    });
  flushing = run;
  return run;
}

export function resetVaultState(): void {
  version = 0;
  pending = [];
  flushing = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
}

const keyOf = (u: PublicUser) => `${u.signPk}:${u.boxPk}`;

/**
 * Trust on first use: remember each buddy's keys the first time we see them and flag any change,
 * and auto-add new members to the Buddies group if the user wants that.
 */
export function reconcileUsers(list: PublicUser[], firstRun: boolean): void {
  const myId = me.value?.id;
  const v = vault.value;
  const changed = new Set<string>();
  let dirty = false;
  const pins = { ...v.pins };
  const known = new Set(v.known);
  const newcomers: string[] = [];
  for (const u of list) {
    if (u.id === myId) continue;
    const k = keyOf(u);
    if (!pins[u.id]) {
      pins[u.id] = k;
      dirty = true;
    } else if (pins[u.id] !== k) {
      changed.add(u.id);
    }
    if (!known.has(u.id)) {
      known.add(u.id);
      newcomers.push(u.id);
      dirty = true;
    }
  }
  keyChanged.value = changed;
  if (!dirty) return;
  updateVault((x) => {
    x.pins = { ...x.pins, ...Object.fromEntries(Object.entries(pins).filter(([id]) => !x.pins[id])) };
    x.known = [...new Set([...x.known, ...known])];
    if ((firstRun || x.prefs.autoAddNew) && newcomers.length) {
      const inAny = new Set(x.groups.flatMap((g) => g.ids));
      const g = x.groups[0] ?? { name: 'Buddies', ids: [] };
      if (!x.groups.length) x.groups.push(g);
      g.ids.push(...newcomers.filter((id) => !inAny.has(id)));
    }
    return x;
  });
}

export function acceptNewKey(u: PublicUser): void {
  updateVault((x) => {
    x.pins[u.id] = keyOf(u);
    return x;
  });
  const s = new Set(keyChanged.value);
  s.delete(u.id);
  keyChanged.value = s;
}

export function pinnedSignPk(userId: string): string | null {
  const p = vault.value.pins[userId];
  return p ? p.split(':')[0] : null;
}
