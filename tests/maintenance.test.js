const { makeDb, addUser, addPrompt, makeReq, makeRes } = require("./helpers");
const { test, describe, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync, spawn } = require("child_process");
const express = require("express");

const ROOT = path.join(__dirname, "..");

let db;
beforeEach(async () => {
  db = await makeDb();
});
afterEach(async () => {
  await db.destroy();
});
after(async () => {
  await require("../db").destroy();
});

const runNode = (code, env = {}) =>
  spawnSync(process.execPath, ["-e", code], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 20000,
  });

const serve = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r)),
      }),
    );
  });

describe("item 23: validate middleware", () => {
  test("reports zod 4 issues instead of throwing a TypeError", async () => {
    const { z } = require("zod");
    const mw = require("../middleware/validate")(z.object({ n: z.number() }));

    await assert.rejects(
      mw(
        makeReq({ method: "POST", body: { n: "x" }, acceptsHtml: false }),
        makeRes(),
        () => {},
      ),
      { statusCode: 400, message: /^n: / },
    );

    const req = makeReq({
      method: "POST",
      body: {},
      headers: { referer: "/form" },
    });
    const res = makeRes();
    await mw(req, res, () => {});
    assert.equal(res.redirectedTo, "/form");
    assert.equal(req.session.flash.type, "error");
  });
});

describe("item 24: duplicate webhook route", () => {
  test("the checkout router no longer defines the Stripe webhook", () => {
    const router = require("../routes/checkout.routes")(
      new Proxy({}, { get: () => () => {} }),
    );
    const paths = router.stack.filter((l) => l.route).map((l) => l.route.path);
    assert.equal(paths.includes("/webhook/stripe"), false);
  });
});

