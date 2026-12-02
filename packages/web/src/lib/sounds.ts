export type SoundName =
  | 'door-open'
  | 'door-close'
  | 'im-receive'
  | 'im-send'
  | 'newmail'
  | 'chat-in'
  | 'invite'
  | 'file'
  | 'warn'
  | 'drop'
  | 'moo'
  | 'cash'
  | 'voice-start'
  | 'voice-end'
  | 'voice-stop'
  | 'welcome'
  | 'goodbye'
  | 'gotmail';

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

export function hasBuiltIn(name: SoundName): boolean {
  return builtIn.has(name);
}

export function soundSrc(name: SoundName, choice = choices[name]): string | null {
  if (choice) return `/api/library/${choice}/data`;
  return builtIn.has(name) ? `/sounds/${name}.${ext}` : null;
}

/** Plays a sound; if it can't be loaded (e.g. a library sound that was made private), plays `fallback` instead. */
export function playSrc(src: string | null, fallback?: string | null): void {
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
    if (fallback && fallback !== src) playSrc(fallback);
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
  playSrc(soundSrc(name), soundSrc(name, ''));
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
