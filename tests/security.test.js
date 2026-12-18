const { makeDb, addUser, addPrompt, makeReq, makeRes } = require("./helpers");
const { test, describe, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const CollectionRepository = require("../repositories/CollectionRepository");
const CollectionController = require("../controllers/CollectionController");
const PromptRepository = require("../repositories/PromptRepository");
const InteractionRepository = require("../repositories/InteractionRepository");
const LibraryController = require("../controllers/LibraryController");

let db;
beforeEach(async () => {
  db = await makeDb();
});
afterEach(async () => {
  await db.destroy();
});

const serve = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });

describe("item 1: collection IDOR", () => {
  test("a user cannot remove items from another user's collection", async () => {
    const owner = await addUser(db);
    const attacker = await addUser(db);
    const promptId = await addPrompt(db);
    const repo = new CollectionRepository(db);
    const collectionId = await repo.create(owner, "Mine");
    await repo.addItem(collectionId, promptId);

    const controller = new CollectionController(repo);
    const req = makeReq({
      params: { id: String(collectionId), promptId: String(promptId) },
    });
    const res = makeRes({ currentUser: { id: attacker } });

    await assert.rejects(controller.removeItem(req, res), { statusCode: 403 });
    const remaining = await db("collection_items").where({
      collection_id: collectionId,
    });
    assert.equal(remaining.length, 1);
  });

  test("the owner can remove an item and is sent back to a same-site page", async () => {
    const owner = await addUser(db);
    const promptId = await addPrompt(db);
    const repo = new CollectionRepository(db);
    const collectionId = await repo.create(owner, "Mine");
    await repo.addItem(collectionId, promptId);

    const controller = new CollectionController(repo);
    const req = makeReq({
      params: { id: String(collectionId), promptId: String(promptId) },
      headers: { referer: "https://evil.example/phish", host: "app.test" },
    });
    const res = makeRes({ currentUser: { id: owner } });
    await controller.removeItem(req, res);

    assert.equal(res.redirectedTo, "/dashboard/collections");
    const remaining = await db("collection_items").where({
      collection_id: collectionId,
    });
    assert.equal(remaining.length, 0);
  });
});

