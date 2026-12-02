import { effect, signal } from '@preact/signals';
import type { Theme } from './contrast.ts';

export type ThemePref = 'light' | 'dark' | 'system';
export type XpScheme = 'blue' | 'olive' | 'silver';

const THEME_KEY = 'mol.theme';
const SCHEME_KEY = 'mol.xpScheme';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private browsing */
  }
}

const cachedTheme = (): Theme => (read(THEME_KEY) === 'dark' ? 'dark' : 'light');
const cachedScheme = (): XpScheme => {
  const s = read(SCHEME_KEY);
  return s === 'olive' || s === 'silver' ? s : 'blue';
};

/** The theme on screen right now (a "Match device" choice already resolved). */
export const theme = signal<Theme>(cachedTheme());
export const xpScheme = signal<XpScheme>(cachedScheme());

/** Browser colours: the address bar on phones and the title bar of installed apps. */
const THEME_COLOR: Record<Theme | XpScheme, string> = { dark: '#1f2024', light: '#0a3fb0', blue: '#0a3fb0', olive: '#7f9958', silver: '#c9c9d6' };

function setMeta(name: string, content: string): void {
  let m = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!m) {
    m = document.createElement('meta');
    m.name = name;
    document.head.appendChild(m);
  }
  if (m.content !== content) m.content = content;
}

function apply(t: Theme, scheme: XpScheme): void {
  const root = document.documentElement;
  root.dataset.theme = t;
  root.dataset.xpScheme = scheme;
  setMeta('theme-color', THEME_COLOR[t === 'dark' ? 'dark' : scheme]);
  // iOS only reads this when an installed MOL starts, so it takes effect from the next launch.
  setMeta('apple-mobile-web-app-status-bar-style', t === 'dark' ? 'black' : 'default');
  write(THEME_KEY, t);
  write(SCHEME_KEY, scheme);
  theme.value = t;
  xpScheme.value = scheme;
}

/**
 * Applies the device's last theme right away (so the sign-on screen doesn't flash light), then follows the
 * signed-in user's preference, including live changes of the device setting for "Match device". Until the
 * vault is unlocked the preference is unset and the device's last theme stays.
 */
export function initTheme(prefs: () => { theme?: ThemePref; xpScheme?: XpScheme }): void {
  apply(theme.peek(), xpScheme.peek());
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  const deviceDark = signal(!!mq?.matches);
  mq?.addEventListener?.('change', (e) => (deviceDark.value = e.matches));
  effect(() => {
    const p = prefs();
    const t: Theme = p.theme === 'system' ? (deviceDark.value ? 'dark' : 'light') : (p.theme ?? theme.peek());
    apply(t, p.xpScheme ?? (p.theme ? 'blue' : xpScheme.peek()));
  });
}
