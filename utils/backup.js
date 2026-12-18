const fs = require("fs/promises");
const path = require("path");
const config = require("../config");
const logger = require("./logger");

const BACKUP_FILE_PATTERN = /^backup-[0-9TZ-]+\.sqlite$/;

module.exports = async ({ db, dir = config.BACKUP_PATH, keep = 10 } = {}) => {
  const knex = db || require("../db");

  await fs.mkdir(dir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupFile = path.join(dir, `backup-${timestamp}.sqlite`);

  await knex.raw("VACUUM INTO ?", [backupFile]);
  logger.info(`💾 Database backup successful: ${backupFile}`);

  const backups = (await fs.readdir(dir))
    .filter((name) => BACKUP_FILE_PATTERN.test(name))
    .sort()
    .reverse();

  const stale = backups.slice(keep);
  for (const name of stale) {
    await fs.unlink(path.join(dir, name));
  }
  if (stale.length > 0) {
    logger.info(
      `🗑️ Retention policy enforced: ${stale.length} old backup(s) pruned`,
    );
  }

  return backupFile;
};
