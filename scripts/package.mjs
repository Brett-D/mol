// Assembles the App Service package: the bundled server, the web build and a tiny package.json.
import fs from 'node:fs';

fs.rmSync('deploy', { recursive: true, force: true });
fs.mkdirSync('deploy');
fs.cpSync('packages/server/dist', 'deploy', { recursive: true });
if (!fs.existsSync('deploy/public/index.html')) throw new Error('web build missing: run npm run build first');
fs.writeFileSync(
  'deploy/package.json',
  JSON.stringify({ name: 'mol', private: true, type: 'module', scripts: { start: 'node server.mjs' }, engines: { node: '>=24' } }, null, 2),
);
console.log('deploy/ ready');
