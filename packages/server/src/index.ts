import { buildApp } from './app.ts';
import { scheduleBackups } from './backup.ts';
import { loadConfig } from './config.ts';

const cfg = loadConfig();
const { app, ctx } = await buildApp(cfg);
scheduleBackups(ctx);

const shutdown = async () => {
  await app.close();
  ctx.db.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: cfg.port, host: cfg.host });
app.log.warn(`MOL server listening on ${cfg.publicUrl} (storage: ${ctx.store.kind}, data: ${cfg.dataDir})`);
