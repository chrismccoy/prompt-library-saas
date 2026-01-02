require("dotenv").config();
const path = require("path");

const config = {
  client: "better-sqlite3",

  connection: {
    filename: path.join(__dirname, "storage", "app.sqlite"),
  },

  useNullAsDefault: true,

  migrations: {
    directory: path.join(__dirname, "db", "migrations"),
  },

  pool: {
    afterCreate: (conn, cb) => {
      conn.pragma("foreign_keys = ON");
      conn.pragma("journal_mode = WAL");
      cb();
    },
  },
};

const testConfig = {
  ...config,
  connection: { filename: ":memory:" },
  pool: {
    min: 1,
    max: 1,
    afterCreate: (conn, cb) => {
      conn.pragma("foreign_keys = ON");
      cb();
    },
  },
};

module.exports = {
  development: config,
  production: config,
  test: testConfig,
};
