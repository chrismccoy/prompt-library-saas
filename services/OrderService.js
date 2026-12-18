const { AppError } = require("../utils/AppError");
const { isUniqueViolation } = require("../utils/helpers");
const mailService = require("./MailService");
const logger = require("../utils/logger");

const MIN_CHARGE_CENTS = 100;

const parseCustomId = (customId) => {
  const [userId, couponCode] = String(customId ?? "").split(":");
  return { userId, couponCode: couponCode || null };
};

class OrderService {
  constructor(
    db,
    paypalService,
    stripeService,
    purchaseRepo,
    userRepo,
    salesRepo,
    config,
  ) {
    this.db = db;
    this.paypal = paypalService;
    this.stripe = stripeService;
    this.purchases = purchaseRepo;
    this.users = userRepo;
    this.sales = salesRepo;
    this.config = config;
  }

  async createCheckout(userId, provider = "paypal", couponCode = null) {
    let finalCents = this.config.product.priceCents;
    let appliedCode = null;

    const coupon = couponCode
      ? await this.sales.findValidCoupon(couponCode)
      : null;
    if (coupon) {
      const multiplier = (100 - coupon.discount_percent) / 100;
      finalCents = Math.round(finalCents * multiplier);
      appliedCode = coupon.code;
      logger.info(
        { userId, couponCode: appliedCode, finalCents },
        "Discount applied to checkout session",
      );
    }

    if (finalCents < MIN_CHARGE_CENTS) {
      throw new AppError(
        "This coupon cannot be used for online checkout.",
        400,
      );
    }

    const finalDecimal = (finalCents / 100).toFixed(2);

    if (provider === "stripe") {
      return this.stripe.createCheckoutSession(
        userId,
        finalDecimal,
        appliedCode,
      );
    }

    return this.paypal.createOrder(userId, finalDecimal, appliedCode);
  }

  async processPaypalCapture(orderId, userId) {
    if (await this.purchases.getByProviderId(orderId)) {
      return { success: true, duplicate: true };
    }

    let captureData;
    try {
      captureData = await this.paypal.captureOrder(orderId);
    } catch (err) {
      if (await this.purchases.getByProviderId(orderId)) {
        return { success: true, duplicate: true };
      }
      throw err;
    }

    const unit = captureData?.purchase_units?.[0];
    const capture = unit?.payments?.captures?.[0];
    if (!unit || !capture || !capture.amount) {
      logger.error(captureData, "PAYPAL_CAPTURE_UNEXPECTED_SHAPE");
      throw new AppError(
        "Payment provider returned an unexpected response.",
        502,
      );
    }

    const { userId: ownerId, couponCode } = parseCustomId(unit.custom_id);
    if (ownerId !== String(userId)) {
      throw new AppError("Payment ownership mismatch", 403);
    }

    if (capture.status !== "COMPLETED") {
      throw new AppError("PayPal payment not completed", 400);
    }

    return this._fulfillOrder({
      userId,
      provider: "paypal",
      orderId,
      captureId: capture.id,
      amountCents: Math.round(parseFloat(capture.amount.value) * 100),
      currency: capture.amount.currency_code,
      couponCode,
    });
  }

  async processStripeWebhook(event) {
    const fulfills = [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ];
    if (!fulfills.includes(event.type)) {
      return { handled: false };
    }

    const session = event.data.object;

    if (session.payment_status !== "paid") {
      logger.info(
        { sessionId: session.id },
        "Stripe session completed but not paid yet",
      );
      return { success: true, pending: true };
    }

    const userId = session.client_reference_id || session.metadata?.userId;

    if (!userId) {
      logger.error(session, "Stripe session missing critical UserID metadata");
      return { success: false };
    }

    if (await this.purchases.getByProviderId(session.id)) {
      return { success: true, duplicate: true };
    }

    return this._fulfillOrder({
      userId: parseInt(userId, 10),
      provider: "stripe",
      orderId: session.id,
      captureId: session.payment_intent,
      amountCents: session.amount_total,
      currency: String(session.currency).toUpperCase(),
      couponCode: session.metadata?.couponCode || null,
    });
  }

  async _fulfillOrder({
    userId,
    provider,
    orderId,
    captureId,
    amountCents,
    currency,
    couponCode,
  }) {
    const user = await this.users.findById(userId);

    if (!user) {
      throw new AppError("User not found during fulfillment phase");
    }

    try {
      await this.db.transaction(async (trx) => {
        await this.purchases.create(
          {
            user_id: userId,
            provider,
            provider_order_id: orderId,
            provider_capture_id: captureId,
            amount_cents: amountCents,
            currency,
            status: "COMPLETED",
            coupon_code: couponCode || null,
          },
          trx,
        );

        await this.users.grantEntitlement(userId, "ALL_LIBRARY", trx);
      });
    } catch (err) {
      if (isUniqueViolation(err, "purchases.provider_order_id")) {
        return { success: true, duplicate: true };
      }
      throw err;
    }

    const amountDisplay = (amountCents / 100).toFixed(2);
    try {
      await mailService.sendReceipt(user.email, `${amountDisplay} ${currency}`);
    } catch (err) {
      logger.warn({ err, userId, orderId }, "RECEIPT_EMAIL_FAILED");
    }

    logger.info(
      { userId, provider, orderId },
      "COMMERCE_SUCCESS: Fulfillment complete",
    );
    return { success: true };
  }
}

OrderService.MIN_CHARGE_CENTS = MIN_CHARGE_CENTS;
OrderService.parseCustomId = parseCustomId;

module.exports = OrderService;
