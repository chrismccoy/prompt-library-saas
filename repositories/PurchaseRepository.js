class PurchaseRepository {
  constructor(db) {
    this.db = db;
  }

  async create(data, trx = this.db) {
    await trx("purchases").insert(data);
  }

  async getByProviderId(pid) {
    return this.db("purchases")
      .where({
        provider_order_id: pid,
      })
      .first();
  }

  async listByUser(uid) {
    return this.db("purchases")
      .where({
        user_id: uid,
      })
      .orderBy("created_at", "desc");
  }

  async salesSummary() {
    const row = await this.db("purchases")
      .where("status", "COMPLETED")
      .sum("amount_cents as total")
      .count("* as count")
      .first();
    return {
      totalCents: Number(row.total) || 0,
      count: Number(row.count) || 0,
    };
  }
}

module.exports = PurchaseRepository;
