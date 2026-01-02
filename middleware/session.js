const cookieParser = require("cookie-parser");
const cookieSession = require("cookie-session");


module.exports = (config) => {
  return [
    cookieParser(config.SESSION_SECRET),
    cookieSession({
      name: "session",
      keys: [config.SESSION_SECRET],
      maxAge: 30 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      secure: config.isProd,
      sameSite: "lax",
    }),
  ];
};
