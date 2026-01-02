const requireAuth = (req, res, next) => {
  if (!res.locals.currentUser) {
    req.session.flash = {
      type: "info",
      message: "Please log in to access this feature.",
    };
    return res.redirect("/login");
  }
  next();
};

const requireAdmin = (req, res, next) => {
  if (!res.locals.currentUser || res.locals.currentUser.role !== "ADMIN") {
    return res.status(403).send("Forbidden: Administrative access required.");
  }
  next();
};

module.exports = { requireAuth, requireAdmin };
