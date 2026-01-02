class EngineRepository {
  constructor(db) {
    this.db = db;
  }

  async listAll() {
    return this.db("engines")
      .orderBy("name", "asc");
  }

  async create(name, slug, color) {
    return this.db("engines")
      .insert({
        name: name,
        slug: slug,
        color_hex: color,
      });
  }

  async delete(id) {
    return this.db("engines")
      .where({
        id: id,
      })
      .del();
  }
}

module.exports = EngineRepository;
