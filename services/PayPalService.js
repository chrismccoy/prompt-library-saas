const config = require("../config");
const logger = require("../utils/logger");
const { AppError } = require("../utils/AppError");

const REQUEST_TIMEOUT_MS = 15000;

const ORDER_ID_PATTERN = /^[A-Z0-9]{5,40}$/;

class PayPalService {
  constructor() {
    this.baseUrl = config.isProd
      ? "https://api-m.paypal.com"
      : "https://api-m.sandbox.paypal.com";

    this.accessToken = null;
    this.tokenExpiry = null;
  }

  async getAccessToken() {
    if (this.accessToken && Date.now() < this.tokenExpiry - 60000) {
      return this.accessToken;
    }

    const authBuffer = Buffer.from(
      `${config.PAYPAL_CLIENT_ID}:${config.PAYPAL_CLIENT_SECRET}`,
    ).toString("base64");

    const response = await fetch(`${this.baseUrl}/v1/oauth2/token`, {
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: "grant_type=client_credentials",
      headers: {
        Authorization: `Basic ${authBuffer}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`PayPal Auth Failure: ${response.status} - ${errorText}`);
    }

    const data = await response.json();

    this.accessToken = data.access_token;
    this.tokenExpiry = Date.now() + data.expires_in * 1000;

    return this.accessToken;
  }

  async createOrder(customId, amount, couponCode = null) {
    const token = await this.getAccessToken();

    const response = await fetch(`${this.baseUrl}/v2/checkout/orders`, {
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: couponCode
              ? `${customId}:${couponCode}`
              : String(customId),
            amount: {
              currency_code: config.product.currency,
              value: amount,
            },
            description: config.product.name,
          },
        ],
        application_context: {
          return_url: `${config.APP_URL}/checkout/return`,
          cancel_url: `${config.APP_URL}/checkout/cancel`,
          user_action: "PAY_NOW",
          shipping_preference: "NO_SHIPPING",
        },
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      logger.error(data, "PAYPAL_CREATE_ORDER_ERROR");
      throw new Error("Failed to initialize PayPal order session");
    }

    const approve = Array.isArray(data.links)
      ? data.links.find((l) => l.rel === "approve")
      : undefined;

    if (!approve || !approve.href) {
      logger.error(data, "PAYPAL_CREATE_ORDER_ERROR");
      throw new Error("PayPal order response has no approval link");
    }

    return {
      orderId: data.id,
      approveUrl: approve.href,
    };
  }

  async captureOrder(orderId) {
    if (typeof orderId !== "string" || !ORDER_ID_PATTERN.test(orderId)) {
      throw new AppError("Invalid payment reference.", 400);
    }

    const token = await this.getAccessToken();

    const response = await fetch(
      `${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
      {
        method: "POST",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      },
    );

    const data = await response.json();

    if (!response.ok) {
      logger.error(data, "PAYPAL_CAPTURE_ERROR");
      throw new Error("Failed to capture funds from PayPal session");
    }

    return data;
  }
}

module.exports = PayPalService;
