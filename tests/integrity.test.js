const { makeDb, addUser, addPrompt, makeReq, makeRes } = require("./helpers");
const { test, describe, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const UserRepository = require("../repositories/UserRepository");
const PromptRepository = require("../repositories/PromptRepository");
const InteractionRepository = require("../repositories/InteractionRepository");
const PurchaseRepository = require("../repositories/PurchaseRepository");
const SalesRepository = require("../repositories/SalesRepository");
const CollectionRepository = require("../repositories/CollectionRepository");
const UserPromptRepository = require("../repositories/UserPromptRepository");
const OrderService = require("../services/OrderService");
const { toSqlTimestamp } = require("../utils/helpers");

let db;
beforeEach(async () => {
  db = await makeDb();
});
afterEach(async () => {
  await db.destroy();
});

const makeOrders = (providers = {}) =>
  new OrderService(
    db,
    providers.paypal || {},
    providers.stripe || {},
    new PurchaseRepository(db),
    new UserRepository(db),
    new SalesRepository(db),
    require("../config"),
  );

const stripeEvent = (type, session) => ({
  type,
  data: {
    object: {
      id: "cs_test_1",
      payment_intent: "pi_1",
      amount_total: 4900,
      currency: "usd",
      payment_status: "paid",
      metadata: {},
      ...session,
    },
  },
});

describe("item 16: payment fulfillment", () => {
  test("a redelivered Stripe event is acknowledged without a second purchase", async () => {
    const user = await addUser(db);
    const orders = makeOrders();
    const event = stripeEvent("checkout.session.completed", {
      client_reference_id: String(user),
      metadata: { couponCode: "SAVE10" },
    });

    assert.deepEqual(await orders.processStripeWebhook(event), {
      success: true,
    });
    assert.equal((await orders.processStripeWebhook(event)).duplicate, true);

    const purchases = await db("purchases");
    assert.equal(purchases.length, 1);
    assert.equal(purchases[0].coupon_code, "SAVE10");
  });

  test("an unpaid session is not fulfilled until async payment succeeds", async () => {
    const user = await addUser(db);
    const orders = makeOrders();
    const base = { client_reference_id: String(user) };

    const pending = await orders.processStripeWebhook(
      stripeEvent("checkout.session.completed", {
        ...base,
        payment_status: "unpaid",
      }),
    );
    assert.equal(pending.pending, true);
    assert.equal((await db("purchases")).length, 0);

    await orders.processStripeWebhook(
      stripeEvent("checkout.session.async_payment_succeeded", base),
    );
    assert.equal((await db("purchases")).length, 1);
  });

  test("a receipt email failure does not fail a committed purchase", async () => {
    const mail = require("../services/MailService");
    const user = await addUser(db);
    const real = mail.sendReceipt;
    mail.sendReceipt = async () => {
      throw new Error("SMTP down");
    };
    try {
      const result = await makeOrders().processStripeWebhook(
        stripeEvent("checkout.session.completed", {
          client_reference_id: String(user),
        }),
      );
      assert.equal(result.success, true);
    } finally {
      mail.sendReceipt = real;
    }
    assert.equal((await db("entitlements")).length, 1);
  });

  test("PayPal: a parallel capture already recorded counts as success", async () => {
    const user = await addUser(db);
    const purchases = new PurchaseRepository(db);
    const paypal = {
      captureOrder: async () => {
        await purchases.create({
          user_id: user,
          provider: "paypal",
          provider_order_id: "ORDER12345",
          amount_cents: 4900,
          currency: "USD",
        });
        throw new Error("ORDER_ALREADY_CAPTURED");
      },
    };
    const result = await makeOrders({ paypal }).processPaypalCapture(
      "ORDER12345",
      user,
    );
    assert.equal(result.duplicate, true);
  });

  test("PayPal: an unexpected capture response is a 502, not a TypeError", async () => {
    const user = await addUser(db);
    const paypal = { captureOrder: async () => ({ purchase_units: [] }) };
    await assert.rejects(
      makeOrders({ paypal }).processPaypalCapture("ORDER12345", user),
      {
        statusCode: 502,
      },
    );
  });
});

describe("item 17: reputation", () => {
  test("upvote, remove, upvote cannot farm points, and a flip takes them back", async () => {
    const user = await addUser(db);
    const prompt = await addPrompt(db);
    const repo = new InteractionRepository(db);
    const score = async () =>
      (await db("users").where({ id: user }).first()).reputation_score;

    await repo.vote(user, prompt, 1);
    await repo.vote(user, prompt, 1);
    await repo.vote(user, prompt, 1);
    assert.equal(await score(), 5);

    await repo.vote(user, prompt, -1);
    assert.equal(await score(), 0);
  });
});

describe("item 18: transactions", () => {
  test("a failing prompt save leaves no partial rows", async () => {
    await db.schema.dropTable("prompt_tags");
    const repo = new PromptRepository(db);
    await assert.rejects(
      repo.save({
        title: "T",
        content: "C",
        status: "PUBLISHED",
        tags: "a, b",
      }),
    );
    assert.equal((await db("prompts")).length, 0);
    assert.equal((await db("tags")).length, 0);
  });

  test("concurrent favorite and follow toggles do not hit the primary key", async () => {
    const user = await addUser(db);
    const owner = await addUser(db);
    const prompt = await addPrompt(db);
    const interactions = new InteractionRepository(db);
    const collections = new CollectionRepository(db);
    const coll = await collections.create(owner, "Pub", true);

    await Promise.all([
      interactions.toggleFavorite(user, prompt),
      interactions.toggleFavorite(user, prompt),
      collections.toggleFollow(user, coll),
      collections.toggleFollow(user, coll),
    ]);
  });

  test("a remix that cannot count leaves no copy", async () => {
    const user = await addUser(db);
    await db.raw(
      "CREATE TRIGGER block_count BEFORE UPDATE OF remix_count ON prompts BEGIN SELECT RAISE(ABORT, 'nope'); END",
    );
    const repo = new UserPromptRepository(db);
    await assert.rejects(
      repo.remix(user, { id: await addPrompt(db), title: "T", content: "C" }),
    );
    assert.equal((await db("user_prompts")).length, 0);
  });
});

describe("item 19: coupons", () => {
  test("expiry dates are compared correctly", async () => {
    const sales = new SalesRepository(db);
    const today = toSqlTimestamp().slice(0, 10);
    await sales.createCoupon({
      code: "OLD",
      discount_percent: 10,
      expires_at: "2020-01-01",
    });
    await sales.createCoupon({
      code: "TODAY",
      discount_percent: 10,
      expires_at: today,
    });
    await sales.createCoupon({ code: "FOREVER", discount_percent: 10 });

    assert.equal(await sales.findValidCoupon("old"), undefined);
    assert.ok(await sales.findValidCoupon("today"));
    assert.ok(await sales.findValidCoupon(" forever "));
    assert.equal(await sales.findValidCoupon(["FOREVER"]), null);
  });

  test("the admin form rejects bad discounts and codes", async () => {
    const AdminController = require("../controllers/AdminController");
    const admin = new AdminController(
      null,
      null,
      null,
      new SalesRepository(db),
    );
    for (const body of [
      { code: "NEG", discount_percent: "-5" },
      { code: "BIG", discount_percent: "150" },
      { code: "ABC", discount_percent: "abc" },
      { discount_percent: "10" },
      { code: "a:b", discount_percent: "10" },
    ]) {
      const req = makeReq({ body });
      await admin.createCoupon(req, makeRes());
      assert.equal(req.session.flash.type, "error", JSON.stringify(body));
    }
    assert.equal((await db("coupons")).length, 0);
  });

  test("a coupon that would make the price too small is refused", async () => {
    const sales = new SalesRepository(db);
    await sales.createCoupon({ code: "FREE", discount_percent: 100 });
    await assert.rejects(makeOrders().createCheckout(1, "paypal", "FREE"), {
      statusCode: 400,
    });
  });

  test("the applied coupon travels with the PayPal order", async () => {
    const sales = new SalesRepository(db);
    await sales.createCoupon({ code: "HALF", discount_percent: 50 });
    let args;
    const paypal = {
      createOrder: async (...a) => (
        (args = a), { orderId: "X", approveUrl: "u" }
      ),
    };
    await makeOrders({ paypal }).createCheckout(7, "paypal", "half");
    assert.deepEqual(args, [7, "24.50", "HALF"]);
  });
});

describe("item 20: slugs and usernames", () => {
  test("prompt slugs are unique, kept on edit, and never empty", async () => {
    const repo = new PromptRepository(db);
    const a = await repo.save({ title: "Same", content: "c", status: "DRAFT" });
    const b = await repo.save({ title: "Same", content: "c", status: "DRAFT" });
    const c = await repo.save({
      title: "日本語",
      content: "c",
      status: "DRAFT",
    });
    const slug = async (id) => (await db("prompts").where({ id }).first()).slug;
    assert.equal(await slug(a), "same");
    assert.equal(await slug(b), "same-2");
    assert.equal(await slug(c), "prompt");

    await repo.save({ id: a, title: "Renamed", content: "c", status: "DRAFT" });
    assert.equal(await slug(a), "same");
  });

  test("collections with the same name get distinct slugs, even across users", async () => {
    const repo = new CollectionRepository(db);
    const u1 = await addUser(db);
    const u2 = await addUser(db);
    await repo.create(u1, "Favs", true);
    await repo.create(u1, "Favs", true);
    await repo.create(u2, "Favs", true);
    const slugs = (await db("collections").select("slug"))
      .map((r) => r.slug)
      .sort();
    assert.deepEqual(slugs, ["favs", "favs-2", "favs-3"]);
  });

  test("a username clash is retried with a new number", async () => {
    const repo = new UserRepository(db);
    const real = crypto.randomInt;
    const seq = [1234, 1234, 5678];
    crypto.randomInt = () => seq.shift();
    try {
      await repo.create({ email: "sam@one.test", password: "password1" });
      await repo.create({ email: "sam@two.test", password: "password1" });
    } finally {
      crypto.randomInt = real;
    }
    const names = (await db("users").select("username"))
      .map((r) => r.username)
      .sort();
    assert.deepEqual(names, ["sam_1234", "sam_5678"]);
  });
});

describe("item 21: uploaded files", () => {
  const { UPLOAD_DIR } = require("../utils/uploads");

  const makeUpload = () => {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const name = `test-${crypto.randomBytes(4).toString("hex")}.png`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), "x");
    return name;
  };

  const makeAdmin = () => {
    const AdminController = require("../controllers/AdminController");
    return new AdminController(new PromptRepository(db), {}, {}, {}, {});
  };

  test("deleting a prompt removes its image files", async () => {
    const repo = new PromptRepository(db);
    const id = await addPrompt(db);
    const name = makeUpload();
    await repo.addImage(id, { filename: name, originalname: "a.png", size: 1 });

    await makeAdmin().delete(
      makeReq({ params: { id: String(id) } }),
      makeRes(),
    );
    assert.equal(fs.existsSync(path.join(UPLOAD_DIR, name)), false);
  });

  test("deleteImage only deletes an image of the given prompt", async () => {
    const repo = new PromptRepository(db);
    const p1 = await addPrompt(db);
    const p2 = await addPrompt(db);
    const name = makeUpload();
    await repo.addImage(p1, { filename: name, originalname: "a.png", size: 1 });
    const image = await db("prompt_images").first();

    await makeAdmin().deleteImage(
      makeReq({ params: { id: String(p2), imageId: String(image.id) } }),
      makeRes(),
    );
    assert.equal((await db("prompt_images")).length, 1);
    assert.ok(fs.existsSync(path.join(UPLOAD_DIR, name)));

    await makeAdmin().deleteImage(
      makeReq({ params: { id: String(p1), imageId: String(image.id) } }),
      makeRes(),
    );
    assert.equal((await db("prompt_images")).length, 0);
    assert.equal(fs.existsSync(path.join(UPLOAD_DIR, name)), false);
  });

  test("a rejected prompt form removes the files multer saved", async () => {
    const name = makeUpload();
    const req = makeReq({
      body: { content: "no title" },
      files: [{ filename: name }],
    });
    await makeAdmin().create(req, makeRes());
    assert.equal(req.session.flash.type, "error");
    assert.equal(fs.existsSync(path.join(UPLOAD_DIR, name)), false);
  });
});

