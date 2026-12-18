const path = require("path");
const { normalizeIp, parseEntry, matchesAny } = require("../utils/ipRange");
const noStore = require("./noStore");

const refuseWithText = (req, res) => {
  res.type("text/plain").send("Forbidden");
};

const adminAllowList = (allowed, { refuse = refuseWithText } = {}) => {
  const entries = allowed.map(parseEntry);

  return (req, res, next) => {
    if (!entries.length) return next();

    const address = normalizeIp(req.ip);
    if (matchesAny(entries, address)) return next();

    res.status(403);
    return noStore(req, res, () => refuse(req, res, address));
  };
};

const guardPaths = (urls, guard) => {
  const targets = new Set(urls.map((url) => url.toLowerCase()));

  return (req, res, next) => {
    let decoded;
    try {
      decoded = decodeURIComponent(req.path);
    } catch {
      return next();
    }
    let normalized = path.posix.normalize(decoded);
    while (normalized.length > 1 && normalized.endsWith("/"))
      normalized = normalized.slice(0, -1);
    if (targets.has(normalized.toLowerCase())) return guard(req, res, next);
    return next();
  };
};

module.exports = { adminAllowList, guardPaths };
