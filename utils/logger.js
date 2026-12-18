const pino = require("pino");
const config = require("../config");

const REDACT_PATHS = Object.freeze([
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["stripe-signature"]',
  'res.headers["set-cookie"]',
  ...[
    "password",
    "password_hash",
    "token",
    "newPassword",
    "access_token",
    "_csrf",
  ].flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
]);

const envOptions = () => {
  if (config.NODE_ENV === "test") {
    return { level: "silent" };
  }
  if (config.isProd) {
    return { level: "info" };
  }
  return {
    level: "debug",
    transport: {
      target: "pino-pretty",
      options: {
        translateTime: "HH:MM:ss Z",
        ignore: "pid,hostname",
      },
    },
  };
};

const logger = pino({
  ...envOptions(),
  redact: [...REDACT_PATHS],
});

logger.REDACT_PATHS = REDACT_PATHS;

module.exports = logger;
