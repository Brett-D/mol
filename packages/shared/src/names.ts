/** Screen names: 3-16 chars, start with a letter, letters/digits/spaces. Matched case- and space-insensitively, like the classic service. */
export const SCREEN_NAME_RE = /^[A-Za-z][A-Za-z0-9 ]{2,15}$/;

export function normalizeScreenName(name: string): string {
  return name.replace(/\s+/g, '').toLowerCase();
}

export function isValidScreenName(name: string): boolean {
  return SCREEN_NAME_RE.test(name) && !/\s{2,}/.test(name) && !/\s$/.test(name);
}

/** Display names: 1-24 visible characters. Control and invisible characters are refused so nobody can look blank or fake spacing. */
const INVISIBLE = /[\p{C}\u115F\u1160\u3164\uFFA0\u2800\u180E\u200B-\u200F\u2028-\u202F\u205F-\u206F\uFEFF]/u;

export function cleanDisplayName(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function isValidDisplayName(name: string): boolean {
  const n = cleanDisplayName(name);
  return n.length >= 1 && [...n].length <= 24 && !INVISIBLE.test(n) && n === name;
}

/** Display names are unique ignoring case and spaces, and can't match anyone else's screen name. */
export function normalizeDisplayName(name: string): string {
  return cleanDisplayName(name).replace(/\s+/g, '').toLowerCase();
}

export const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
export const FILE_CHUNK_BYTES = 4 * 1024 * 1024;
export const MAX_ICON_BYTES = 256 * 1024;
export const MAX_MESSAGE_CT_BYTES = 64 * 1024;
