// Runs the API server (port 8080) and the Vite dev server (port 5173, proxies /api and /ws) together.
import { spawn } from 'node:child_process';

const procs = [
  spawn('npm', ['run', 'dev', '-w', '@mol/server'], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, PUBLIC_URL: process.env.PUBLIC_URL ?? 'http://localhost:5173', ADMIN_SETUP_CODE: process.env.ADMIN_SETUP_CODE ?? 'letmein' },
  }),
  spawn('npm', ['run', 'dev', '-w', '@mol/web'], { stdio: 'inherit', shell: true }),
];

const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => code && stop());
console.log('MOL dev: open http://localhost:5173 (first admin setup code: letmein)');
