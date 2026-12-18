const { addUser, addPrompt } = require("./helpers");
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const Keygrip = require("keygrip");

const ROOT = path.join(__dirname, "..");
const ROBOTS_META = '<meta name="robots" content="noindex" />';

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

const serveChild = (env) =>
  new Promise((resolve, reject) => {
    const script = `
      const db = require("./db");
      (async () => {
        await db.migrate.latest();
        const { app } = require("./server");
        const server = app.listen(0, "127.0.0.1", () => console.log("PORT " + server.address().port));
      })();
    `;
    const child = spawn(process.execPath, ["-e", script], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`server did not start: ${err}`));
    }, 15000);
    child.stderr.on("data", (d) => {
      err += d;
    });
    child.stdout.on("data", (d) => {
      out += d;
      const match = out.match(/PORT (\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({
          url: `http://127.0.0.1:${match[1]}`,
          close: () =>
            new Promise((r) => {
              child.on("exit", r);
              child.kill("SIGKILL");
            }),
        });
      }
    });
  });

const sessionCookie = (userId) => {
  const value = Buffer.from(JSON.stringify({ userId })).toString("base64");
  const sig = new Keygrip([process.env.SESSION_SECRET]).sign(
    `session=${value}`,
  );
  return `session=${value}; session.sig=${sig}`;
};

describe("item 35: admin IP allow list", () => {
  let srv;
  before(async () => {
    srv = await serveChild({
      ADMIN_ALLOWED_IPS: "203.0.113.7, 10.0.0.0/8",
      TRUST_PROXY: "1",
    });
  });
  after(async () => {
    await srv.close();
  });

  const get = (url, ip, headers = {}) =>
    fetch(`${srv.url}${url}`, {
      headers: { "x-forwarded-for": ip, ...headers },
      redirect: "manual",
    });

  test("/admin from an address that is not listed is a 403 forbidden page", async () => {
    for (const url of ["/admin", "/admin/users", "/ADMIN/prompts/new"]) {
      const r = await get(url, "198.51.100.9");
      assert.equal(r.status, 403, url);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(r.headers.get("x-robots-tag"), "noindex");
      const html = await r.text();
      assert.match(html, /Forbidden/);
      assert.ok(html.includes(ROBOTS_META));
    }

    const post = await fetch(`${srv.url}/admin/users/1/grant`, {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.9" },
    });
    assert.equal(post.status, 403);
    assert.equal(post.headers.get("cache-control"), "no-store");
  });

  test("a JSON request gets a JSON refusal", async () => {
    const r = await get("/admin", "198.51.100.9", {
      accept: "application/json",
    });
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { error: "Forbidden" });
  });

  test("a listed address or range reaches the admin area", async () => {
    for (const ip of ["203.0.113.7", "10.1.2.3"]) {
      const r = await get("/admin", ip);
      assert.equal(r.status, 403);
      assert.equal(
        await r.text(),
        "Forbidden: Administrative access required.",
      );
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(r.headers.get("x-robots-tag"), "noindex");
    }
  });

  test("member and public pages still work from an address that is not listed", async () => {
    for (const url of ["/login", "/register", "/", "/pricing", "/library"]) {
      const r = await get(url, "198.51.100.9");
      assert.equal(r.status, 200, url);
    }
    const dashboard = await get("/dashboard", "198.51.100.9");
    assert.equal(dashboard.status, 302);
    assert.equal(dashboard.headers.get("location"), "/login");
  });
});

