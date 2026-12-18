const { AppError } = require("../utils/AppError");
const { backPath } = require("../utils/helpers");

class CollectionController {
  constructor(collectionRepo) {
    this.repo = collectionRepo;
  }

  index = async (req, res) => {
    const userId = res.locals.currentUser.id;

    const [collections, followed] = await Promise.all([
      this.repo.listByUser(userId),
      this.repo.getFollowedByUser(userId),
    ]);

    res.render("pages/dashboard/collections", {
      title: "My Collections",
      collections,
      followed,
    });
  };

  listPublic = async (req, res) => {
    const playlists = await this.repo.listPublic(20);

    res.render("pages/community/playlists", {
      title: "Community Playlists",
      playlists,
    });
  };

  create = async (req, res) => {
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    const userId = res.locals.currentUser.id;

    if (name.length < 1 || name.length > 100) {
      req.session.flash = {
        type: "error",
        message: "Collection name must be 1 to 100 characters.",
      };
      return res.redirect("/dashboard/collections");
    }

    await this.repo.create(userId, name, req.body.is_public === "true");

    req.session.flash = {
      type: "success",
      message: "New collection successfully created.",
    };

    res.redirect("/dashboard/collections");
  };

  show = async (req, res) => {
    const userId = res.locals.currentUser.id;
    const { slug } = req.params;

    const collection = await this.repo.getBySlug(userId, slug);

    if (!collection) {
      throw new AppError(
        "We couldn't find that collection in your account.",
        404,
      );
    }

    res.render("pages/dashboard/collection-detail", {
      title: collection.name,
      collection,
    });
  };

  showPublic = async (req, res) => {
    const { slug } = req.params;

    const collection = await this.repo.getPublicBySlug(slug);

    if (!collection) {
      throw new AppError(
        "Playlist not found or it has been set to private.",
        404,
      );
    }

    let isFollowing = false;
    if (res.locals.currentUser) {
      const followed = await this.repo.getFollowedByUser(
        res.locals.currentUser.id,
      );
      isFollowing = followed.some((f) => f.id === collection.id);
    }

    res.render("pages/community/playlist-detail", {
      title: collection.name,
      collection,
      isFollowing,
    });
  };

  toggleFollow = async (req, res) => {
    const { id } = req.params;
    const userId = res.locals.currentUser.id;

    const collection = await this.repo.findPublicById(id);
    if (!collection) {
      throw new AppError(
        "Playlist not found or it has been set to private.",
        404,
      );
    }

    const isFollowing = await this.repo.toggleFollow(userId, id);

    res.json({ isFollowing });
  };

  addItem = async (req, res) => {
    const { collectionId, promptId } = req.body;
    const userId = res.locals.currentUser.id;

    const owned = await this.repo.findOwned(userId, collectionId);

    if (!owned) {
      throw new AppError(
        "You do not have permission to modify this collection.",
        403,
      );
    }

    await this.repo.addItem(collectionId, promptId);

    req.session.flash = {
      type: "success",
      message: "Prompt added to your collection.",
    };

    res.redirect(backPath(req, "/dashboard/collections"));
  };

  removeItem = async (req, res) => {
    const { id, promptId } = req.params;
    const userId = res.locals.currentUser.id;

    const owned = await this.repo.findOwned(userId, id);
    if (!owned) {
      throw new AppError(
        "You do not have permission to modify this collection.",
        403,
      );
    }

    await this.repo.removeItem(userId, id, promptId);

    res.redirect(backPath(req, "/dashboard/collections"));
  };

  delete = async (req, res) => {
    const { id } = req.params;
    const userId = res.locals.currentUser.id;

    await this.repo.delete(userId, id);

    req.session.flash = {
      type: "success",
      message: "Collection folder removed.",
    };

    res.redirect("/dashboard/collections");
  };
}

module.exports = CollectionController;
