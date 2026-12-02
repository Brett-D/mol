// Starts a fresh MOL server for the end-to-end tests (wipes its data directory first).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const port = process.env.MOL_E2E_PORT ?? '8090';
const dataDir = process.env.MOL_E2E_DATA ?? path.join(os.tmpdir(), port === '8090' ? 'mol-e2e' : `mol-e2e-${port}`);
fs.rmSync(dataDir, { recursive: true, force: true });
const child = spawn(process.execPath, ['packages/server/dist/server.mjs'], {
  stdio: 'inherit',
  env: { ...process.env, DATA_DIR: dataDir, PORT: port, ADMIN_SETUP_CODE: 'e2e-admin', PUBLIC_URL: `http://localhost:${port}` },
});
process.on('SIGTERM', () => child.kill());
process.on('SIGINT', () => child.kill());
child.on('exit', (code) => process.exit(code ?? 0));
