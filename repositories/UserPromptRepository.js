const { toSqlTimestamp } = require("../utils/helpers");


class UserPromptRepository {
  constructor(db) {
    this.db = db;
  }

  async list(userId) {
    return this.db("user_prompts")
      .where({
        user_id: userId,
      })
      .orderBy("created_at", "desc");
  }

  async getById(id, userId) {
    return this.db("user_prompts")
      .where({
        id,
        user_id: userId,
      })
      .first();
  }

  async remix(userId, parentPrompt) {
    return this.db.transaction(async (trx) => {
      const [id] = await trx("user_prompts")
        .insert({
          user_id: userId,
          parent_prompt_id: parentPrompt.id,
          title: `Remix: ${parentPrompt.title}`,
          content: parentPrompt.content,
          summary: parentPrompt.summary,
        })
        .returning("id");

      await trx("prompts")
        .where({
          id: parentPrompt.id,
        })
        .increment("remix_count", 1);

      return typeof id === "object" ? id.id : id;
    });
  }

  async create(userId, data) {
    const [id] = await this.db("user_prompts")
      .insert({
        user_id: userId,
        title: data.title,
        content: data.content,
        summary: data.summary || null,
      })
      .returning("id");
    return typeof id === "object" ? id.id : id;
  }

  async update(id, userId, data) {
    return this.db("user_prompts")
      .where({
        id,
        user_id: userId,
      })
      .update({
        title: data.title,
        content: data.content,
        summary: data.summary || null,
        updated_at: toSqlTimestamp(),
      });
  }

  async delete(id, userId) {
    return this.db("user_prompts")
      .where({
        id,
        user_id: userId,
      })
      .del();
  }
}

module.exports = UserPromptRepository;
