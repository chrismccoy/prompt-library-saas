const { z } = require("zod");
const { slugify, asString, isUniqueViolation } = require("../utils/helpers");
const { removeUploads } = require("../utils/uploads");
const SalesRepository = require("../repositories/SalesRepository");
const cache = require("../utils/cache");

const promptSchema = z.object({
  title: z
    .string({ error: "Title is required." })
    .trim()
    .min(1, { error: "Title is required." })
    .max(200, { error: "Title must be at most 200 characters." }),
  slug: z.string().trim().optional(),
  summary: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null),
  content: z
    .string({ error: "Content is required." })
    .trim()
    .min(1, { error: "Content is required." }),
  status: z.enum(["DRAFT", "PUBLISHED"], {
    error: "Status must be DRAFT or PUBLISHED.",
  }),
  is_free: z.any().optional(),
  category_id: z.string().optional(),
  engine_id: z.string().optional(),
  target_model: z.string().trim().optional(),
  meta_keywords: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null),
  tags: z.string().optional(),
});

const categorySchema = z.object({
  name: z
    .string({ error: "Category name is required." })
    .trim()
    .min(1, { error: "Category name is required." })
    .max(60, { error: "Category name must be at most 60 characters." }),
});

const engineSchema = z.object({
  name: z
    .string({ error: "Engine name is required." })
    .trim()
    .min(1, { error: "Engine name is required." })
    .max(60, { error: "Engine name must be at most 60 characters." }),
  color_hex: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, { error: "Color must look like #4f46e5." })
    .optional()
    .transform((v) => v || "#4f46e5"),
});

const couponSchema = z.object({
  code: z
    .string({ error: "Coupon code is required." })
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(
      z.string().regex(SalesRepository.COUPON_CODE_PATTERN, {
        error: "Code must be 3 to 32 letters, digits, - or _.",
      }),
    ),
  discount_percent: z.coerce
    .number({ error: "Discount must be a number." })
    .int({ error: "Discount must be a whole number." })
    .min(1, { error: "Discount must be between 1 and 100." })
    .max(100, { error: "Discount must be between 1 and 100." }),
  expires_at: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), {
      error: "Expiry must be a date (YYYY-MM-DD).",
    })
    .transform((v) => v || null),
});

const parsePage = (value) => {
  return Math.min(Math.max(parseInt(asString(value), 10) || 1, 1), 1000);
};

const uploadedNames = (req) => {
  return [...(req.files || []), ...(req.file ? [req.file] : [])].map(
    (f) => f.filename,
  );
};

class AdminController {
  constructor(
    promptRepo,
    categoryRepo,
    userRepo,
    salesRepo,
    engineRepo,
    purchaseRepo,
    interactionRepo,
  ) {
    this.prompts = promptRepo;
    this.categories = categoryRepo;
    this.users = userRepo;
    this.sales = salesRepo;
    this.engines = engineRepo;
    this.purchases = purchaseRepo;
    this.interactions = interactionRepo;
  }

  errorMessage(req, err, fallback) {
    if (err && err.isOperational) {
      return err.message;
    }
    req.log.error(err, "ADMIN_ACTION_FAILED");
    return fallback;
  }

  index = (req, res) => {
    res.render("pages/admin/index", {
      title: "Admin Overview",
    });
  };

  listEngines = async (req, res) => {
    const engines = await this.engines.listAll();
    res.render("pages/admin/engines", {
      title: "AI Engines",
      engines,
    });
  };

  createEngine = async (req, res) => {
    const parsed = engineSchema.safeParse(req.body);
    if (!parsed.success) {
      req.session.flash = {
        type: "error",
        message: parsed.error.issues[0].message,
      };
      return res.redirect("/admin/engines");
    }
    const { name, color_hex } = parsed.data;

    try {
      await this.engines.create(name, slugify(name) || "engine", color_hex);
      cache.clear();
      req.session.flash = { type: "success", message: "Engine added." };
    } catch (e) {
      req.session.flash = {
        type: "error",
        message: isUniqueViolation(e, "engines.slug")
          ? "Engine already exists."
          : this.errorMessage(req, e, "The engine could not be saved."),
      };
    }

    res.redirect("/admin/engines");
  };

  deleteEngine = async (req, res) => {
    await this.engines.delete(req.params.id);
    cache.clear();

    res.redirect("/admin/engines");
  };

  listPrompts = async (req, res) => {
    const page = parsePage(req.query.page);
    const status = ["DRAFT", "PUBLISHED"].includes(req.query.status)
      ? req.query.status
      : "";

    const result = await this.prompts.list({
      limit: 30,
      offset: (page - 1) * 30,
      status: status || undefined,
    });

    res.render("pages/admin/prompts", {
      title: "Admin Prompts",
      prompts: result.data,
      total: result.total,
      page,
      status,
    });
  };

  formNew = async (req, res) => {
    const [categories, engines] = await Promise.all([
      this.categories.listAll(),
      this.engines.listAll(),
    ]);

    res.render("pages/admin/prompt-form", {
      title: "New Prompt",
      categories,
      engines,
      prompt: null,
      action: "/admin/prompts/new",
    });
  };

  async savePrompt(req, id) {
    const parsed = promptSchema.safeParse(req.body);
    if (!parsed.success) {
      await removeUploads(uploadedNames(req));
      return { error: parsed.error.issues[0].message };
    }

    try {
      const promptId = await this.prompts.save({
        ...parsed.data,
        ...(id ? { id } : {}),
      });
      for (const file of req.files || []) {
        await this.prompts.addImage(promptId, file);
      }
      cache.clear();
      return { id: promptId };
    } catch (e) {
      await removeUploads(uploadedNames(req));
      return {
        error: this.errorMessage(req, e, "The prompt could not be saved."),
      };
    }
  }

