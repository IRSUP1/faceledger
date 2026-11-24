'use strict';
const fs = require('fs');
const path = require('path');

/** Consistent snapshot using SQLite's VACUUM INTO; keeps one file per day for 14 days. */
function run(ctx, log = console) {
  try {
    const dir = path.join(ctx.cfg.dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const file = path.join(dir, `faceledger-${day}.db`);
    if (fs.existsSync(file)) return file;
    ctx.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const files = fs.readdirSync(dir).filter((f) => /^faceledger-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.unlinkSync(path.join(dir, f));
    log.info('[backup] wrote ' + file);
    return file;
  } catch (e) {
    log.error('[backup] failed', e);
    return null;
  }
}

module.exports = { run };
