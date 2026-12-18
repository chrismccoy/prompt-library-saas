const express = require("express");
const { rateLimit } = require("express-rate-limit");
const noIndex = require("../middleware/noIndex");

const makeLimiter = ({ limit, windowMs, redirectTo }) => {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => {
      req.session.flash = {
        type: "error",
        message: "Too many attempts. Please wait a few minutes and try again.",
      };
      res.redirect(redirectTo);
    },
  });
};

module.exports = (c) => {
  const router = express.Router();
  const fifteenMinutes = 15 * 60 * 1000;

  const loginLimiter = makeLimiter({
    limit: 10,
    windowMs: fifteenMinutes,
    redirectTo: "/login",
  });
  const registerLimiter = makeLimiter({
    limit: 5,
    windowMs: 4 * fifteenMinutes,
    redirectTo: "/register",
  });
  const forgotLimiter = makeLimiter({
    limit: 5,
    windowMs: 4 * fifteenMinutes,
    redirectTo: "/forgot-password",
  });
  const resetLimiter = makeLimiter({
    limit: 10,
    windowMs: fifteenMinutes,
    redirectTo: "/forgot-password",
  });

  router.use(
    ["/login", "/register", "/logout", "/forgot-password", "/reset-password"],
    noIndex,
  );

  router.get("/login", c.renderLogin);
  router.post("/login", loginLimiter, c.login);

  router.get("/register", c.renderRegister);
  router.post("/register", registerLimiter, c.register);

  router.post("/logout", c.logout);

  router.get("/forgot-password", c.renderForgotPassword);
  router.post("/forgot-password", forgotLimiter, c.sendResetLink);

  router.get("/reset-password", c.renderResetPassword);
  router.post("/reset-password", resetLimiter, c.resetPassword);

  return router;
};
