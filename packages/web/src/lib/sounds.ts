import { signal } from '@preact/signals';
import type { ServerSounds, SoundSlotId } from '@mol/shared/protocol';

export type SoundName = SoundSlotId;

export interface SoundSlot {
  id: SoundName;
  label: string;
  /** Voice-line slots have no built-in sound; people record or load their own. */
  voice?: boolean;
  extra?: boolean;
}

export const SOUND_SLOTS: SoundSlot[] = [
  { id: 'door-open', label: 'Buddy signs on (door opens)' },
  { id: 'door-close', label: 'Buddy signs off (door slams)' },
  { id: 'im-receive', label: 'IM received' },
  { id: 'im-send', label: 'IM sent' },
  { id: 'newmail', label: 'New conversation ping' },
  { id: 'chat-in', label: 'Chat room message' },
  { id: 'invite', label: 'Chat invitation (ring)' },
  { id: 'file', label: 'File transfer done' },
  { id: 'warn', label: 'You are warned' },
  { id: 'drop', label: 'Connection lost (drop)' },
  { id: 'moo', label: 'Moo! (send /moo)' },
  { id: 'cash', label: 'Cash register', extra: true },
  { id: 'voice-start', label: 'Voice start', extra: true },
  { id: 'voice-end', label: 'Voice end', extra: true },
  { id: 'voice-stop', label: 'Voice stop', extra: true },
  { id: 'welcome', label: 'Welcome (when you sign on)', voice: true },
  { id: 'goodbye', label: 'Goodbye (when you sign off)', voice: true },
  { id: 'gotmail', label: "You've got IMs (unread on sign-on)", voice: true },
];

export const SOUND_NAMES: SoundName[] = SOUND_SLOTS.map((s) => s.id);

const cache = new Map<string, HTMLAudioElement>();
/** Per-slot sound chosen from the library (item id), from the user's encrypted preferences. */
let choices: Partial<Record<SoundName, string>> = {};
let ext = 'wav';
let builtIn = new Set<string>(SOUND_SLOTS.filter((s) => !s.voice).map((s) => s.id));
let lastDoor = 0;

/** Reads which built-in sounds exist and their file type (written by tools/generate_sounds.py). */
export async function loadSoundIndex(): Promise<void> {
  try {
    const r = await fetch('/sounds/index.json');
    if (!r.ok) return;
    const j = (await r.json()) as { ext?: string; slots?: string[] };
    if (j.ext) ext = j.ext;
    if (j.slots) builtIn = new Set(j.slots);
  } catch {
    /* keep defaults */
  }
}

export function setSoundChoices(c: Partial<Record<SoundName, string>> | undefined): void {
  choices = c ?? {};
}

export const builtInSrc = (name: SoundName): string | null => (builtIn.has(name) ? `/sounds/${name}.${ext}` : null);

export function hasBuiltIn(name: SoundName): boolean {
  return builtIn.has(name);
}

/** The admin's server defaults (they replace the built-in sound unless you picked your own). */
export const serverSounds = signal<ServerSounds>({});

export async function loadServerSounds(): Promise<void> {
  try {
    const r = await fetch('/api/sounds/defaults');
    if (r.ok) serverSounds.value = (await r.json()) as ServerSounds;
  } catch {
    /* keep what we have */
  }
}

export const serverSoundUrl = (slot: SoundName, version: number) => `/api/sounds/defaults/${slot}?v=${version}`;

/**
 * Where a slot's sound comes from, best first: your own choice, then the admin's server default,
 * then MOL's built-in sound. Later entries are fallbacks if an earlier one can't be played.
 */
export function resolveSoundSrcs(
  slot: SoundName,
  opts: { choice?: string; defaults: ServerSounds; builtIn: Set<string>; ext: string },
): string[] {
  const out: string[] = [];
  if (opts.choice) out.push(`/api/library/${opts.choice}/data`);
  const d = opts.defaults[slot];
  if (d) out.push(serverSoundUrl(slot, d.version));
  if (opts.builtIn.has(slot)) out.push(`/sounds/${slot}.${opts.ext}`);
  return out;
}

const chain = (name: SoundName, choice: string | undefined) =>
  resolveSoundSrcs(name, { choice, defaults: serverSounds.value, builtIn, ext });

/** The sound that plays for a slot ('' = ignore your own choice, i.e. the server or built-in default). */
export function soundSrc(name: SoundName, choice = choices[name]): string | null {
  return chain(name, choice)[0] ?? null;
}

/** Plays a sound; if it can't be loaded (e.g. a library sound that was made private), tries the fallbacks in order. */
export function playSrc(src: string | null, fallback?: string | null | string[]): void {
  if (!src) return;
  let a = cache.get(src);
  if (!a) {
    a = new Audio(src);
    a.preload = 'auto';
    cache.set(src, a);
  }
  a.currentTime = 0;
  void a.play().catch((e: unknown) => {
    if (e instanceof DOMException && e.name === 'NotAllowedError') return;
    cache.delete(src);
    const rest = (Array.isArray(fallback) ? fallback : [fallback]).filter((s): s is string => !!s && s !== src);
    if (rest.length) playSrc(rest[0], rest.slice(1));
  });
}

/** Drops a library sound from the in-memory cache so it isn't played after it stopped being available. */
export function forgetLibrarySound(id: string): void {
  cache.delete(`/api/library/${id}/data`);
}

export function playSound(name: SoundName): void {
  const now = Date.now();
  // Avoid a wall of door sounds when many buddies appear at once after sign-on.
  if (name === 'door-open' || name === 'door-close') {
    if (now - lastDoor < 400) return;
    lastDoor = now;
  }
  const [first, ...rest] = chain(name, choices[name]);
  playSrc(first ?? null, rest);
}

/** Records up to `seconds` of microphone audio for a voice-line slot. */
export async function recordVoice(seconds: number, onTick?: (left: number) => void): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  try {
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((res) => (rec.onstop = () => res()));
    rec.start();
    for (let left = seconds; left > 0 && rec.state === 'recording'; left--) {
      onTick?.(left);
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (rec.state === 'recording') rec.stop();
    await done;
    return new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}
