const { makeDb, addUser, addPrompt, makeReq, makeRes } = require("./helpers");
const { test, describe, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const knex = require("knex");

const UserRepository = require("../repositories/UserRepository");
const PromptRepository = require("../repositories/PromptRepository");
const InteractionRepository = require("../repositories/InteractionRepository");
const UserPromptRepository = require("../repositories/UserPromptRepository");
const LibraryController = require("../controllers/LibraryController");

let db;
beforeEach(async () => {
  db = await makeDb();
});
afterEach(async () => {
  await db.destroy();
});

const makeLibrary = () =>
  new LibraryController(
    new PromptRepository(db),
    { listAll: async () => [] },
    new InteractionRepository(db),
    new UserPromptRepository(db),
    { listAll: async () => [] },
    require("../services/ExporterService"),
  );

describe("item 9: password reset", () => {
  test("a reset token sets a new password once, and only for its own email", async () => {
    const AuthService = require("../services/AuthService");
    const mail = require("../services/MailService");
    const users = new UserRepository(db);
    const auth = new AuthService(users, db);
    await users.create({
      email: "reset@example.test",
      password: "old-password",
    });

    let sentToken;
    const realSend = mail.sendPasswordReset;
    mail.sendPasswordReset = async (email, token) => {
      sentToken = token;
    };
    try {
      await auth.requestPasswordReset("reset@example.test");
    } finally {
      mail.sendPasswordReset = realSend;
    }

    const stored = await db("password_resets").first();
    assert.notEqual(
      stored.token,
      sentToken,
      "only a hash of the token is stored",
    );

    await assert.rejects(
      auth.completePasswordReset("reset@example.test", sentToken, "short"),
      {
        statusCode: 400,
      },
    );
    await assert.rejects(
      auth.completePasswordReset(
        "other@example.test",
        sentToken,
        "new-password-1",
      ),
      { statusCode: 400 },
    );

    await auth.completePasswordReset(
      "RESET@example.test",
      sentToken,
      "new-password-1",
    );
    const user = await auth.login("reset@example.test", "new-password-1");
    assert.equal(user.email, "reset@example.test");

    await assert.rejects(
      auth.completePasswordReset(
        "reset@example.test",
        sentToken,
        "another-password",
      ),
      { statusCode: 400 },
      "a used token cannot be reused",
    );
  });

  test("an expired token is rejected", async () => {
    const users = new UserRepository(db);
    const id = await users.create({
      email: "late@example.test",
      password: "old-password",
    });
    await users.createResetToken(id, "tok", new Date(Date.now() - 1000));
    assert.equal(
      await users.findResetToken("late@example.test", "tok"),
      undefined,
    );
  });
});

describe("item 10: remix", () => {
  test("remixing a published prompt copies it and redirects to the editor", async () => {
    const user = await addUser(db);
    const promptId = await addPrompt(db, {
      slug: "orig",
      title: "Orig",
      content: "Body",
    });
    const req = makeReq({ params: { slug: "orig" } });
    const res = makeRes({ currentUser: { id: user } });

    await makeLibrary().remix(req, res);

    const copy = await db("user_prompts").first();
    assert.equal(copy.title, "Remix: Orig");
    assert.equal(copy.parent_prompt_id, promptId);
    assert.equal(res.redirectedTo, `/dashboard/my-prompts/${copy.id}/edit`);
    assert.equal(
      (await db("prompts").where({ id: promptId }).first()).remix_count,
      1,
    );
  });
});

describe("item 11: dashboard", () => {
  test("/dashboard renders with download history", async () => {
    const DashboardController = require("../controllers/DashboardController");
    const PurchaseRepository = require("../repositories/PurchaseRepository");
    const user = await addUser(db);
    const promptId = await addPrompt(db, { title: "Downloaded" });
    await new InteractionRepository(db).recordDownload(user, promptId, "txt");

    const res = makeRes({ currentUser: { id: user } });
    await new DashboardController(db, new PurchaseRepository(db)).index(
      makeReq(),
      res,
    );

    assert.equal(res.rendered.view, "pages/dashboard");
    assert.equal(res.rendered.data.downloads[0].title, "Downloaded");
  });
});

describe("item 12: backups", () => {
  test("writes a consistent snapshot and prunes only old backups", async () => {
    const runBackup = require("../utils/backup");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
    const fileDb = knex({
      client: "better-sqlite3",
      connection: { filename: path.join(dir, "live.sqlite") },
      useNullAsDefault: true,
    });
    try {
      await fileDb.raw("PRAGMA journal_mode = WAL");
      await fileDb.schema.createTable("t", (t) => t.integer("n"));
      await fileDb("t").insert({ n: 42 });

      const backups = path.join(dir, "backups");
      fs.mkdirSync(backups);
      fs.writeFileSync(path.join(backups, "keep-me.txt"), "not a backup");

      let last;
      for (let i = 0; i < 3; i++) {
        last = await runBackup({ db: fileDb, dir: backups, keep: 2 });
        await new Promise((r) => setTimeout(r, 5));
      }

      const names = fs.readdirSync(backups).sort();
      assert.equal(names.filter((n) => n.startsWith("backup-")).length, 2);
      assert.ok(names.includes("keep-me.txt"));

      const snap = knex({
        client: "better-sqlite3",
        connection: { filename: last },
        useNullAsDefault: true,
      });
      try {
        assert.deepEqual(await snap("t").select("n"), [{ n: 42 }]);
      } finally {
        await snap.destroy();
      }
    } finally {
      await fileDb.destroy();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("item 13: search and listing", () => {
  test("FTS syntax in user input never throws", async () => {
    const repo = new PromptRepository(db);
    await repo.save({
      title: "Email writer",
      content: "Write emails",
      status: "PUBLISHED",
    });
    for (const q of ['"', "NEAR(", "a AND", "*", "title:x", "((", "émail"]) {
      await repo.list({ search: q, status: "PUBLISHED" });
    }
    const hit = await repo.list({ search: "emai", status: "PUBLISHED" });
    assert.equal(hit.total, 1, "prefix search matches");
  });

  test("total counts only rows matching the filters", async () => {
    const repo = new PromptRepository(db);
    for (let i = 0; i < 3; i++)
      await addPrompt(db, { status: "PUBLISHED", is_free: i === 0 });
    await addPrompt(db, { status: "DRAFT" });
    assert.equal((await repo.list({ status: "PUBLISHED" })).total, 3);
    assert.equal(
      (await repo.list({ status: "PUBLISHED", isFree: true })).total,
      1,
    );
    assert.equal(
      (await repo.list({ status: "PUBLISHED", limit: 1 })).data.length,
      1,
    );
  });

  test("/library/search/:q searches, and bad paging or array input is handled", async () => {
    const repo = new PromptRepository(db);
    await repo.save({ title: "Cats", content: "meow", status: "PUBLISHED" });
    await repo.save({ title: "Dogs", content: "woof", status: "PUBLISHED" });
    const lib = makeLibrary();

    const res = makeRes();
    await lib.index(
      makeReq({ path: "/search/cats", params: { q: "cats" } }),
      res,
    );
    assert.deepEqual(
      res.rendered.data.prompts.map((p) => p.title),
      ["Cats"],
    );

    const res2 = makeRes();
    await lib.index(
      makeReq({ path: "/", query: { page: "abc", q: ["a", "b"] } }),
      res2,
    );
    assert.equal(res2.rendered.data.page, 1);
    assert.equal(res2.rendered.data.prompts.length, 2);

    const res3 = makeRes();
    await lib.apiSearch(makeReq({ query: { q: ["x", "y"] } }), res3);
    assert.deepEqual(res3.body, []);
  });

  test("a tag containing 'free' does not switch on the free-only filter", async () => {
    const res = makeRes();
    await makeLibrary().index(
      makeReq({ path: "/tag/free-stuff", params: { tag: "free-stuff" } }),
      res,
    );
    assert.equal(res.rendered.data.query.type, "");

    const res2 = makeRes();
    await makeLibrary().index(
      makeReq({ path: "/tag/x/free", params: { tag: "x" } }),
      res2,
    );
    assert.equal(res2.rendered.data.query.type, "free");
  });
});

describe("item 14: sitemap", () => {
  test("uses APP_URL, escapes values and tolerates invalid dates", async () => {
    const PublicController = require("../controllers/PublicController");
    await addPrompt(db, {
      slug: "a&b",
      status: "PUBLISHED",
      updated_at: "not-a-date",
    });
    const res = makeRes();
    await new PublicController(db, { APP_URL: "https://site.test/" }).sitemap(
      makeReq(),
      res,
    );
    assert.match(res.body, /<loc>https:\/\/site\.test\/library\/a%26b<\/loc>/);
    assert.doesNotMatch(res.body, /localhost/);
    assert.doesNotMatch(res.body, /1970/);
  });
});

describe("item 15: exporter", () => {
  const exporter = require("../services/ExporterService");

  test("fills typed placeholders and labels with regex characters", () => {
    const out = exporter
      .generateTextBuffer(
        {
          content:
            "Hi {{name}}, tone {{tone:select:a,b}}, cost [price ($)] and [link](x)",
        },
        JSON.stringify([
          { label: "name", value: "Ann" },
          { label: "Tone", value: "a" },
          { label: "price ($)", value: "5" },
          { label: "link", value: "NO" },
        ]),
      )
      .toString();
    assert.equal(out, "Hi Ann, tone a, cost 5 and [link](x)");
  });

  test("malformed variables leave the content unchanged", () => {
    for (const bad of ["{not json", '{"label":"x"}', "[1,2]"]) {
      const out = exporter
        .generateTextBuffer({ content: "Keep {{x}}" }, bad)
        .toString();
      assert.equal(out, "Keep {{x}}");
    }
  });

  test("VariableParser reads negative and zero ranges", () => {
    const parser = require("../utils/VariableParser");
    const [v] = parser.parse("{{n:number:-5-0}}");
    assert.deepEqual(v.options, { min: -5, max: 0 });
  });
});
