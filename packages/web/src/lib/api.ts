export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public body: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

const MESSAGES: Record<string, string> = {
  bad_login: 'Incorrect screen name or password.',
  slow_down: 'Too many tries. Please wait a few minutes and try again.',
  invite_required: 'You need an invite to sign up. Ask a friend on MOL for an invite link.',
  signup_closed: 'Sign-ups are closed right now.',
  name_taken: 'That screen name is already taken.',
  bad_screen_name: 'Screen names are 3-16 letters, numbers or spaces and start with a letter.',
  bad_admin_code: 'That admin setup code is not valid.',
  disabled: 'This account has been disabled.',
  kicked: 'Your warning level is too high. Please try again in a few minutes.',
  not_signed_in: 'You are signed off.',
  unavailable: 'This user is not available.',
  rate_limited: 'You are sending messages too fast.',
  warn_not_allowed: 'You can only warn someone right after they message you.',
  already_warned: 'You already warned them for that message.',
  bad_recovery: 'That recovery code does not match.',
  reset_expired: 'This reset link has expired or was already used.',
  too_big: 'That is too big to send.',
  not_an_image: 'Buddy icons must be GIF, PNG, JPEG or WebP images.',
  server_error: 'Something went wrong on the MOL server.',
  network: 'Could not reach MOL. Check your connection.',
};

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return MESSAGES[e.code] ?? `Error: ${e.code}`;
  if (e instanceof Error) return e.message;
  return String(e);
}

export async function api<T = any>(method: string, url: string, body?: unknown, opts: { keepalive?: boolean } = {}): Promise<T> {
  let res: Response;
  const isRaw = body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        'x-mol': '1',
        ...(body !== undefined && !isRaw ? { 'content-type': 'application/json' } : {}),
        ...(isRaw ? { 'content-type': body instanceof Blob && body.type ? body.type : 'application/octet-stream' } : {}),
      },
      body: body === undefined ? undefined : isRaw ? (body as BodyInit) : JSON.stringify(body),
      keepalive: opts.keepalive,
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `http_${res.status}`, data ?? {});
  return data as T;
}

export const get = <T = any>(url: string) => api<T>('GET', url);
export const post = <T = any>(url: string, body: unknown = {}) => api<T>('POST', url, body);
export const put = <T = any>(url: string, body: unknown = {}) => api<T>('PUT', url, body);
export const del = <T = any>(url: string) => api<T>('DELETE', url);