  create = async (req, res) => {
    const result = await this.savePrompt(req, null);

    if (result.error) {
      req.session.flash = { type: "error", message: result.error };
      return res.redirect("/admin/prompts/new");
    }

    req.session.flash = { type: "success", message: "Created successfully" };
    res.redirect(`/admin/prompts/${result.id}/edit`);
  };

  formEdit = async (req, res) => {
    const prompt = await this.prompts.getById(req.params.id);

    if (!prompt) {
      return res.redirect("/admin/prompts");
    }

    const [categories, engines] = await Promise.all([
      this.categories.listAll(),
      this.engines.listAll(),
    ]);

    res.render("pages/admin/prompt-form", {
      title: "Edit Prompt",
      categories,
      engines,
      prompt,
      action: `/admin/prompts/${prompt.id}/edit`,
    });
  };

  update = async (req, res) => {
    const id = req.params.id;
    const result = await this.savePrompt(req, id);

    req.session.flash = result.error
      ? { type: "error", message: result.error }
      : { type: "success", message: "Catalog updated" };

    res.redirect(`/admin/prompts/${encodeURIComponent(id)}/edit`);
  };

  delete = async (req, res) => {
    const { imageFiles } = await this.prompts.delete(req.params.id);
    await removeUploads(imageFiles);
    cache.clear();

    req.session.flash = {
      type: "success",
      message: "Removed from catalog",
    };

    res.redirect("/admin/prompts");
  };

  uploadImage = async (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        error: "No file provided",
      });
    }

    try {
      await this.prompts.addImage(req.params.id, req.file);
      cache.clear();

      res.json({
        success: true,
      });
    } catch (e) {
      await removeUploads([req.file.filename]);

      res.status(500).json({
        error: this.errorMessage(req, e, "The image could not be saved."),
      });
    }
  };

  deleteImage = async (req, res) => {
    const filename = await this.prompts.deleteImage(
      req.params.id,
      req.params.imageId,
    );

    if (filename) {
      await removeUploads([filename]);
      cache.clear();
    }

    req.session.flash = filename
      ? { type: "success", message: "Image removed" }
      : { type: "error", message: "Image not found." };

    res.redirect(`/admin/prompts/${encodeURIComponent(req.params.id)}/edit`);
  };

  listCategories = async (req, res) => {
    const categories = await this.categories.listAll();

    res.render("pages/admin/categories", {
      title: "Categories",
      categories,
    });
  };

  createCategory = async (req, res) => {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) {
      req.session.flash = {
        type: "error",
        message: parsed.error.issues[0].message,
      };
      return res.redirect("/admin/categories");
    }

    try {
      await this.categories.create(parsed.data.name);
      cache.clear();
    } catch (e) {
      req.session.flash = {
        type: "error",
        message: isUniqueViolation(e, "categories.name")
          ? "Category already exists."
          : this.errorMessage(req, e, "The category could not be saved."),
      };
    }

    res.redirect("/admin/categories");
  };

  deleteCategory = async (req, res) => {
    await this.categories.delete(req.params.id);

    cache.clear();

    res.redirect("/admin/categories");
  };

  listUsers = async (req, res) => {
    const page = parsePage(req.query.page);

    const users = await this.users.list({
      limit: 50,
      offset: (page - 1) * 50,
    });

    res.render("pages/admin/users", {
      title: "Users",
      users,
    });
  };

  grantAccess = async (req, res) => {
    await this.users.grantEntitlement(req.params.id, "ALL_LIBRARY");

    res.redirect("/admin/users");
  };

  revokeAccess = async (req, res) => {
    await this.users.revokeEntitlement(req.params.id, "ALL_LIBRARY");

    res.redirect("/admin/users");
  };

  listCoupons = async (req, res) => {
    const coupons = await this.sales.listCoupons();

    res.render("pages/admin/coupons", {
      title: "Coupons",
      coupons,
    });
  };

  createCoupon = async (req, res) => {
    const parsed = couponSchema.safeParse(req.body);
    if (!parsed.success) {
      req.session.flash = {
        type: "error",
        message: parsed.error.issues[0].message,
      };
      return res.redirect("/admin/coupons");
    }

    try {
      await this.sales.createCoupon(parsed.data);
      req.session.flash = { type: "success", message: "Coupon created." };
    } catch (e) {
      req.session.flash = {
        type: "error",
        message: isUniqueViolation(e, "coupons.code")
          ? "Coupon code already exists."
          : this.errorMessage(req, e, "The coupon could not be saved."),
      };
    }

    res.redirect("/admin/coupons");
  };

  deleteCoupon = async (req, res) => {
    await this.sales.deleteCoupon(req.params.id);

    res.redirect("/admin/coupons");
  };

  analytics = async (req, res) => {
    const [sales, userCount, topMisses] = await Promise.all([
      this.purchases.salesSummary(),
      this.users.count(),
      this.interactions.getTopMissedSearches(10),
    ]);

    res.render("pages/admin/analytics", {
      title: "Analytics",
      analytics: {
        total_revenue_cents: sales.totalCents,
        sales_count: sales.count,
        user_count: userCount,
        top_misses: topMisses,
      },
    });
  };
}

module.exports = AdminController;
