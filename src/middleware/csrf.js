const {
  createHmac,
  randomBytes,
  timingSafeEqual
} = require("node:crypto");
const { AppError } = require("../utils/errors");

const COOKIE_NAME = "sm_csrf";

function sign(rawToken, secret) {
  return createHmac("sha256", secret)
    .update(`safer-minds-csrf:${rawToken}`)
    .digest("base64url");
}

function parseCookie(cookie, secret) {
  if (typeof cookie !== "string") return null;
  const [rawToken, signature, extra] = cookie.split(".");
  if (!rawToken || !signature || extra) return null;

  const expected = sign(rawToken, secret);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    return null;
  }
  return rawToken;
}

function issueCsrfToken(request, response, env) {
  const existing = parseCookie(request.cookies[COOKIE_NAME], env.JWT_SECRET);
  const rawToken = existing || randomBytes(32).toString("base64url");
  const signedToken = `${rawToken}.${sign(rawToken, env.JWT_SECRET)}`;

  response.cookie(COOKIE_NAME, signedToken, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: "strict",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
  return rawToken;
}

function requireCsrf(env) {
  return (request, response, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      next();
      return;
    }

    const origin = request.get("origin");
    if (origin && !env.CORS_ORIGINS.includes(origin)) {
      next(new AppError(403, "origin_not_allowed", "This origin is not allowed."));
      return;
    }

    const cookieToken = parseCookie(request.cookies[COOKIE_NAME], env.JWT_SECRET);
    const headerToken = request.get("x-csrf-token");
    if (
      !cookieToken ||
      typeof headerToken !== "string" ||
      cookieToken.length !== headerToken.length ||
      !timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))
    ) {
      next(new AppError(403, "csrf_failed", "The request could not be verified."));
      return;
    }

    request.csrfToken = cookieToken;
    next();
  };
}

module.exports = {
  COOKIE_NAME,
  issueCsrfToken,
  requireCsrf
};
