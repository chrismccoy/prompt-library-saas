require("express-async-errors");

const express = require("express");
const path = require("path");
const fs = require("fs");
const helmet = require("helmet");
const pinoHttp = require("pino-http");
const cron = require("node-cron");

const config = require("./config");
const logger = require("./utils/logger");
const db = require("./db");
const runBackup = require("./utils/backup");
const { AppError } = require("./utils/AppError");

const viewGlobals = require("./middleware/viewGlobals");
const sessionMiddleware = require("./middleware/session");
const contextMiddleware = require("./middleware/context");
const errorHandler = require("./middleware/errorHandler");
const csrfProtection = require("./middleware/csrf");
const { adminAllowList } = require("./middleware/adminAllowList");
const { wantsJson } = require("./middleware/errorHandler");

const initRepos = require("./repositories");
const initServices = require("./services");
const initControllers = require("./controllers");
const registerRoutes = require("./routes");

const repos = initRepos(db);
const services = initServices(repos, db, config);
const controllers = initControllers(services, repos, db, config);

const refuseAdmin = (req, res) => {
  if (wantsJson(req)) return res.json({ error: "Forbidden" });
  return res.render("pages/forbidden", { title: "Forbidden", noindex: true });
};

const app = express();

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

if (config.TRUST_PROXY !== undefined) {
  app.set("trust proxy", config.TRUST_PROXY);
}

app.use(viewGlobals(config));
app.use(
  helmet({
    contentSecurityPolicy: false,
  }),
);
app.use("/admin", adminAllowList(config.ADMIN_ALLOWED_IPS, { refuse: refuseAdmin }));
app.use(
  "/public/uploads",
  (req, res, next) => {
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    next();
  },
);
app.use("/public", express.static(path.join(__dirname, "public")));

app.post(
  "/checkout/webhook/stripe",
  express.raw({
    type: "application/json",
  }),
  controllers.checkout.handleStripeWebhook,
);

app.use(
  express.urlencoded({
    extended: false,
  }),
);

app.use(express.json());

app.use(
  pinoHttp({
    logger,
  }),
);

app.use(sessionMiddleware(config));
app.use(contextMiddleware(repos, config));

app.use(csrfProtection);

app.use((req, res, next) => {
  res.locals.csrfToken = req.csrfToken();
  next();
});

registerRoutes(app, controllers);

app.use((req, res, next) => {
  next(new AppError("The requested resource was not found.", 404, "NOT_FOUND"));
});

app.use(errorHandler);

const backupSafely = () => {
  return runBackup().catch((err) => {
    logger.error(err, "BACKUP_FAILED: Scheduled backup did not complete");
  });
};

const start = async () => {
  try {
    const uploadDir = path.join(__dirname, "public/uploads");
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, {
        recursive: true,
      });
    }

    if (!fs.existsSync(config.BACKUP_PATH)) {
      fs.mkdirSync(config.BACKUP_PATH, {
        recursive: true,
      });
    }

    if (config.isDev) {
      logger.info("DATABASE: Running migrations...");
      await db.migrate.latest();
    }

    const admin = await repos.users.findByEmail(config.ADMIN_EMAIL);

    if (!admin) {
      logger.info("SECURITY: Seeding root administrator...");
      const id = await repos.users.create({
        email: config.ADMIN_EMAIL,
        password: config.ADMIN_PASSWORD,
        role: "ADMIN",
      });
      await repos.users.grantEntitlement(id, "ALL_LIBRARY");
    } else {
      await repos.users.setRole(admin.id, "ADMIN");
    }

    const backupTask = cron.schedule("0 0 * * *", () => {
      logger.info("MAINTENANCE: Executing scheduled backup...");
      backupSafely();
    });

    if (config.isProd) {
      backupSafely();
    }

    const server = app.listen(config.PORT, () => {
      logger.info(`🚀 SaaS Active at: ${config.APP_URL}`);
      logger.info(`🔐 Admin Panel at: ${config.APP_URL}/admin`);
    });

    let shuttingDown = false;
    const shutdown = (signal) => {
      if (shuttingDown) {
        process.exit(1);
      }
      shuttingDown = true;
      logger.info(`SHUTDOWN: ${signal} received, closing server...`);
      backupTask.stop();
      setTimeout(() => process.exit(1), 10000).unref();
      server.close(async () => {
        try {
          await db.destroy();
        } finally {
          process.exit(0);
        }
      });
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    return server;
  } catch (err) {
    logger.fatal(err, "BOOT_ERROR: Critical failure during startup");
    process.exit(1);
  }
};

if (require.main === module) {
  start();
}

module.exports = { app, start };
