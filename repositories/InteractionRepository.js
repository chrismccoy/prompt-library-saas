const { toSqlTimestamp } = require("../utils/helpers");

const UPVOTE_REPUTATION = 5;

const TRENDING_MIN_COUNT = 3;

class InteractionRepository {
  constructor(db) {
    this.db = db;
  }

  async incrementView(promptId) {
    return this.db("prompts").where("id", promptId).increment("views_count", 1);
  }

  async toggleFavorite(userId, promptId) {
    return this.db.transaction(async (trx) => {
      const where = { user_id: userId, prompt_id: promptId };
      const removed = await trx("prompt_favorites").where(where).del();

      if (removed) {
        return false;
      }

      await trx("prompt_favorites")
        .insert({ ...where, created_at: toSqlTimestamp() })
        .onConflict(["user_id", "prompt_id"])
        .ignore();
      return true;
    });
  }

  async getFavoritesByUser(userId) {
    return this.db("prompts as p")
      .join("prompt_favorites as pf", "pf.prompt_id", "p.id")
      .leftJoin("categories as c", "c.id", "p.category_id")
      .where("pf.user_id", userId)
      .where("p.status", "PUBLISHED")
      .select(
        "p.id",
        "p.title",
        "p.slug",
        "p.summary",
        "p.is_free",
        "c.name as category_name",
        "c.slug as category_slug",
      )
      .orderBy("pf.created_at", "desc");
  }

  async vote(userId, promptId, value) {
    const safeValue = Number(value) > 0 ? 1 : -1;
    const where = { user_id: userId, prompt_id: promptId };

    return this.db.transaction(async (trx) => {
      const existing = await trx("prompt_votes").where(where).first();
      const before = existing ? existing.value : 0;
      let after;

      if (before === safeValue) {
        await trx("prompt_votes").where(where).del();
        after = 0;
      } else if (existing) {
        await trx("prompt_votes")
          .where(where)
          .update({ value: safeValue, updated_at: toSqlTimestamp() });
        after = safeValue;
      } else {
        await trx("prompt_votes").insert({ ...where, value: safeValue });
        after = safeValue;
      }

      const delta =
        ((after === 1 ? 1 : 0) - (before === 1 ? 1 : 0)) * UPVOTE_REPUTATION;
      if (delta !== 0) {
        await trx("users")
          .where({ id: userId })
          .increment("reputation_score", delta);
      }

      return after;
    });
  }

  async getPromptStats(promptId, currentUserId = null) {
    const [stats] = await this.db("prompt_votes")
      .where("prompt_id", promptId)
      .select(
        this.db.raw(
          "COALESCE(SUM(CASE WHEN value = 1 THEN 1 ELSE 0 END), 0) as upvotes",
        ),
        this.db.raw(
          "COALESCE(SUM(CASE WHEN value = -1 THEN 1 ELSE 0 END), 0) as downvotes",
        ),
      );

    let userState = {
      liked: false,
      disliked: false,
      favorited: false,
    };

    if (currentUserId) {
      const [vote, fav] = await Promise.all([
        this.db("prompt_votes")
          .where({ prompt_id: promptId, user_id: currentUserId })
          .first(),
        this.db("prompt_favorites")
          .where({ prompt_id: promptId, user_id: currentUserId })
          .first(),
      ]);
      userState = {
        liked: vote?.value === 1,
        disliked: vote?.value === -1,
        favorited: !!fav,
      };
    }

    return {
      upvotes: Number(stats.upvotes),
      downvotes: Number(stats.downvotes),
      ...userState,
    };
  }

  async logSearch(query, resultsCount, userId = null) {
    if (typeof query !== "string" || query.trim().length < 2) return;
    await this.db("search_logs").insert({
      query: query.toLowerCase().trim(),
      results_count: resultsCount,
      user_id: userId,
      created_at: toSqlTimestamp(),
    });
  }

  async getTrendingSearches(limit = 5) {
    const since = toSqlTimestamp(Date.now() - 7 * 24 * 60 * 60 * 1000);
    return this.db("search_logs")
      .select("query")
      .count("query as count")
      .where("results_count", ">", 0)
      .where("created_at", ">", since)
      .whereNot("query", "like", "%@%")
      .groupBy("query")
      .having(this.db.raw("count(*)"), ">=", TRENDING_MIN_COUNT)
      .orderBy("count", "desc")
      .limit(limit);
  }

  async getTopMissedSearches(limit = 10) {
    return this.db("search_logs")
      .where("results_count", 0)
      .select("query")
      .count("query as count")
      .groupBy("query")
      .orderBy("count", "desc")
      .limit(limit);
  }

  async recordDownload(userId, promptId, format) {
    await this.db("downloads").insert({
      user_id: userId,
      prompt_id: promptId,
      format,
      created_at: toSqlTimestamp(),
    });
  }
}

InteractionRepository.UPVOTE_REPUTATION = UPVOTE_REPUTATION;
InteractionRepository.TRENDING_MIN_COUNT = TRENDING_MIN_COUNT;

module.exports = InteractionRepository;
