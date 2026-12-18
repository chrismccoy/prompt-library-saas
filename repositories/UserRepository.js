const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { toSqlTimestamp } = require("../utils/helpers");

const LIST_COLUMNS = Object.freeze([
  "u.id",
  "u.email",
  "u.role",
  "u.username",
  "u.reputation_score",
  "u.profile_public",
  "u.created_at",
]);

const hashToken = (token) => {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
};

const isUsernameClash = (err) => {
  return (
    err &&
    err.code === "SQLITE_CONSTRAINT_UNIQUE" &&
    String(err.message).includes("users.username")
  );
};

class UserRepository {
  constructor(db) {
    this.db = db;
  }

  async findByEmail(email) {
    if (typeof email !== "string" || !email) {
      return undefined;
    }
    return this.db("users")
      .whereRaw("lower(email) = ?", [email.trim().toLowerCase()])
      .first();
  }

  async findByUsername(username) {
    if (typeof username !== "string" || !username) {
      return undefined;
    }
    return this.db("users")
      .whereRaw("lower(username) = ?", [username.toLowerCase()])
      .first();
  }

  async findById(id) {
    return this.db("users").where({ id }).first();
  }

  async create({ email, password, role = "USER" }) {
    const hash = await bcrypt.hash(password, 12);
    const baseUsername =
      email.split("@")[0].replace(/[^a-z0-9]/gi, "") || "user";

    for (let attempt = 1; ; attempt++) {
      const suffix = crypto.randomInt(1000, 10000);
      try {
        const [id] = await this.db("users")
          .insert({
            email: email.toLowerCase(),
            username: `${baseUsername}_${suffix}`,
            password_hash: hash,
            role,
          })
          .returning("id");
        return typeof id === "object" ? id.id : id;
      } catch (err) {
        if (!isUsernameClash(err) || attempt >= 10) {
          throw err;
        }
      }
    }
  }

  async setRole(userId, role) {
    return this.db("users").where({ id: userId }).update({ role });
  }

  async updateProfile(userId, data) {
    return this.db("users")
      .where({
        id: userId,
      })
      .update({
        username: data.username,
        bio: data.bio,
        website: data.website,
        profile_public: Boolean(data.profile_public),
      });
  }

  async getLeaderboard(limit = 10) {
    return this.db("users")
      .where("profile_public", true)
      .orderBy("reputation_score", "desc")
      .limit(limit)
      .select("username", "reputation_score", "bio");
  }

  async hasEntitlement(userId, key) {
    const row = await this.db("entitlements")
      .where({
        user_id: userId,
        key,
        active: true,
      })
      .first();
    return !!row;
  }

  async grantEntitlement(userId, key, trx = this.db) {
    await trx("entitlements")
      .insert({
        user_id: userId,
        key,
        active: true,
      })
      .onConflict(["user_id", "key"])
      .merge({
        active: true,
      });
  }

  async revokeEntitlement(userId, key) {
    await this.db("entitlements")
      .where({
        user_id: userId,
        key,
      })
      .update({
        active: false,
      });
  }

  async createResetToken(userId, token, expiresAt) {
    await this.db.transaction(async (trx) => {
      await trx("password_resets").where({ user_id: userId }).del();
      await trx("password_resets").insert({
        user_id: userId,
        token: hashToken(token),
        expires_at: toSqlTimestamp(expiresAt),
      });
    });
  }

  async findResetToken(email, token) {
    if (typeof email !== "string" || typeof token !== "string" || !token) {
      return undefined;
    }
    return this.db("password_resets as pr")
      .join("users as u", "u.id", "pr.user_id")
      .whereRaw("lower(u.email) = ?", [email.trim().toLowerCase()])
      .where("pr.token", hashToken(token))
      .where("pr.expires_at", ">", toSqlTimestamp())
      .first("pr.user_id", "pr.expires_at");
  }

  async updatePassword(userId, newPassword, trx = this.db) {
    const hash = await bcrypt.hash(newPassword, 12);
    return trx("users").where({ id: userId }).update({ password_hash: hash });
  }

  async deleteResetToken(userId, trx = this.db) {
    return trx("password_resets").where({ user_id: userId }).del();
  }

  async list({ limit, offset }) {
    const hasAccess = this.db("entitlements as e")
      .count("*")
      .whereRaw("e.user_id = u.id")
      .where({ "e.key": "ALL_LIBRARY", "e.active": true })
      .as("has_access");

    return this.db("users as u")
      .select(...LIST_COLUMNS, hasAccess)
      .orderBy("u.created_at", "desc")
      .orderBy("u.id", "desc")
      .limit(limit)
      .offset(offset);
  }

  async count() {
    const res = await this.db("users").count("* as count").first();
    return Number(res.count);
  }
}

module.exports = UserRepository;