describe("item 25: config", () => {
  test("dead variables are gone and TRUST_PROXY is parsed", () => {
    const config = require("../config");
    for (const key of [
      "PAYPAL_WEBHOOK_ID",
      "STRIPE_PUBLISHABLE_KEY",
      "ENABLE_ADVANCED_FILTERING",
    ]) {
      assert.equal(key in config, false, key);
    }
    const r = runNode(
      'console.log(JSON.stringify(require("./config").TRUST_PROXY))',
      {
        TRUST_PROXY: "1",
      },
    );
    assert.equal(r.stdout.trim().split("\n").pop(), "1");
  });

  test("an invalid environment is reported without deprecated zod calls", () => {
    const r = runNode('require("./config")', { APP_URL: "not a url" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /CONFIGURATION_ERROR/);
    assert.match(r.stderr, /APP_URL/);
  });
});

describe("item 26: test database", () => {
  test("db/index.js works with NODE_ENV=test", async () => {
    const shared = require("../db");
    assert.deepEqual(await shared.raw("select 1 as one"), [{ one: 1 }]);
  });
});

describe("item 27: server", () => {
  test("an unknown route answers 404 with its real message", async () => {
    const { app } = require("../server");
    const srv = await serve(app);
    try {
      const r = await fetch(`${srv.url}/no/such/page`, {
        headers: { accept: "application/json" },
      });
      assert.equal(r.status, 404);
      assert.deepEqual(await r.json(), {
        error: "The requested resource was not found.",
        code: "NOT_FOUND",
      });
    } finally {
      await srv.close();
    }
  });

  test("SIGTERM closes the server and exits 0", async () => {
    const script = `
      const db = require("./db");
      (async () => {
        await db.migrate.latest();
        const { start } = require("./server");
        const server = await start();
        server.on("listening", () => process.kill(process.pid, "SIGTERM"));
      })();
    `;
    const child = spawn(process.execPath, ["-e", script], {
      cwd: ROOT,
      env: {
        ...process.env,
        BACKUP_PATH: fs.mkdtempSync(path.join(require("os").tmpdir(), "bk-")),
      },
      stdio: "ignore",
    });
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
      child.on("exit", (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    assert.equal(code, 0);
  });
});

describe("item 28: error handler", () => {
  const errorHandler = require("../middleware/errorHandler");

  test("an oversized upload is a 400 with a clear message", () => {
    const multer = require("multer");
    const res = makeRes();
    errorHandler(
      new multer.MulterError("LIMIT_FILE_SIZE"),
      makeReq({ xhr: true, is: () => false }),
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /too large/);
  });

  test("fetch calls with a JSON body get JSON; page loads get HTML", () => {
    const { AppError } = require("../utils/AppError");
    const json = makeRes();
    errorHandler(
      new AppError("Upgrade required.", 403),
      makeReq({ is: (t) => t === "application/json", accepts: () => "html" }),
      json,
    );
    assert.deepEqual(json.body, {
      error: "Upgrade required.",
      code: "APP_ERROR",
    });

    const html = makeRes();
    errorHandler(
      new AppError("Nope", 404),
      makeReq({ is: () => false, accepts: () => "html" }),
      html,
    );
    assert.equal(html.rendered.view, "pages/error");
  });
});

describe("item 29: repositories instead of raw queries", () => {
  test("analytics runs through repositories and the user list hides password hashes", async () => {
    const repos = require("../repositories")(db);
    const AdminController = require("../controllers/AdminController");
    const admin = new AdminController(
      repos.prompts,
      repos.categories,
      repos.users,
      repos.sales,
      repos.engines,
      repos.purchases,
      repos.interactions,
    );
    const user = await addUser(db);
    await repos.users.grantEntitlement(user, "ALL_LIBRARY");
    await repos.purchases.create({
      user_id: user,
      provider: "stripe",
      provider_order_id: "cs_1",
      amount_cents: 4900,
      currency: "USD",
    });
    await repos.interactions.logSearch("nothing here", 0);

    const res = makeRes();
    await admin.analytics(makeReq(), res);
    assert.deepEqual(res.rendered.data.analytics, {
      total_revenue_cents: 4900,
      sales_count: 1,
      user_count: 1,
      top_misses: [{ query: "nothing here", count: 1 }],
    });

    const [row] = await repos.users.list({ limit: 10, offset: 0 });
    assert.equal("password_hash" in row, false);
    assert.equal(Boolean(row.has_access), true);
  });
});

describe("item 30: no res.redirect('back')", () => {
  test("no source file uses the deprecated magic string", () => {
    const offenders = [];
    for (const dir of [
      "controllers",
      "middleware",
      "routes",
      "services",
      "utils",
    ]) {
      for (const f of fs.readdirSync(path.join(ROOT, dir))) {
        const src = fs.readFileSync(path.join(ROOT, dir, f), "utf8");
        if (
          /res\.redirect\(\s*["']back["']\s*\)/.test(
            src.replace(/\/\*[\s\S]*?\*\//g, ""),
          )
        ) {
          offenders.push(`${dir}/${f}`);
        }
      }
    }
    assert.deepEqual(offenders, []);
  });
});

describe("item 31: injected dependencies are the ones used", () => {
  test("the exporter is injected into the library controller", () => {
    const services = {
      exporter: { generateTextBuffer() {} },
      auth: {},
      order: {},
    };
    const repos = require("../repositories")(db);
    const controllers = require("../controllers")(
      services,
      repos,
      db,
      require("../config"),
    );
    assert.equal(controllers.library.exporter, services.exporter);
    assert.equal(
      controllers.public.config.APP_URL,
      require("../config").APP_URL,
    );
  });
});

describe("item 32: router factories", () => {
  test("building a router twice does not double its routes", () => {
    const stub = new Proxy({}, { get: () => () => {} });
    for (const file of ["admin", "dashboard", "library", "profile"]) {
      const make = require(`../routes/${file}.routes`);
      const first = make(stub, stub, stub, stub).stack.length;
      const second = make(stub, stub, stub, stub).stack.length;
      assert.equal(second, first, file);
    }
  });
});

describe("item 33: cache, logger, timestamps and search index", () => {
  test("the cache never grows past its cap", () => {
    const { CacheService } = require("../utils/cache");
    const cache = new CacheService(60000, 3);
    for (let i = 0; i < 10; i++) cache.set(`k${i}`, i);
    assert.equal(cache.cache.size, 3);
    assert.equal(cache.get("k9"), 9);
    assert.equal(cache.get("k0"), null);
  });

  test("nested secrets are redacted from logs", () => {
    const pino = require("pino");
    const { REDACT_PATHS } = require("../utils/logger");
    const lines = [];
    const log = pino(
      { redact: [...REDACT_PATHS] },
      { write: (l) => lines.push(l) },
    );
    log.info(
      {
        user: { password_hash: "HASH", token: "TOK" },
        body: { password: "PW" },
      },
      "x",
    );
    assert.doesNotMatch(lines.join(""), /HASH|TOK|PW/);
  });

  test("newsletter sign-ups store a text timestamp", async () => {
    const NewsletterRepository = require("../repositories/NewsletterRepository");
    await new NewsletterRepository(db).subscribe("a@b.test");
    const [row] = await db.raw(
      "select typeof(created_at) t from newsletter_subscribers",
    );
    assert.equal(row.t, "text");
  });

  test("the search index follows inserts, updates and deletes by itself", async () => {
    const id = await addPrompt(db, { title: "Zebra crossing" });
    const search = async (q) =>
      db.raw("select rowid from prompts_fts where prompts_fts match ?", [q]);
    assert.equal((await search("zebra")).length, 1);

    await db("prompts").where({ id }).update({ title: "Giraffe" });
    assert.equal((await search("zebra")).length, 0);
    assert.equal((await search("giraffe")).length, 1);

    await db("prompts").where({ id }).del();
    assert.equal((await search("giraffe")).length, 0);
  });

  test("migration 02 normalizes old epoch and date-only timestamps", async () => {
    const legacy = await makeDb();
    try {
      await legacy.migrate.down();
      await legacy("coupons").insert({
        code: "OLD",
        discount_percent: 5,
        expires_at: "2030-01-01",
      });
      await legacy.raw(
        "insert into newsletter_subscribers (email, created_at) values ('x@y.z', 1700000000000)",
      );
      await legacy.migrate.latest();
      assert.equal(
        (await legacy("coupons").first()).expires_at,
        "2030-01-01 23:59:59",
      );
      assert.equal(
        (await legacy("newsletter_subscribers").first()).created_at,
        "2023-11-14 22:13:20",
      );
    } finally {
      await legacy.destroy();
    }
  });
});

describe("item 34: CSRF header name", () => {
  test("the CSRF-Token header sent by the playlist page is accepted", async () => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.session = app.locals.session || (app.locals.session = {});
      next();
    });
    app.use(require("../middleware/csrf"));
    app.get("/token", (req, res) => res.json({ token: req.csrfToken() }));
    app.post("/follow", (req, res) => res.json({ ok: true }));
    app.use((err, req, res, next) => res.status(403).json({ code: err.code }));

    const srv = await serve(app);
    try {
      const { token } = await (await fetch(`${srv.url}/token`)).json();
      const r = await fetch(`${srv.url}/follow`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "CSRF-Token": token },
      });
      assert.equal(r.status, 200);
    } finally {
      await srv.close();
    }
  });
});
