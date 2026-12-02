import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  publicUrl: string;
  adminSetupCode: string | null;
  storageAccountUrl: string | null;
  webDist: string;
  secureCookies: boolean;
  production: boolean;
  logLevel: string;
  /** Proxy hops to trust for the client IP (X-Forwarded-For). 0 when serving directly; 1 behind Azure App Service. */
  trustProxy: number;
  /** How long a dropped connection stays signed on before buddies see a sign-off (ms). */
  presenceGraceMs: number;
  /** GIPHY API key for GIF search (app setting GIPHY_API_KEY); search is hidden without it. */
  giphyApiKey: string | null;
  giphyApiBase: string;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const env = process.env;
  const production = env.NODE_ENV === 'production';
  const port = Number(env.PORT || 8080);
  return {
    port,
    host: env.HOST || '0.0.0.0',
    dataDir: env.DATA_DIR || path.resolve(process.cwd(), '.data'),
    publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
    adminSetupCode: env.ADMIN_SETUP_CODE || null,
    storageAccountUrl: env.STORAGE_ACCOUNT_URL || null,
    // In the bundled build, server.mjs sits next to public/; in dev, use the Vite output.
    webDist:
      env.WEB_DIST ||
      (fs.existsSync(path.join(here, 'public', 'index.html')) ? path.join(here, 'public') : path.resolve(here, '../../web/dist')),
    secureCookies: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
    production,
    logLevel: env.LOG_LEVEL || (production ? 'info' : 'warn'),
    trustProxy: Number(env.TRUST_PROXY || 0) || 0,
    presenceGraceMs: (env.PRESENCE_GRACE_SECONDS ? Number(env.PRESENCE_GRACE_SECONDS) : 90) * 1000,
    giphyApiKey: env.GIPHY_API_KEY || null,
    giphyApiBase: 'https://api.giphy.com',
    ...overrides,
  };
}
