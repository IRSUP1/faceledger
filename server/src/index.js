'use strict';
const config = require('./config');
const db = require('./db');
const { loadKeys } = require('./crypto');
const { createApp } = require('./app');
const { startWorker } = require('./sms');

const log = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
  error: (...a) => console.error(new Date().toISOString(), ...a),
};

function main() {
  const cfg = config.load();
  const keys = loadKeys(cfg, log);
  if (process.argv.includes('--print-public-key')) {
    process.stdout.write(keys.licencePublicKey);
    return;
  }
  if (!cfg.adminToken) log.warn('[config] ADMIN_TOKEN is not set - the admin panel is disabled');
  const ctx = { cfg, keys, db: db.open(cfg.dataDir), log };
  const app = createApp(ctx);
  const server = app.listen(cfg.port, cfg.host, () => log.info(`[http] FaceLedger server listening on ${cfg.host}:${cfg.port}`));
  server.requestTimeout = 120000;
  ctx.signaling = require('./signaling').attachSignaling(server, ctx);
  const worker = startWorker(ctx, log);
  const reminders = require('./reminders').startReminderScheduler(ctx, log);

  // Daily online backup of the database next to it (keeps 14 days).
  const backup = require('./backup');
  const bt = setInterval(() => backup.run(ctx, log), 6 * 3600e3);
  bt.unref();
  setTimeout(() => backup.run(ctx, log), 10e3).unref();

  const shutdown = (sig) => {
    log.info(`[http] ${sig} received, shutting down`);
    worker.stop();
    ctx.signaling.close();
    server.close(() => {
      try { ctx.db.close(); } catch (e) {}
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (e) => log.error('[process] unhandled rejection', e));
}

main();
