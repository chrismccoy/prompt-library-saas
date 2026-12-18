const TIMESTAMP_COLUMNS = Object.freeze([
  ["engines", "created_at"],
  ["users", "created_at"],
  ["prompts", "created_at"],
  ["prompts", "updated_at"],
  ["user_prompts", "created_at"],
  ["user_prompts", "updated_at"],
  ["collections", "created_at"],
  ["collection_follows", "created_at"],
  ["purchases", "created_at"],
  ["coupons", "expires_at"],
  ["coupons", "created_at"],
  ["prompt_favorites", "created_at"],
  ["prompt_votes", "updated_at"],
  ["downloads", "created_at"],
  ["search_logs", "created_at"],
  ["password_resets", "expires_at"],
  ["newsletter_subscribers", "created_at"],
  ["prompt_images", "created_at"],
  ["entitlements", "created_at"],
]);

exports.up = async (knex) => {
  await knex.raw(`
    CREATE TRIGGER prompts_fts_ai AFTER INSERT ON prompts BEGIN
      INSERT INTO prompts_fts (rowid, title, summary, content)
      VALUES (new.id, new.title, new.summary, new.content);
    END;
  `);
  await knex.raw(`
    CREATE TRIGGER prompts_fts_au AFTER UPDATE OF title, summary, content ON prompts BEGIN
      DELETE FROM prompts_fts WHERE rowid = old.id;
      INSERT INTO prompts_fts (rowid, title, summary, content)
      VALUES (new.id, new.title, new.summary, new.content);
    END;
  `);
  await knex.raw(`
    CREATE TRIGGER prompts_fts_ad AFTER DELETE ON prompts BEGIN
      DELETE FROM prompts_fts WHERE rowid = old.id;
    END;
  `);

  await knex.raw(`DELETE FROM prompts_fts`);
  await knex.raw(`
    INSERT INTO prompts_fts (rowid, title, summary, content)
    SELECT id, title, summary, content FROM prompts
  `);

  for (const [table, column] of TIMESTAMP_COLUMNS) {
    await knex.raw(
      `UPDATE ?? SET ?? = strftime('%Y-%m-%d %H:%M:%S', ?? / 1000, 'unixepoch')
       WHERE typeof(??) = 'integer'`,
      [table, column, column, column],
    );
  }

  await knex.raw(`
    UPDATE coupons SET expires_at = expires_at || ' 23:59:59'
    WHERE typeof(expires_at) = 'text' AND length(expires_at) = 10
  `);
};

exports.down = async (knex) => {
  await knex.raw(`DROP TRIGGER IF EXISTS prompts_fts_ai`);
  await knex.raw(`DROP TRIGGER IF EXISTS prompts_fts_au`);
  await knex.raw(`DROP TRIGGER IF EXISTS prompts_fts_ad`);
};
