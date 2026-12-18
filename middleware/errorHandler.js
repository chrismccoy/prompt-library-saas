const logger = require("../utils/logger");
const config = require("../config");

const UPLOAD_MESSAGES = Object.freeze({
  LIMIT_FILE_SIZE: `File is too large (maximum ${config.UPLOAD_MAX_SIZE_MB} MB).`,
  LIMIT_FILE_COUNT: "Too many files in one upload.",
  LIMIT_UNEXPECTED_FILE: "Unexpected file field in the upload.",
});

const wantsJson = (req) => {
  return Boolean(
    req.xhr ||
      req.is("application/json") ||
      req.accepts(["html", "json"]) === "json",
  );
};

module.exports = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = err.statusCode || err.status || 500;
  let message = err.isOperational
    ? err.message
    : "An unexpected error occurred. Please try again later.";
  let title = "Server Error";

  if (err.name === "MulterError") {
    statusCode = 400;
    message = UPLOAD_MESSAGES[err.code] || "The upload could not be processed.";
  }

  if (err.code === "EBADCSRFTOKEN") {
    statusCode = 403;
    title = "Security Session Expired";
    message =
      "Your form session has timed out for security reasons. Please refresh the page and try again.";
  } else if (statusCode === 404) {
    title = "Page Not Found";
  } else if (statusCode === 403) {
    title = "Access Denied";
  } else if (statusCode === 401) {
    title = "Unauthorized";
  } else if (statusCode === 400) {
    title = "Bad Request";
  }

  if (statusCode >= 500) {
    logger.error({ err, path: req.path }, "UNHANDLED_EXCEPTION");
  }

  if (wantsJson(req)) {
    return res.status(statusCode).json({
      error: message,
      code: err.code || "INTERNAL_ERROR",
    });
  }

  res.status(statusCode).render("pages/error", {
    status: statusCode,
    title,
    message,
    csrfToken: res.locals.csrfToken || "",
    currentUser: res.locals.currentUser || null,
    hasAccess: res.locals.hasAccess || false,
  });
};

module.exports.wantsJson = wantsJson;
