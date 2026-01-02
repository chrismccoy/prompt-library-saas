const noIndex = (_req, res, next) => {
  res.set("X-Robots-Tag", "noindex");
  res.locals.noindex = true;
  next();
};

module.exports = noIndex;
