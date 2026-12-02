import { build } from 'esbuild';
import fs from 'node:fs';

// Bundles the server and its dependencies into one ESM file so App Service needs no npm install.
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  legalComments: 'none',
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});

fs.rmSync('dist/public', { recursive: true, force: true });
if (fs.existsSync('../web/dist')) fs.cpSync('../web/dist', 'dist/public', { recursive: true });
console.log('built dist/server.mjs');
