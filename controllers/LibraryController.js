const { AppError } = require("../utils/AppError");
const cache = require("../utils/cache");
const varParser = require("../utils/VariableParser");
const { asString } = require("../utils/helpers");

const SLUG_PATTERN = /^[a-z0-9_-]{0,80}$/;

class LibraryController {
  constructor(
    promptRepo,
    categoryRepo,
    interactionRepo,
    userPromptRepo,
    engineRepo,
    exporter,
  ) {
    this.prompts = promptRepo;
    this.categories = categoryRepo;
    this.interactions = interactionRepo;
    this.userPrompts = userPromptRepo;
    this.engines = engineRepo;
    this.exporter = exporter;
  }

  async findVisible(slug, res) {
    const prompt = await this.prompts.getBySlug(slug);
    if (!prompt) {
      return null;
    }
    const isAdmin = res.locals.currentUser?.role === "ADMIN";
    return prompt.status === "PUBLISHED" || isAdmin ? prompt : null;
  }

  apiSearch = async (req, res) => {
    const q = asString(req.query.q).trim();

    if (q.length < 2) {
      return res.json([]);
    }

    const result = await this.prompts.list({
      limit: 8,
      search: q,
      status: "PUBLISHED",
    });

    const mappedResults = result.data.map((p) => {
      return {
        title: p.title,
        slug: p.slug,
        category: p.category_name,
      };
    });

    res.json(mappedResults);
  };

  index = async (req, res) => {
    const isFreePath = /\/free\/?$/.test(req.path);

    const qs = (key) => asString(req.query[key]).trim().slice(0, 100);
    const page = Math.min(
      Math.max(parseInt(asString(req.query.page), 10) || 1, 1),
      500,
    );

    const { category: pCat, tag: pTag, model: pModel, q: pQuery } = req.params;

    const query = {
      q: pQuery || qs("q"),
      category: pCat || qs("category"),
      tag: pTag || qs("tag"),
      model: pModel || qs("model"),
      type: isFreePath || qs("type") === "free" ? "free" : "",
    };

    const isSearch = !!query.q;
    const cacheable =
      !isSearch &&
      [query.category, query.tag, query.model].every((v) =>
        SLUG_PATTERN.test(v),
      );
    const cacheKey = `lib_${query.category}_${query.tag}_${query.model}_${query.type}_${page}`;

    let result, categories, trending, engines;

    const cached = cacheable ? cache.get(cacheKey) : null;
    if (cached) {
      result = cached.result;
      categories = cached.categories;
      trending = cached.trending;
      engines = cached.engines;
    } else {
      const results = await Promise.all([
        this.prompts.list({
          limit: 20,
          offset: (page - 1) * 20,
          status: "PUBLISHED",
          search: query.q,
          category: query.category,
          tag: query.tag,
          targetModel: query.model,
          isFree: query.type === "free" ? true : undefined,
        }),
        this.categories.listAll(),
        this.interactions.getTrendingSearches(6),
        this.engines.listAll(),
      ]);

      result = results[0];
      categories = results[1];
      trending = results[2];
      engines = results[3];

      if (cacheable) {
        cache.set(cacheKey, {
          result,
          categories,
          trending,
          engines,
        });
      }
    }

    if (query.q) {
      this.interactions
        .logSearch(query.q, result.total, res.locals.currentUser?.id)
        .catch(() => {});
    }

    res.render("pages/library", {
      title: "Prompt Library",
      prompts: result.data,
      total: result.total,
      categories,
      trending,
      engines,
      query,
      page,
      currentPath: req.path,
    });
  };

  show = async (req, res) => {
    const prompt = await this.findVisible(req.params.slug, res);

    if (!prompt) {
      throw new AppError("Prompt not found.", 404);
    }

    this.interactions.incrementView(prompt.id).catch(() => {});
    const currentUserId = res.locals.currentUser?.id;

    const [stats, related] = await Promise.all([
      this.interactions.getPromptStats(prompt.id, currentUserId),
      this.prompts.getRelated(prompt.id, prompt.category_id, 3),
    ]);

    const canView = res.locals.hasAccess || prompt.is_free;
    const variableSpecs = varParser.parse(prompt.content);

    const safePrompt = {
      ...prompt,
      content: canView ? prompt.content : null,
      preview: prompt.content.slice(0, 400) + "...",
      isUnlocked: canView,
      views_count: prompt.views_count + 1,
      variableSpecs,
    };

    res.render("pages/prompt", {
      title: prompt.title,
      prompt: safePrompt,
      stats,
      related,
    });
  };

  remix = async (req, res) => {
    const { slug } = req.params;
    const userId = res.locals.currentUser.id;

    const prompt = await this.findVisible(slug, res);

    if (!prompt) {
      throw new AppError("Original not found", 404);
    }

    const privateId = await this.userPrompts.remix(userId, prompt);

    req.session.flash = {
      type: "success",
      message: "Prompt remixed to your library!",
    };

    res.redirect(`/dashboard/my-prompts/${privateId}/edit`);
  };

  favorites = async (req, res) => {
    const favorites = await this.interactions.getFavoritesByUser(
      res.locals.currentUser.id,
    );

    res.render("pages/favorites", {
      title: "My Favorites",
      prompts: favorites,
    });
  };

  toggleFavorite = async (req, res) => {
    if (!(await this.prompts.isPublished(req.params.id))) {
      throw new AppError("Prompt not found.", 404);
    }

    const isFavorited = await this.interactions.toggleFavorite(
      res.locals.currentUser.id,
      req.params.id,
    );

    res.json({
      isFavorited,
    });
  };

  vote = async (req, res) => {
    if (!res.locals.hasAccess) {
      throw new AppError("Upgrade required.", 403);
    }

    if (!(await this.prompts.isPublished(req.params.id))) {
      throw new AppError("Prompt not found.", 404);
    }

    const newStatus = await this.interactions.vote(
      res.locals.currentUser.id,
      req.params.id,
      req.body.value,
    );

    const stats = await this.interactions.getPromptStats(
      req.params.id,
      res.locals.currentUser.id,
    );

    res.json({
      newStatus,
      stats,
    });
  };

  download = async (req, res) => {
    const { slug } = req.params;
    const { variables } = req.body;

    const prompt = await this.findVisible(slug, res);

    if (!prompt) {
      throw new AppError("Not found", 404);
    }

    if (!res.locals.hasAccess && !prompt.is_free) {
      throw new AppError("Denied", 403);
    }

    const buffer = this.exporter.generateTextBuffer(prompt, variables);

    if (res.locals.currentUser) {
      await this.interactions.recordDownload(
        res.locals.currentUser.id,
        prompt.id,
        "txt",
      );
    }

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${prompt.slug}.txt"`,
    );

    res.type("text/plain").send(buffer);
  };
}

module.exports = LibraryController;
