const express = require("express");
const { requireAuth } = require("../middleware/auth");
const noIndex = require("../middleware/noIndex");

module.exports = (c) => {
  const router = express.Router();

  router.use(noIndex);
  router.use(requireAuth);

  router.post("/", c.initiate);

  router.get("/return", c.handleReturn);

  router.get("/success", (req, res) =>
    res.render("pages/checkout-success", { title: "Success" }),
  );

  router.get("/cancel", c.handleCancel);

  router.get("/validate-coupon", c.validateCoupon);

  return router;
};
