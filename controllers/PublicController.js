const { escapeHtml } = require("../utils/helpers");

class PublicController {
  constructor(db, config) {
    this.db = db;
    this.config = config;
  }

  renderHome = (req, res) => res.render("pages/home", { title: "Home" });

  renderPricing = (req, res) =>
    res.render("pages/pricing", { title: "Pricing & Plans" });

  health = async (req, res) => {
    try {
      await this.db.raw("SELECT 1");

      res.json({
        status: "up",
        timestamp: new Date().toISOString(),
        database: "connected",
      });
    } catch (err) {
      res.status(503).json({
        status: "down",
        timestamp: new Date().toISOString(),
        error: "Database connection failed",
      });
    }
  };

  sitemap = async (req, res) => {
    const [prompts, categories] = await Promise.all([
      this.db("prompts")
        .where("status", "PUBLISHED")
        .select("slug", "updated_at"),
      this.db("categories").select("slug"),
    ]);

    const baseUrl = this.config.APP_URL.replace(/\/+$/, "");

    const entry = (path, updatedAt) => {
      const loc = `<loc>${escapeHtml(baseUrl + path)}</loc>`;
      const time = updatedAt ? new Date(updatedAt) : null;
      const lastmod =
        time && !Number.isNaN(time.getTime())
          ? `<lastmod>${time.toISOString().split("T")[0]}</lastmod>`
          : "";
      return `<url>${loc}${lastmod}</url>`;
    };

    let xml = `<?xml version="1.0" encoding="UTF-8"?>`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`;
    xml += entry("/");
    xml += entry("/library");
    xml += entry("/pricing");

    categories.forEach((c) => {
      xml += entry(`/library/category/${encodeURIComponent(c.slug)}`);
    });

    prompts.forEach((p) => {
      xml += entry(`/library/${encodeURIComponent(p.slug)}`, p.updated_at);
    });

    xml += `</urlset>`;

    res.header("Content-Type", "application/xml").send(xml);
  };
}

module.exports = PublicController;
