const { uniqueSlug, toSqlTimestamp } = require("../utils/helpers");

class CollectionRepository {
  constructor(db) {
    this.db = db;
  }

  async listByUser(userId) {
    return this.db("collections as c")
      .where({
        user_id: userId,
      })
      .leftJoin("collection_items as ci", "ci.collection_id", "c.id")
      .select("c.*")
      .count("ci.prompt_id as item_count")
      .groupBy("c.id")
      .orderBy("c.created_at", "desc");
  }

  async listPublic(limit = 10) {
    return this.db("collections as c")
      .join("users as u", "u.id", "c.user_id")
      .leftJoin("collection_follows as cf", "cf.collection_id", "c.id")
      .where("c.is_public", true)
      .select("c.*", "u.username as creator_handle")
      .count("cf.user_id as follow_count")
      .groupBy("c.id")
      .orderBy("follow_count", "desc")
      .limit(limit);
  }

  async getBySlug(userId, slug) {
    const collection = await this.db("collections")
      .where({
        user_id: userId,
        slug: slug,
      })
      .first();

    if (!collection) {
      return null;
    }

    const items = await this.db("prompts as p")
      .join("collection_items as ci", "ci.prompt_id", "p.id")
      .leftJoin("categories as c", "c.id", "p.category_id")
      .where("ci.collection_id", collection.id)
      .select("p.*", "c.name as category_name", "c.slug as category_slug");

    return {
      ...collection,
      items,
    };
  }

  async getPublicBySlug(slug) {
    const collection = await this.db("collections as c")
      .join("users as u", "u.id", "c.user_id")
      .where({
        "c.slug": slug,
        "c.is_public": true,
      })
      .select("c.*", "u.username as creator_handle", "u.bio as creator_bio")
      .orderBy("c.id")
      .first();

    if (!collection) {
      return null;
    }

    const items = await this.db("prompts as p")
      .join("collection_items as ci", "ci.prompt_id", "p.id")
      .where("ci.collection_id", collection.id)
      .select("p.title", "p.slug", "p.summary", "p.is_free", "p.target_model");

    return {
      ...collection,
      items,
    };
  }

  async create(userId, name, isPublic = false) {
    const slug = await uniqueSlug(this.db, "collections", name, {
      fallback: "collection",
    });
    const [id] = await this.db("collections")
      .insert({
        user_id: userId,
        name: name,
        slug: slug,
        is_public: isPublic,
        created_at: toSqlTimestamp(),
      })
      .returning("id");

    return typeof id === "object" ? id.id : id;
  }

  async updatePrivacy(userId, id, isPublic) {
    return this.db("collections")
      .where({
        user_id: userId,
        id: id,
      })
      .update({
        is_public: isPublic,
      });
  }

  async toggleFollow(userId, collectionId) {
    return this.db.transaction(async (trx) => {
      const where = { user_id: userId, collection_id: collectionId };
      const removed = await trx("collection_follows").where(where).del();

      if (removed) {
        return false;
      }

      await trx("collection_follows")
        .insert({ ...where, created_at: toSqlTimestamp() })
        .onConflict(["user_id", "collection_id"])
        .ignore();
      return true;
    });
  }

  async getFollowedByUser(userId) {
    return this.db("collections as c")
      .join("collection_follows as cf", "cf.collection_id", "c.id")
      .join("users as u", "u.id", "c.user_id")
      .where("cf.user_id", userId)
      .where("c.is_public", true)
      .select("c.*", "u.username as creator_handle");
  }

  async addItem(collectionId, promptId) {
    return this.db("collection_items")
      .insert({
        collection_id: collectionId,
        prompt_id: promptId,
      })
      .onConflict()
      .ignore();
  }

  async removeItem(userId, collectionId, promptId) {
    return this.db("collection_items")
      .where({
        collection_id: collectionId,
        prompt_id: promptId,
      })
      .whereIn(
        "collection_id",
        this.db("collections")
          .select("id")
          .where({ id: collectionId, user_id: userId }),
      )
      .del();
  }

  async findOwned(userId, id) {
    return this.db("collections").where({ id, user_id: userId }).first();
  }

  async findPublicById(id) {
    return this.db("collections").where({ id, is_public: true }).first();
  }

  async delete(userId, id) {
    return this.db("collections")
      .where({
        user_id: userId,
        id: id,
      })
      .del();
  }
}

module.exports = CollectionRepository;
