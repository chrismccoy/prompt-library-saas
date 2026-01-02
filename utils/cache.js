const logger = require("./logger");

class CacheService {
  constructor(ttl = 300000, maxEntries = 500) {
    this.cache = new Map();
    this.ttl = ttl;
    this.maxEntries = maxEntries;
  }

  set(key, value) {
    this.cache.delete(key);

    if (this.cache.size >= this.maxEntries) {
      this.sweep();
    }
    if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }

    this.cache.set(key, { value, expiresAt: Date.now() + this.ttl });
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    return entry.value;
  }

  sweep() {
    const now = Date.now();
    let removed = 0;
    for (const [key, entry] of this.cache) {
      if (now > entry.expiresAt) {
        this.cache.delete(key);
        removed++;
      }
    }
    return removed;
  }

  clear() {
    this.cache.clear();
    logger.info("SYSTEM_CACHE: Flushed and cleared");
  }
}

const cache = new CacheService();
cache.CacheService = CacheService;

module.exports = cache;
