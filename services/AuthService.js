const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { AppError } = require("../utils/AppError");
const mailService = require("./MailService");
const logger = require("../utils/logger");

const MIN_PASSWORD_LENGTH = 8;

const RESET_TTL_MS = 60 * 60 * 1000;

class AuthService {
  constructor(userRepo, db) {
    this.userRepo = userRepo;
    this.db = db;
  }

  async register(data) {
    const existing = await this.userRepo.findByEmail(data.email);

    if (existing) {
      throw new AppError("An account with this email already exists.", 400);
    }

    const userId = await this.userRepo.create(data);

    mailService.sendWelcome(data.email).catch((err) => {
      logger.warn({ err, userId }, "WELCOME_EMAIL_FAILED");
    });

    return userId;
  }

  async login(email, password) {
    const user = await this.userRepo.findByEmail(email);

    const isValid =
      user &&
      typeof password === "string" &&
      (await bcrypt.compare(password, user.password_hash));

    if (!isValid) {
      throw new AppError("Invalid email or password.", 401);
    }

    return user;
  }

  async requestPasswordReset(email) {
    const user = await this.userRepo.findByEmail(email);

    if (!user) {
      return;
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);

    await this.userRepo.createResetToken(user.id, token, expiresAt);
    await mailService.sendPasswordReset(user.email, token);
  }

  async completePasswordReset(email, token, newPassword) {
    if (
      typeof newPassword !== "string" ||
      newPassword.length < MIN_PASSWORD_LENGTH
    ) {
      throw new AppError(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
        400,
      );
    }

    const resetEntry = await this.userRepo.findResetToken(email, token);

    if (!resetEntry) {
      throw new AppError("Invalid or expired reset token.", 400);
    }

    await this.db.transaction(async (trx) => {
      await this.userRepo.updatePassword(resetEntry.user_id, newPassword, trx);
      await this.userRepo.deleteResetToken(resetEntry.user_id, trx);
    });
  }
}

AuthService.MIN_PASSWORD_LENGTH = MIN_PASSWORD_LENGTH;

module.exports = AuthService;
