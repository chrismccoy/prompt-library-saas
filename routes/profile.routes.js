const express = require("express");
const { requireAuth } = require("../middleware/auth");

module.exports = (controller) => {
  const router = express.Router();

  router.get("/leaderboard", controller.leaderboard);
  router.get("/u/:username", controller.show);

  router.post("/settings/profile", requireAuth, controller.update);

  return router;
};