describe("item 22: input validation", () => {
  test("missing or malformed fields give a flash, never a 500", async () => {
    const CollectionController = require("../controllers/CollectionController");
    const ProfileController = require("../controllers/ProfileController");
    const UserPromptController = require("../controllers/UserPromptController");
    const AdminController = require("../controllers/AdminController");
    const repos = require("../repositories")(db);
    const user = await addUser(db);
    const me = { currentUser: { id: user } };

    const cases = [
      [new CollectionController(repos.collections).create, { body: {} }],
      [
        new ProfileController(repos.users, repos.interactions).update,
        { body: {} },
      ],
      [
        new ProfileController(repos.users, repos.interactions).update,
        { body: { username: "!!!" } },
      ],
      [
        new ProfileController(repos.users, repos.interactions).update,
        { body: { username: "okname", website: "javascript:alert(1)" } },
      ],
      [
        new UserPromptController(repos.userPrompts).create,
        { body: { content: "x" } },
      ],
      [
        new AdminController(null, repos.categories).createCategory,
        { body: {} },
      ],
    ];
    for (const [handler, init] of cases) {
      const req = makeReq(init);
      await handler(req, makeRes(me));
      assert.equal(req.session.flash?.type, "error", JSON.stringify(init.body));
    }
  });

  test("editing or deleting another user's private prompt is a 404", async () => {
    const UserPromptController = require("../controllers/UserPromptController");
    const repo = new UserPromptRepository(db);
    const owner = await addUser(db);
    const other = await addUser(db);
    const id = await repo.create(owner, { title: "Mine", content: "x" });
    const ctl = new UserPromptController(repo);
    const params = { id: String(id) };

    await assert.rejects(
      ctl.update(
        makeReq({ params, body: { title: "T", content: "C" } }),
        makeRes({ currentUser: { id: other } }),
      ),
      { statusCode: 404 },
    );
    await assert.rejects(
      ctl.delete(makeReq({ params }), makeRes({ currentUser: { id: other } })),
      {
        statusCode: 404,
      },
    );
  });

  test("a repeated coupon key and a missing login email are handled", async () => {
    const CheckoutController = require("../controllers/CheckoutController");
    const res = makeRes();
    await new CheckoutController({}, new SalesRepository(db)).validateCoupon(
      makeReq({ query: { code: ["A", "B"] } }),
      res,
    );
    assert.equal(res.statusCode, 404);

    const AuthController = require("../controllers/AuthController");
    const AuthService = require("../services/AuthService");
    const req = makeReq({ body: {} });
    await new AuthController(new AuthService(new UserRepository(db), db)).login(
      req,
      makeRes(),
    );
    assert.equal(req.session.flash.message, "Invalid email or password.");
  });

  test("votes and favorites on unknown prompts are a 404", async () => {
    const LibraryController = require("../controllers/LibraryController");
    const user = await addUser(db);
    const lib = new LibraryController(
      new PromptRepository(db),
      {},
      new InteractionRepository(db),
    );
    const res = makeRes({ currentUser: { id: user }, hasAccess: true });
    await assert.rejects(
      lib.vote(makeReq({ params: { id: "999" }, body: { value: 1 } }), res),
      {
        statusCode: 404,
      },
    );
    await assert.rejects(
      lib.toggleFavorite(makeReq({ params: { id: "999" } }), res),
      {
        statusCode: 404,
      },
    );
  });
});
