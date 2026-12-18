const { toSqlTimestamp } = require("../utils/helpers");

const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;

const normalizeCode = (code) => {
  return typeof code === "string" ? code.trim().toUpperCase() : null;
};

class SalesRepository {
  constructor(db) {
    this.db = db;
  }

  async listCoupons() {
    return this.db("coupons")
      .orderBy("created_at", "desc")
      .orderBy("id", "desc");
  }

  async createCoupon({ code, discount_percent, expires_at }) {
    await this.db("coupons").insert({
      code: normalizeCode(code),
      discount_percent,
      expires_at: expires_at ? `${expires_at} 23:59:59` : null,
      active: true,
      created_at: toSqlTimestamp(),
    });
  }

  async deleteCoupon(id) {
    return this.db("coupons").where({ id }).del();
  }

  async findValidCoupon(code) {
    const normalized = normalizeCode(code);
    if (!normalized || !COUPON_CODE_PATTERN.test(normalized)) {
      return null;
    }

    const now = toSqlTimestamp();
    return this.db("coupons")
      .where({
        code: normalized,
        active: true,
      })
      .andWhere(function () {
        this.whereNull("expires_at").orWhere("expires_at", ">=", now);
      })
      .first();
  }
}

SalesRepository.COUPON_CODE_PATTERN = COUPON_CODE_PATTERN;

module.exports = SalesRepository;
