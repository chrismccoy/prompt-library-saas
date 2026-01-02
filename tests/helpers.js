Object.assign(process.env, {
  NODE_ENV: "test",
  PORT: "0",
  SESSION_SECRET: "test-session-secret-that-is-long-enough-123",
  APP_URL: "https://example.test",
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD: "admin-password-123",
  PRODUCT_PRICE: "49.00",
  CURRENCY: "USD",
  PAYPAL_CLIENT_ID: "test-paypal-id",
  PAYPAL_CLIENT_SECRET: "test-paypal-secret",
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_WEBHOOK_SECRET: "whsec_fake",
  STRIPE_PUBLISHABLE_KEY: "pk_test_fake",
  BACKUP_PATH: "./storage/test-backups",
  ADMIN_ALLOWED_IPS: "",
});

const path = require("path");
const knex = require("knex");

async function makeDb() {
  const db = knex({
    client: "better-sqlite3",
    connection: { filename: ":memory:" },
    useNullAsDefault: true,
    pool: {
      min: 1,
      max: 1,
      afterCreate: (conn, cb) => {
        conn.pragma("foreign_keys = ON");
        cb();
      },
    },
    migrations: { directory: path.join(__dirname, "..", "db", "migrations") },
  });
  await db.migrate.latest();
  return db;
}

async function addUser(db, fields = {}) {
  const n = Math.random().toString(36).slice(2, 8);
  const [row] = await db("users")
    .insert({
      email: `u${n}@example.test`,
      password_hash: "x",
      username: `user_${n}`,
      ...fields,
    })
    .returning("id");
  return typeof row === "object" ? row.id : row;
}

async function addPrompt(db, fields = {}) {
  const n = Math.random().toString(36).slice(2, 8);
  const [row] = await db("prompts")
    .insert({
      title: `Prompt ${n}`,
      slug: `prompt-${n}`,
      content: "Body text",
      status: "PUBLISHED",
      ...fields,
    })
    .returning("id");
  return typeof row === "object" ? row.id : row;
}

function makeReq(init = {}) {
  const headers = init.headers || {};
  return {
    params: {},
    body: {},
    query: {},
    session: {},
    method: "GET",
    path: "/",
    log: { error() {}, warn() {}, info() {} },
    ...init,
    headers,
    get(name) {
      return headers[name.toLowerCase()];
    },
    accepts(type) {
      return init.acceptsHtml === false ? false : type;
    },
  };
}

function makeRes(locals = {}) {
  const res = {
    locals: { currentUser: null, hasAccess: false, ...locals },
    statusCode: 200,
    redirectedTo: null,
    rendered: null,
    body: undefined,
    headers: {},
    status(code) {
      res.statusCode = code;
      return res;
    },
    redirect(a, b) {
      if (typeof a === "number") {
        res.statusCode = a;
        res.redirectedTo = b;
      } else {
        res.statusCode = 302;
        res.redirectedTo = a;
      }
      return res;
    },
    render(view, data) {
      res.rendered = { view, data };
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
    send(data) {
      res.body = data;
      return res;
    },
    set(name, value) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value;
    },
    header(name, value) {
      return res.set(name, value);
    },
    attachment(name) {
      res.headers["content-disposition"] = `attachment; filename="${name}"`;
      return res;
    },
    type(t) {
      res.headers["content-type"] = t;
      return res;
    },
  };
  return res;
}

module.exports = { makeDb, addUser, addPrompt, makeReq, makeRes };