describe("item 36: allow list configuration", () => {
  test("a bad entry stops startup and names the variable", () => {
    const r = runNode('require("./config")', {
      ADMIN_ALLOWED_IPS: "10.0.0.1, nope",
      TRUST_PROXY: "1",
    });
    assert.notEqual(r.status, 0);
    assert.match(
      r.stderr,
      /Invalid configuration: ADMIN_ALLOWED_IPS: "nope" is not an address/,
    );
    assert.match(r.stderr, /CONFIGURATION_ERROR/);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  });

  test("a list without TRUST_PROXY stops startup", () => {
    for (const trust of ["", "0", "false"]) {
      const r = runNode('require("./config")', {
        ADMIN_ALLOWED_IPS: "10.0.0.1",
        TRUST_PROXY: trust,
      });
      assert.notEqual(r.status, 0, trust);
      assert.match(
        r.stderr,
        /Invalid configuration: ADMIN_ALLOWED_IPS needs TRUST_PROXY set as well/,
      );
      assert.match(r.stderr, /CONFIGURATION_ERROR/);
      assert.doesNotMatch(r.stderr, /\n\s+at /);
    }
  });

  test("a valid list is parsed and an empty one means no restriction", () => {
    const r = runNode(
      'console.log(JSON.stringify(require("./config").ADMIN_ALLOWED_IPS))',
      {
        ADMIN_ALLOWED_IPS: " 203.0.113.7 , 10.9.8.7/8,::ffff:192.0.2.1 ",
        TRUST_PROXY: "1",
      },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()), [
      "203.0.113.7",
      "10.0.0.0/8",
      "192.0.2.1",
    ]);

    const empty = runNode(
      'console.log(JSON.stringify(require("./config").ADMIN_ALLOWED_IPS))',
      {
        ADMIN_ALLOWED_IPS: "",
        TRUST_PROXY: "",
      },
    );
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(empty.stdout.trim().split("\n").pop(), "[]");
  });
});

describe("item 37: noindex", () => {
  let srv;
  let db;
  let adminCookie;
  let slug;

  before(async () => {
    db = require("../db");
    await db.migrate.latest();
    const adminId = await addUser(db, { role: "ADMIN" });
    adminCookie = sessionCookie(adminId);
    const promptId = await addPrompt(db);
    slug = (await db("prompts").where({ id: promptId }).first()).slug;
    srv = await serve(require("../server").app);
  });
  after(async () => {
    await srv.close();
    await db.destroy();
  });

  const get = (url, headers = {}) =>
    fetch(`${srv.url}${url}`, { headers, redirect: "manual" });

  test("the empty allow list lets the admin in, with no-store and noindex", async () => {
    const r = await get("/admin", { cookie: adminCookie });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("x-robots-tag"), "noindex");
    assert.ok((await r.text()).includes(ROBOTS_META));
  });

  test("auth, dashboard, checkout and favorites pages carry the header and the meta tag", async () => {
    const pages = [
      "/login",
      "/register",
      "/forgot-password",
      "/reset-password?token=t&email=a%40example.test",
      "/dashboard",
      "/dashboard/settings",
      "/dashboard/collections",
      "/checkout/success",
      "/library/favorites",
      "/admin/users",
    ];
    for (const url of pages) {
      const r = await get(url, { cookie: adminCookie });
      assert.equal(r.status, 200, url);
      assert.equal(r.headers.get("x-robots-tag"), "noindex", url);
      assert.ok((await r.text()).includes(ROBOTS_META), url);
    }
  });

  test("redirects and posts on those routes carry the header too", async () => {
    for (const url of [
      "/dashboard",
      "/checkout/success",
      "/library/favorites",
    ]) {
      const r = await get(url);
      assert.equal(r.status, 302, url);
      assert.equal(r.headers.get("x-robots-tag"), "noindex", url);
    }
    const page = await get("/login");
    const cookie = page.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const token = (await page.text()).match(/name="_csrf" value="([^"]+)"/)[1];
    const r = await fetch(`${srv.url}/logout`, {
      method: "POST",
      headers: { cookie, "x-csrf-token": token },
      redirect: "manual",
    });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("x-robots-tag"), "noindex");
  });

  test("public pages stay indexable", async () => {
    for (const url of [
      "/",
      "/pricing",
      "/library",
      `/library/${slug}`,
      "/leaderboard",
    ]) {
      const r = await get(url);
      assert.equal(r.status, 200, url);
      assert.equal(r.headers.get("x-robots-tag"), null, url);
      assert.equal(r.headers.get("cache-control") === "no-store", false, url);
      assert.equal((await r.text()).includes('name="robots"'), false, url);
    }
  });
});
