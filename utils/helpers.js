const slugify = (text) => {
  return String(text ?? "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w\-]+/g, "")
    .replace(/\-\-+/g, "-")
    .replace(/^-+|-+$/g, "");
};

const uniqueSlug = async (
  db,
  table,
  text,
  { fallback = "item", excludeId } = {},
) => {
  const base = slugify(text) || fallback;
  let candidate = base;
  for (let n = 2; ; n++) {
    let q = db(table).where({ slug: candidate }).first("id");
    if (excludeId !== undefined && excludeId !== null) {
      q = q.whereNot("id", excludeId);
    }
    if (!(await q)) {
      return candidate;
    }
    candidate = `${base}-${n}`;
  }
};

const backPath = (req, fallback = "/") => {
  const ref = req.get("referer") || req.get("referrer");
  if (!ref) {
    return fallback;
  }
  try {
    const url = new URL(ref, "http://placeholder.invalid");
    const host = req.get("host");
    const sameSite =
      url.host === "placeholder.invalid" || (host && url.host === host);
    const target = url.pathname + url.search;
    if (sameSite && target.startsWith("/") && !target.startsWith("//")) {
      return target;
    }
  } catch {}
  return fallback;
};

const asString = (value, fallback = "") => {
  return typeof value === "string" ? value : fallback;
};

const escapeHtml = (value) => {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
};

const toSqlTimestamp = (date = new Date()) => {
  return new Date(date).toISOString().slice(0, 19).replace("T", " ");
};

const isUniqueViolation = (err, column) => {
  return Boolean(
    err &&
      err.code === "SQLITE_CONSTRAINT_UNIQUE" &&
      (!column || String(err.message).includes(column)),
  );
};

module.exports = {
  isUniqueViolation,
  slugify,
  uniqueSlug,
  backPath,
  asString,
  escapeHtml,
  toSqlTimestamp,
};
