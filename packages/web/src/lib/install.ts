import { signal } from '@preact/signals';

/** Android Chrome / desktop: the browser's own install prompt, saved for a one-tap Install button. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
export const installPrompt = signal<InstallPromptEvent | null>(null);
export const installed = signal(false);

export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt.value = e as InstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt.value = null;
    installed.value = true;
  });
}

export async function promptInstall(): Promise<boolean> {
  const p = installPrompt.value;
  if (!p) return false;
  await p.prompt();
  const { outcome } = await p.userChoice;
  installPrompt.value = null;
  return outcome === 'accepted';
}

export type Platform = 'ios' | 'android' | 'desktop';

export function platform(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints): Platform {
  // iPadOS reports itself as a Mac, but with touch.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/** Running as the installed Home Screen / app-drawer app rather than in a browser tab. */
export function isStandalone(): boolean {
  return (
    installed.value ||
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export type NotifyState =
  /** iPhone/iPad in Safari: push only works from the Home Screen app (iOS 16.4+). */
  | 'needs-install'
  | 'unsupported'
  | 'off'
  | 'denied'
  | 'on';

export async function notifyState(): Promise<NotifyState> {
  const plat = platform();
  if (plat === 'ios' && !isStandalone()) return 'needs-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}
