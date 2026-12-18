const { uniqueSlug, toSqlTimestamp } = require("../utils/helpers");

const toFtsQuery = (text) => {
  if (typeof text !== "string") {
    return null;
  }
  const terms = text.match(/[\p{L}\p{N}]+/gu) || [];
  if (terms.length === 0) {
    return null;
  }
  return terms
    .slice(0, 10)
    .map((t) => `"${t}"*`)
    .join(" ");
};

class PromptRepository {
  constructor(db) {
    this.db = db;
  }

  async list({
    limit = 20,
    offset = 0,
    status,
    category,
    tag,
    search,
    isFree,
    targetModel,
  }) {
    let ftsQuery = null;
    if (search) {
      ftsQuery = toFtsQuery(search);
      if (!ftsQuery) {
        return { data: [], total: 0 };
      }
    }

    let base = this.db("prompts as p")
      .leftJoin("categories as c", "c.id", "p.category_id")
      .leftJoin("engines as e", "e.id", "p.engine_id");

    if (ftsQuery) {
      base = base
        .join("prompts_fts as fts", "fts.rowid", "p.id")
        .whereRaw("prompts_fts MATCH ?", [ftsQuery]);
    }

    if (status) {
      base = base.where("p.status", status);
    }

    if (category) {
      base = base.where("c.slug", category);
    }

    if (isFree === true) {
      base = base.where("p.is_free", true);
    }

    if (targetModel) {
      base = base.where("e.slug", targetModel);
    }

    if (tag) {
      base = base.whereExists(function () {
        this.select("*")
          .from("prompt_tags as pt")
          .join("tags as t", "t.id", "pt.tag_id")
          .whereRaw("pt.prompt_id = p.id")
          .where("t.slug", tag);
      });
    }

    let pageQuery = base
      .clone()
      .select(
        "p.*",
        "c.name as category_name",
        "c.slug as category_slug",
        "e.name as engine_name",
        "e.slug as engine_slug",
        "e.color_hex as engine_color",
      );

    pageQuery = ftsQuery
      ? pageQuery.orderByRaw("bm25(prompts_fts)")
      : pageQuery.orderBy("p.created_at", "desc").orderBy("p.id", "desc");

    const [rows, countResult] = await Promise.all([
      pageQuery.limit(limit).offset(offset),
      base.clone().countDistinct("p.id as total").first(),
    ]);

    const promptIds = rows.map((r) => r.id);

    const tags = await this.db("prompt_tags as pt")
      .join("tags as t", "t.id", "pt.tag_id")
      .whereIn("pt.prompt_id", promptIds)
      .select("pt.prompt_id", "t.name", "t.slug");

    return {
      data: rows.map((r) => ({
        ...r,
        tags: tags.filter((t) => t.prompt_id === r.id),
      })),
      total: Number(countResult.total),
    };
  }

  async getBySlug(slug) {
    const prompt = await this.db("prompts as p")
      .leftJoin("categories as c", "c.id", "p.category_id")
      .leftJoin("engines as e", "e.id", "p.engine_id")
      .select(
        "p.*",
        "c.name as category_name",
        "c.slug as category_slug",
        "e.name as engine_name",
        "e.slug as engine_slug",
        "e.color_hex as engine_color",
      )
      .where("p.slug", slug)
      .first();

    if (!prompt) {
      return null;
    }

    const [tagRows, imageRows] = await Promise.all([
      this.db("prompt_tags as pt")
        .join("tags as t", "t.id", "pt.tag_id")
        .where("pt.prompt_id", prompt.id)
        .select("t.name", "t.slug"),
      this.db("prompt_images").where("prompt_id", prompt.id).select("*"),
    ]);

    return {
      ...prompt,
      tags: tagRows,
      images: imageRows,
    };
  }

