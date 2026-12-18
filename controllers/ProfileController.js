const { z } = require("zod");
const { AppError } = require("../utils/AppError");

const profileSchema = z.object({
  username: z
    .string({ error: "Username is required." })
    .transform((v) => v.toLowerCase().replace(/[^a-z0-9_]/g, ""))
    .pipe(
      z
        .string()
        .min(3, {
          error:
            "Username must have at least 3 letters, digits or underscores.",
        })
        .max(30, { error: "Username must be at most 30 characters." }),
    ),
  bio: z
    .string()
    .trim()
    .max(500, { error: "Bio must be at most 500 characters." })
    .optional()
    .transform((v) => v || null),
  website: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || /^https?:\/\/[^\s]+$/i.test(v), {
      error: "Website must start with http:// or https://.",
    }),
  profile_public: z.any().optional(),
});

class ProfileController {
  constructor(userRepo, interactionRepo) {
    this.users = userRepo;
    this.interactions = interactionRepo;
  }

  leaderboard = async (req, res) => {
    const topUsers = await this.users.getLeaderboard(20);

    res.render("pages/leaderboard", {
      title: "Community Leaderboard",
      topUsers,
    });
  };

  show = async (req, res) => {
    const { username } = req.params;
    const user = await this.users.findByUsername(username);

    if (!user || !user.profile_public) {
      throw new AppError("This profile is private or does not exist.", 404);
    }

    const favorites = await this.interactions.getFavoritesByUser(user.id);

    res.render("pages/profile", {
      title: `u/${user.username}`,
      profileUser: {
        username: user.username,
        bio: user.bio,
        website: user.website,
        reputation_score: user.reputation_score,
      },
      favorites,
    });
  };

  update = async (req, res) => {
    const userId = res.locals.currentUser.id;

    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      req.session.flash = {
        type: "error",
        message: parsed.error.issues[0].message,
      };
      return res.redirect("/dashboard/settings");
    }
    const {
      username: cleanUsername,
      bio,
      website,
      profile_public,
    } = parsed.data;

    const existing = await this.users.findByUsername(cleanUsername);

    if (existing && existing.id !== userId) {
      req.session.flash = {
        type: "error",
        message: "That username is already taken.",
      };
      return res.redirect("/dashboard/settings");
    }

    await this.users.updateProfile(userId, {
      username: cleanUsername,
      bio,
      website,
      profile_public: profile_public === "true",
    });

    req.session.flash = { type: "success", message: "Profile updated." };
    res.redirect("/dashboard/settings");
  };
}

module.exports = ProfileController;
