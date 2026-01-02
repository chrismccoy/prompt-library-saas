const templateConfig = (config) => Object.freeze({ APP_URL: config.APP_URL });

module.exports = (config) => {
  const safeConfig = templateConfig(config);
  return (req, res, next) => {
    res.locals.csrfToken = "";
    res.locals.currentUser = null;
    res.locals.hasAccess = false;
    res.locals.path = req.path;
    res.locals.config = safeConfig;
    res.locals.product = config.product;
    res.locals.uploadConfig = config.upload;
    res.locals.flash = null;
    next();
  };
};

module.exports.templateConfig = templateConfig;
