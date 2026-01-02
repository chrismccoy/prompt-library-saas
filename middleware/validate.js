const { AppError } = require("../utils/AppError");
const { backPath } = require("../utils/helpers");

module.exports = (schema, target = "body") => {
  return async (req, res, next) => {
    const result = schema.safeParse(req[target]);

    if (!result.success) {
      const message = result.error.issues
        .map((e) => `${e.path.join(".")}: ${e.message}`)
        .join(", ");

      if (req.accepts("html") && req.method === "POST") {
        req.session.flash = {
          type: "error",
          message: "Data validation failed: " + message,
        };
        return res.redirect(backPath(req));
      }

      throw new AppError(message, 400);
    }

    req[target] = result.data;
    next();
  };
};