  async save(data) {
    return this.db.transaction(async (trx) => {
      const payload = {
        title: data.title,
        summary: data.summary,
        content: data.content,
        status: data.status,
        is_free: Boolean(data.is_free),
        category_id: data.category_id ? Number(data.category_id) : null,
        engine_id: data.engine_id ? Number(data.engine_id) : null,
        target_model: data.target_model || "General",
        meta_keywords: data.meta_keywords || null,
        updated_at: toSqlTimestamp(),
      };

      let id;
      if (data.id) {
        id = Number(data.id);
        if (data.slug) {
          payload.slug = await uniqueSlug(trx, "prompts", data.slug, {
            fallback: "prompt",
            excludeId: id,
          });
        }
        const updated = await trx("prompts").where({ id }).update(payload);
        if (!updated) {
          throw new Error(`Prompt ${id} does not exist.`);
        }
      } else {
        payload.slug = await uniqueSlug(
          trx,
          "prompts",
          data.slug || data.title,
          {
            fallback: "prompt",
          },
        );
        const [newId] = await trx("prompts")
          .insert({ ...payload, created_at: toSqlTimestamp() })
          .returning("id");
        id = typeof newId === "object" ? newId.id : newId;
      }

      if (typeof data.tags === "string") {
        await trx("prompt_tags").where({ prompt_id: id }).del();

        const tagNames = [
          ...new Set(
            data.tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ];

        for (const name of tagNames) {
          let tagRecord = await trx("tags").where({ name }).first("id");

          if (!tagRecord) {
            const tSlug = await uniqueSlug(trx, "tags", name, {
              fallback: "tag",
            });
            const [tId] = await trx("tags")
              .insert({ name, slug: tSlug })
              .returning("id");
            tagRecord = { id: typeof tId === "object" ? tId.id : tId };
          }

          await trx("prompt_tags")
            .insert({ prompt_id: id, tag_id: tagRecord.id })
            .onConflict()
            .ignore();
        }
      }

      return id;
    });
  }

  async isPublished(id) {
    const row = await this.db("prompts")
      .where({ id, status: "PUBLISHED" })
      .first("id");
    return Boolean(row);
  }

  async getRelated(promptId, categoryId, limit = 3) {
    return this.db("prompts")
      .where({
        category_id: categoryId,
        status: "PUBLISHED",
      })
      .andWhereNot("id", promptId)
      .limit(limit)
      .orderByRaw("RANDOM()");
  }

  async getById(id) {
    const prompt = await this.db("prompts as p")
      .leftJoin("engines as e", "e.id", "p.engine_id")
      .where("p.id", id)
      .select("p.*", "e.name as engine_name", "e.color_hex as engine_color")
      .first();

    if (!prompt) {
      return null;
    }

    const [tagRows, images] = await Promise.all([
      this.db("prompt_tags as pt")
        .join("tags as t", "t.id", "pt.tag_id")
        .where("pt.prompt_id", prompt.id)
        .select("t.name"),
      this.db("prompt_images").where("prompt_id", prompt.id).select("*"),
    ]);

    return {
      ...prompt,
      tags: tagRows.map((t) => t.name).join(", "),
      images,
    };
  }

  async delete(id) {
    return this.db.transaction(async (trx) => {
      const images = await trx("prompt_images")
        .where({ prompt_id: id })
        .select("filename");
      const deleted = await trx("prompts").where({ id }).del();
      return {
        deleted,
        imageFiles: deleted ? images.map((i) => i.filename) : [],
      };
    });
  }

  async addImage(promptId, fileData, trx = this.db) {
    await trx("prompt_images").insert({
      prompt_id: promptId,
      filename: fileData.filename,
      path: `/public/uploads/${fileData.filename}`,
      original_name: fileData.originalname,
      size_bytes: fileData.size,
    });
  }

  async deleteImage(promptId, imageId) {
    return this.db.transaction(async (trx) => {
      const image = await trx("prompt_images")
        .where({ id: imageId, prompt_id: promptId })
        .first("filename");
      if (!image) {
        return null;
      }
      await trx("prompt_images")
        .where({ id: imageId, prompt_id: promptId })
        .del();
      return image.filename;
    });
  }
}

PromptRepository.toFtsQuery = toFtsQuery;

module.exports = PromptRepository;
