import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from './session.ts';

const DAY = 24 * 60 * 60 * 1000;

/** Nightly SQLite snapshot (VACUUM INTO) uploaded to the backups container; keeps two weeks. */
export function scheduleBackups(ctx: Ctx): NodeJS.Timeout | null {
  if (ctx.store.kind !== 'blob') return null;
  const run = async () => {
    const file = path.join(ctx.cfg.dataDir, 'backup-tmp.db');
    try {
      fs.rmSync(file, { force: true });
      ctx.db.prepare('VACUUM INTO ?').run(file);
      const name = `mol-${new Date().toISOString().slice(0, 10)}.db`;
      await ctx.store.uploadBackup(file, name);
      await ctx.store.pruneBackups(14);
      ctx.log.info({ name }, 'backup uploaded');
    } catch (e) {
      ctx.log.error({ err: String(e) }, 'backup failed');
    } finally {
      fs.rmSync(file, { force: true });
    }
  };
  setTimeout(run, 60_000).unref();
  const t = setInterval(run, DAY);
  t.unref();
  return t;
}
