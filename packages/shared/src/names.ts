/** Screen names: 3-16 chars, start with a letter, letters/digits/spaces. Matched case- and space-insensitively, like the classic service. */
export const SCREEN_NAME_RE = /^[A-Za-z][A-Za-z0-9 ]{2,15}$/;

export function normalizeScreenName(name: string): string {
  return name.replace(/\s+/g, '').toLowerCase();
}

export function isValidScreenName(name: string): boolean {
  return SCREEN_NAME_RE.test(name) && !/\s{2,}/.test(name) && !/\s$/.test(name);
}

export const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
export const FILE_CHUNK_BYTES = 4 * 1024 * 1024;
export const MAX_ICON_BYTES = 256 * 1024;
export const MAX_MESSAGE_CT_BYTES = 64 * 1024;
