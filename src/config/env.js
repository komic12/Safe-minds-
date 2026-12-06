const { z } = require("zod");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//i).optional(),
  MONGODB_DB_NAME: z.string().regex(/^[A-Za-z0-9_-]{1,63}$/).default("safer_minds"),
  JWT_SECRET: z.string().min(32),
  CORS_ORIGINS: z.string().default(
    "https://saferminds.angazacode.top,http://localhost:3000,http://127.0.0.1:3000,http://localhost:5501,http://127.0.0.1:5501,http://localhost:5500,http://127.0.0.1:5500"
  ),
  PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  JWT_ACCESS_TTL: z.string().regex(/^\d+[smhd]$/).default("15m"),
  REFRESH_SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  VERIFY_TOKEN_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  RESET_TOKEN_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false"),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  INITIAL_ADMIN_EMAIL: z.string().email().default("komic102@gmail.com")
});

function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map(issue => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const env = parsed.data;
  const ttlMatch = /^(\d+)([smhd])$/.exec(env.JWT_ACCESS_TTL);
  const ttlMultiplier = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[ttlMatch[2]];
  const accessTokenTtlMs = Number(ttlMatch[1]) * ttlMultiplier;
  if (!Number.isSafeInteger(accessTokenTtlMs) || accessTokenTtlMs < 60000 || accessTokenTtlMs > 86400000) {
    throw new Error("JWT_ACCESS_TTL must be between 1 minute and 1 day.");
  }
  const allowedOrigins = env.CORS_ORIGINS.split(",")
    .map(origin => origin.trim())
    .filter(Boolean);
  for (const origin of allowedOrigins) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error("CORS_ORIGINS must contain valid origin URLs.");
    }
    if (
      parsedOrigin.origin !== origin ||
      parsedOrigin.username ||
      parsedOrigin.password
    ) {
      throw new Error("CORS_ORIGINS entries must be plain origins without paths or credentials.");
    }
  }

  const publicAppUrl = new URL(env.PUBLIC_APP_URL);
  if (
    publicAppUrl.username ||
    publicAppUrl.password ||
    (env.NODE_ENV === "production" && publicAppUrl.protocol !== "https:")
  ) {
    throw new Error("PUBLIC_APP_URL must be a secure HTTPS URL in production.");
  }

  const hasAnySmtpSetting = [
    env.SMTP_HOST,
    env.SMTP_USER,
    env.SMTP_PASS,
    env.SMTP_FROM
  ].some(Boolean);
  const hasCompleteSmtpSettings = [
    env.SMTP_HOST,
    env.SMTP_USER,
    env.SMTP_PASS,
    env.SMTP_FROM
  ].every(Boolean);

  if (hasAnySmtpSetting && !hasCompleteSmtpSettings) {
    throw new Error(
      "SMTP_HOST, SMTP_USER, SMTP_PASS and SMTP_FROM must be configured together."
    );
  }

  if (env.NODE_ENV === "production") {
    const missing = [];
    if (!env.MONGODB_URI) missing.push("MONGODB_URI");
    if (!env.JWT_SECRET) missing.push("JWT_SECRET");
    if (!hasCompleteSmtpSettings) {
      missing.push("SMTP_HOST, SMTP_USER, SMTP_PASS and SMTP_FROM");
    }
    if (!allowedOrigins.includes(publicAppUrl.origin)) {
      throw new Error("PUBLIC_APP_URL origin must be included in CORS_ORIGINS.");
    }
    if (missing.length) {
      throw new Error(`Missing production environment variables: ${missing.join(", ")}`);
    }
  }

  return {
    ...env,
    CORS_ORIGINS: allowedOrigins,
    ACCESS_TOKEN_TTL_MS: accessTokenTtlMs,
    COOKIE_SECURE: env.NODE_ENV === "production",
    SMTP_SECURE: env.SMTP_SECURE === "true"
  };
}

module.exports = { loadEnv };
