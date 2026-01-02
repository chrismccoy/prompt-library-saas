const { templateConfig } = require("./viewGlobals");


module.exports = (repos, config) => {
  const safeConfig = templateConfig(config);

  return async (req, res, next) => {
    res.locals.path = req.path;
    res.locals.product = config.product;
    res.locals.uploadConfig = config.upload;
    res.locals.config = safeConfig;

    res.locals.currentUser = null;
    res.locals.hasAccess = false;

    res.locals.flash = req.session.flash;
    delete req.session.flash;

    if (req.session.userId) {
      try {
        const user = await repos.users.findById(req.session.userId);
        if (user) {
          const { password_hash: _hash, ...safeUser } = user;
          res.locals.currentUser = safeUser;

          const hasEntitlement = await repos.users.hasEntitlement(
            user.id,
            "ALL_LIBRARY",
          );
          res.locals.hasAccess = user.role === "ADMIN" || hasEntitlement;
        } else {
          delete req.session.userId;
        }
      } catch (err) {
        req.log.error(err, "CONTEXT_HYDRATION_FAILURE: Database error");
      }
    }
    next();
  };
};
