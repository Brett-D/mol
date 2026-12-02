export type SoundName = 'door-open' | 'door-close' | 'im-receive' | 'im-send' | 'invite' | 'file' | 'warn';

const cache = new Map<SoundName, HTMLAudioElement>();
let lastPlayed = 0;

export function playSound(name: SoundName): void {
  const now = Date.now();
  // Avoid a wall of door sounds when many buddies appear at once after sign-on.
  if ((name === 'door-open' || name === 'door-close') && now - lastPlayed < 400) return;
  lastPlayed = now;
  let a = cache.get(name);
  if (!a) {
    a = new Audio(`/sounds/${name}.wav`);
    a.preload = 'auto';
    cache.set(name, a);
  }
  a.currentTime = 0;
  void a.play().catch(() => undefined);
}
