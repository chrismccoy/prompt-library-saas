const nodemailer = require("nodemailer");
const config = require("../config");
const logger = require("../utils/logger");
const { escapeHtml } = require("../utils/helpers");

class MailService {
  constructor() {
    this.enabled = Boolean(config.SMTP_HOST);

    this.transporter = this.enabled
      ? nodemailer.createTransport({
          host: config.SMTP_HOST,
          port: config.SMTP_PORT,
          auth: config.SMTP_USER
            ? { user: config.SMTP_USER, pass: config.SMTP_PASS }
            : undefined,
        })
      : nodemailer.createTransport({ jsonTransport: true });

    this.fromAddress =
      config.FROM_EMAIL || `noreply@${new URL(config.APP_URL).hostname}`;

    if (!this.enabled) {
      logger.warn(
        "MAIL_TRANSPORT_DISABLED: SMTP_HOST is not set; emails are not delivered",
      );
    }
  }

  async send({ to, subject, text, html }) {
    try {
      await this.transporter.sendMail({
        from: `"${config.product.name}" <${this.fromAddress}>`,
        to,
        subject,
        text,
        html,
      });

      logger.info(
        { to, subject, delivered: this.enabled },
        "MAIL_DISPATCH_SUCCESS",
      );
    } catch (err) {
      logger.error(err, "MAIL_DISPATCH_FAILURE");
      throw err;
    }
  }

  async sendWelcome(email) {
    const libraryUrl = `${config.APP_URL}/library`;
    await this.send({
      to: email,
      subject: `Welcome to ${config.product.name}`,
      text: `We are glad to have you! Start browsing professional prompts here: ${libraryUrl}`,
      html: `<h1>Welcome!</h1><p>Start browsing: <a href="${escapeHtml(libraryUrl)}">Prompt Library</a></p>`,
    });
  }

  async sendReceipt(email, amount) {
    await this.send({
      to: email,
      subject: "Your Purchase Receipt",
      text: `Thank you for your support! Your lifetime license is now active. Total: ${amount}`,
      html: `<h2>Success!</h2><p>Your payment was verified. Access to the full library is now active on your account.</p>`,
    });
  }

  buildResetUrl(email, token) {
    const url = new URL("/reset-password", config.APP_URL);
    url.searchParams.set("token", token);
    url.searchParams.set("email", email);
    return url.toString();
  }

  async sendPasswordReset(email, token) {
    const url = this.buildResetUrl(email, token);
    const safeUrl = escapeHtml(url);

    await this.send({
      to: email,
      subject: "Account Password Recovery",
      text: `A password reset was requested. Open this link to proceed (valid for 1 hour): ${url}`,
      html: `<p>A password reset was requested. Click below to proceed. (Valid for 1 hour).</p><a href="${safeUrl}">${safeUrl}</a>`,
    });
  }
}

module.exports = new MailService();
