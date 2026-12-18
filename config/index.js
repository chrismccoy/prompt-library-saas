const { z } = require("zod");
const { parseAllowedIps } = require("../utils/ipRange");
require("dotenv").config();

const schema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  PORT: z.coerce.number().default(3000),
  SESSION_SECRET: z
    .string()
    .min(32, "Session secret must be at least 32 characters"),
  APP_URL: z.string().url(),

  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().min(8),

  PRODUCT_PRICE: z.string().regex(/^\d+\.\d{2}$/),
  CURRENCY: z.string().length(3).default("USD"),

  PAYPAL_CLIENT_ID: z.string().min(1),
  PAYPAL_CLIENT_SECRET: z.string().min(1),

  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  FROM_EMAIL: z.string().email().optional(),

  UPLOAD_MAX_SIZE_MB: z.coerce.number().default(5),
  BACKUP_PATH: z.string().default("./storage/backups"),

  TRUST_PROXY: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val === "") return undefined;
      if (val === "true") return true;
      if (val === "false") return false;
      return /^\d+$/.test(val) ? Number(val) : val;
    }),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    "❌ CONFIGURATION_ERROR: Environment validation failed:",
    JSON.stringify(z.treeifyError(parsed.error), null, 2),
  );
  process.exit(1);
}

const parseAdminAllowedIps = (trustProxy) => {
  let list;
  try {
    list = parseAllowedIps(process.env.ADMIN_ALLOWED_IPS);
  } catch (error) {
    throw new Error(`Invalid configuration: ${error.message}`);
  }
  if (list.length && !trustProxy) {
    throw new Error(
      "Invalid configuration: ADMIN_ALLOWED_IPS needs TRUST_PROXY set as well, or every request looks" +
        " like it came from the proxy. Use TRUST_PROXY=1 behind one reverse" +
        " proxy, and make sure that proxy overwrites X-Forwarded-For rather" +
        " than passing the client's own value through.",
    );
  }
  return Object.freeze(list);
};

let adminAllowedIps;
try {
  adminAllowedIps = parseAdminAllowedIps(parsed.data.TRUST_PROXY);
} catch (error) {
  console.error(`❌ CONFIGURATION_ERROR: ${error.message}`);
  process.exit(1);
}

const config = {
  ...parsed.data,

  ADMIN_ALLOWED_IPS: adminAllowedIps,

  isProd: parsed.data.NODE_ENV === "production",
  isDev: parsed.data.NODE_ENV === "development",

  product: {
    name: "Prompt Library Lifetime",
    priceDecimal: parsed.data.PRODUCT_PRICE,
    priceCents: Math.round(parseFloat(parsed.data.PRODUCT_PRICE) * 100),
    currency: parsed.data.CURRENCY,
  },

  upload: {
    maxSize: parsed.data.UPLOAD_MAX_SIZE_MB * 1024 * 1024,
    allowedTypes: ["image/jpeg", "image/png"],
  },
};

module.exports = config;