describe("item 2: uploads", () => {
  test("the stored extension comes from the MIME type, not the client file name", async () => {
    const upload = require("../middleware/upload");
    const app = express();
    app.post("/up", upload.single("file"), (req, res) => {
      require("fs").unlinkSync(req.file.path);
      res.json({ filename: req.file.filename });
    });
    app.use((err, req, res, next) =>
      res.status(err.statusCode || 500).json({ e: err.message }),
    );
    const srv = await serve(app);
    try {
      const form = new FormData();
      form.append(
        "file",
        new Blob(["<script>alert(1)</script>"], { type: "image/png" }),
        "x.html",
      );
      const r = await fetch(`${srv.url}/up`, { method: "POST", body: form });
      const body = await r.json();
      assert.equal(r.status, 200);
      assert.match(body.filename, /^\d+-[0-9a-f]{16}\.png$/);
    } finally {
      await srv.close();
    }
  });

  test("uploads are served with nosniff and a sandboxing CSP", async () => {
    const fs = require("fs");
    const path = require("path");
    const { app } = require("../server");
    const dir = path.join(__dirname, "..", "public", "uploads");
    fs.mkdirSync(dir, { recursive: true });
    const name = `test-${Date.now()}.png`;
    fs.writeFileSync(path.join(dir, name), "not really a png");
    const srv = await serve(app);
    try {
      const r = await fetch(`${srv.url}/public/uploads/${name}`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.match(r.headers.get("content-security-policy") || "", /sandbox/);
    } finally {
      fs.unlinkSync(path.join(dir, name));
      await srv.close();
    }
  });
});

describe("item 3: reset links are encoded", () => {
  test("MailService builds a percent-encoded reset URL", () => {
    const mail = require("../services/MailService");
    const url = new URL(
      mail.buildResetUrl("a+b&role=admin@example.test", "tok"),
    );
    assert.equal(url.searchParams.get("email"), "a+b&role=admin@example.test");
    assert.equal(url.searchParams.get("role"), null);
  });

  test("a failed reset redirects with an encoded query string", async () => {
    const AuthController = require("../controllers/AuthController");
    const { AppError } = require("../utils/AppError");
    const controller = new AuthController({
      completePasswordReset: async () => {
        throw new AppError("Invalid or expired reset token.", 400);
      },
    });
    const req = makeReq({
      body: {
        email: "x@example.test&admin=1",
        token: "t#frag",
        password: "longenough",
      },
    });
    const res = makeRes();
    await controller.resetPassword(req, res);
    const url = new URL(res.redirectedTo, "http://h");
    assert.equal(url.pathname, "/reset-password");
    assert.equal(url.searchParams.get("email"), "x@example.test&admin=1");
    assert.equal(url.searchParams.get("token"), "t#frag");
    assert.equal(url.searchParams.get("admin"), null);
  });
});

describe("item 4: rate limiting and account enumeration", () => {
  test("POST /login is rate limited per client", async () => {
    let calls = 0;
    const stub = new Proxy({}, { get: () => (req, res) => res.end() });
    const router = require("../routes/auth.routes")(
      Object.assign(Object.create(stub), {
        login: (req, res) => {
          calls++;
          res.redirect("/library");
        },
      }),
    );
    const app = express();
    app.use((req, res, next) => {
      req.session = {};
      next();
    });
    app.use(router);
    const srv = await serve(app);
    try {
      let last;
      for (let i = 0; i < 11; i++) {
        last = await fetch(`${srv.url}/login`, {
          method: "POST",
          redirect: "manual",
        });
      }
      assert.equal(calls, 10);
      assert.equal(last.status, 302);
      assert.equal(last.headers.get("location"), "/login");
    } finally {
      await srv.close();
    }
  });

  test("a failing reset request shows the same message as an unknown email", async () => {
    const AuthController = require("../controllers/AuthController");
    const controller = new AuthController({
      requestPasswordReset: async (email) => {
        if (email === "known@example.test") throw new Error("SMTP down");
      },
    });
    const flashes = [];
    for (const email of [
      "known@example.test",
      "unknown@example.test",
      undefined,
    ]) {
      const req = makeReq({ body: { email } });
      const res = makeRes();
      await controller.sendResetLink(req, res);
      assert.equal(res.redirectedTo, "/forgot-password");
      flashes.push(JSON.stringify(req.session.flash));
    }
    assert.equal(new Set(flashes).size, 1);
  });
});

describe("item 5: PayPal order IDs", () => {
  test("captureOrder rejects a malformed order ID without calling PayPal", async () => {
    const PayPalService = require("../services/PayPalService");
    const svc = new PayPalService();
    let fetched = false;
    svc.getAccessToken = async () => "t";
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetched = true;
      throw new Error("network disabled in tests");
    };
    try {
      await assert.rejects(svc.captureOrder("../../v1/identity"), {
        statusCode: 400,
      });
      await assert.rejects(svc.captureOrder(["A"]), { statusCode: 400 });
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(fetched, false);
  });
});

describe("item 6: drafts are not public", () => {
  const makeController = () =>
    new LibraryController(
      new PromptRepository(db),
      { listAll: async () => [] },
      new InteractionRepository(db),
      {},
      { listAll: async () => [] },
    );

  test("a draft's page is a 404 for visitors and visible to admins", async () => {
    await addPrompt(db, { slug: "secret-draft", status: "DRAFT" });
    const controller = makeController();

    await assert.rejects(
      controller.show(makeReq({ params: { slug: "secret-draft" } }), makeRes()),
      { statusCode: 404 },
    );
    await assert.rejects(
      controller.download(
        makeReq({ params: { slug: "secret-draft" } }),
        makeRes({ hasAccess: true }),
      ),
      { statusCode: 404 },
    );

    const res = makeRes({
      currentUser: { id: 1, role: "ADMIN" },
      hasAccess: true,
    });
    await controller.show(makeReq({ params: { slug: "secret-draft" } }), res);
    assert.equal(res.rendered.view, "pages/prompt");
  });

  test("the library listing leaves drafts out", async () => {
    await addPrompt(db, { slug: "pub", status: "PUBLISHED" });
    await addPrompt(db, { slug: "draft", status: "DRAFT" });
    require("../utils/cache").clear();
    const res = makeRes();
    await makeController().index(makeReq({ path: "/" }), res);
    const slugs = res.rendered.data.prompts.map((p) => p.slug);
    assert.deepEqual(slugs, ["pub"]);
  });

  test("favorites on a public profile list published prompts without content", async () => {
    const user = await addUser(db);
    const pub = await addPrompt(db, { content: "PAID TEXT" });
    const draft = await addPrompt(db, { status: "DRAFT" });
    await db("prompt_favorites").insert([
      { user_id: user, prompt_id: pub },
      { user_id: user, prompt_id: draft },
    ]);
    const favs = await new InteractionRepository(db).getFavoritesByUser(user);
    assert.equal(favs.length, 1);
    assert.equal(favs[0].content, undefined);
  });
});

describe("item 7: private collections", () => {
  test("following a private or missing collection is a 404", async () => {
    const owner = await addUser(db);
    const fan = await addUser(db);
    const repo = new CollectionRepository(db);
    const privateId = await repo.create(owner, "Private", false);
    const controller = new CollectionController(repo);

    for (const id of [String(privateId), "99999"]) {
      await assert.rejects(
        controller.toggleFollow(
          makeReq({ params: { id } }),
          makeRes({ currentUser: { id: fan } }),
        ),
        { statusCode: 404 },
      );
    }
    assert.equal((await db("collection_follows")).length, 0);
  });

  test("a followed collection made private is no longer listed", async () => {
    const owner = await addUser(db);
    const fan = await addUser(db);
    const repo = new CollectionRepository(db);
    const id = await repo.create(owner, "Public", true);
    await repo.toggleFollow(fan, id);
    await repo.updatePrivacy(owner, id, false);
    assert.equal((await repo.getFollowedByUser(fan)).length, 0);
  });
});

describe("item 8: low-severity exposure", () => {
  test("templates receive only the safe config subset", () => {
    const config = require("../config");
    const res = makeRes();
    require("../middleware/viewGlobals")(config)(makeReq(), res, () => {});
    assert.deepEqual(Object.keys(res.locals.config), ["APP_URL"]);
    assert.equal(
      JSON.stringify(res.locals).includes(config.SESSION_SECRET),
      false,
    );
  });

  test("/health does not reveal the environment", async () => {
    const PublicController = require("../controllers/PublicController");
    const res = makeRes();
    await new PublicController(db, require("../config")).health(makeReq(), res);
    assert.equal(res.body.status, "up");
    assert.equal("env" in res.body, false);
  });

  test("trending searches need several hits and never show emails", async () => {
    const repo = new InteractionRepository(db);
    await repo.logSearch("someone@private.test", 5);
    await repo.logSearch("someone@private.test", 5);
    await repo.logSearch("someone@private.test", 5);
    await repo.logSearch("rare query", 5);
    for (let i = 0; i < 3; i++) await repo.logSearch("popular", 5);
    const trending = await repo.getTrendingSearches(10);
    assert.deepEqual(
      trending.map((t) => t.query),
      ["popular"],
    );
  });
});
