const knex = require("knex");
const config = require("../knexfile");
const appConfig = require("../config");

const env = appConfig.NODE_ENV;

if (!config[env]) {
  throw new Error(`knexfile.js has no "${env}" entry`);
}

const db = knex(config[env]);

module.exports = db;
