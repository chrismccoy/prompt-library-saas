const { z } = require("zod");
const { AppError } = require("../utils/AppError");

const promptSchema = z.object({
  title: z
    .string({ error: "Title is required." })
    .trim()
    .min(1, { error: "Title is required." })
    .max(200, { error: "Title must be at most 200 characters." }),
  content: z
    .string({ error: "Content is required." })
    .trim()
    .min(1, { error: "Content is required." }),
  summary: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null),
});

class UserPromptController {
  constructor(userPromptRepo) {
    this.repo = userPromptRepo;
  }

  index = async (req, res) => {
    const userId = res.locals.currentUser.id;
    const prompts = await this.repo.list(userId);

    res.render("pages/dashboard/private-library", {
      title: "My Private Prompts",
      prompts,
    });
  };

  formNew = (req, res) => {
    res.render("pages/dashboard/private-form", {
      title: "New Private Prompt",
      prompt: null,
      action: "/dashboard/my-prompts/new",
    });
  };

  create = async (req, res) => {
    const userId = res.locals.currentUser.id;

    const parsed = promptSchema.safeParse(req.body);
    if (!parsed.success) {
      req.session.flash = {
        type: "error",
        message: parsed.error.issues[0].message,
      };
      return res.redirect("/dashboard/my-prompts/new");
    }

    await this.repo.create(userId, parsed.data);

    req.session.flash = {
      type: "success",
      message: "Private prompt saved.",
    };

    res.redirect("/dashboard/my-prompts");
  };

  formEdit = async (req, res) => {
    const userId = res.locals.currentUser.id;
    const prompt = await this.repo.getById(req.params.id, userId);

    if (!prompt) {
      throw new AppError("Not found", 404);
    }

    res.render("pages/dashboard/private-form", {
      title: "Edit Private Prompt",
      prompt,
      action: `/dashboard/my-prompts/${prompt.id}/edit`,
    });
  };

  update = async (req, res) => {
    const userId = res.locals.currentUser.id;

    const parsed = promptSchema.safeParse(req.body);
    if (!parsed.success) {
      req.session.flash = {
        type: "error",
        message: parsed.error.issues[0].message,
      };
      return res.redirect(
        `/dashboard/my-prompts/${encodeURIComponent(req.params.id)}/edit`,
      );
    }

    const updated = await this.repo.update(req.params.id, userId, parsed.data);
    if (!updated) {
      throw new AppError("Not found", 404);
    }

    req.session.flash = {
      type: "success",
      message: "Updated.",
    };

    res.redirect("/dashboard/my-prompts");
  };

  delete = async (req, res) => {
    const userId = res.locals.currentUser.id;

    const deleted = await this.repo.delete(req.params.id, userId);
    if (!deleted) {
      throw new AppError("Not found", 404);
    }

    req.session.flash = {
      type: "success",
      message: "Deleted.",
    };

    res.redirect("/dashboard/my-prompts");
  };
}

module.exports = UserPromptController;
