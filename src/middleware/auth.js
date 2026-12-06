const jwt = require("jsonwebtoken");
const { createHash, timingSafeEqual } = require("node:crypto");
const { AppError } = require("../utils/errors");

const ACCESS_COOKIE = "sm_access";
const REFRESH_COOKIE = "sm_refresh";

function cookieOptions(env, maxAge, path = "/") {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax",
    path,
    maxAge
  };
}

function issueAccessToken(userId, sessionId, env) {
  return jwt.sign(
    { sid: sessionId },
    env.JWT_SECRET,
    {
      subject: userId,
      expiresIn: env.JWT_ACCESS_TTL,
      issuer: "safer-minds",
      audience: "safer-minds-web"
    }
  );
}

function setSessionCookies(response, session, env) {
  response.cookie(
    ACCESS_COOKIE,
    issueAccessToken(session.userId, session.id, env),
    cookieOptions(env, env.ACCESS_TOKEN_TTL_MS)
  );
  response.cookie(
    REFRESH_COOKIE,
    session.refreshToken,
    cookieOptions(
      env,
      env.REFRESH_SESSION_DAYS * 24 * 60 * 60 * 1000,
      "/api/auth"
    )
  );
}

function clearSessionCookies(response, env) {
  response.clearCookie(ACCESS_COOKIE, cookieOptions(env, 0));
  response.clearCookie(
    REFRESH_COOKIE,
    cookieOptions(env, 0, "/api/auth")
  );
}

function createAuthMiddleware({ database, env }) {
  const { AuthSession, User } = database.models;

  async function requireAuth(request, response, next) {
    const token = request.cookies[ACCESS_COOKIE];
    if (!token) {
      next(new AppError(401, "unauthenticated", "Sign in to continue."));
      return;
    }

    let claims;
    try {
      claims = jwt.verify(token, env.JWT_SECRET, {
        issuer: "safer-minds",
        audience: "safer-minds-web"
      });
    } catch (error) {
      next(new AppError(401, "invalid_session", "Your session has expired."));
      return;
    }

    if (
      typeof claims.sub !== "string" ||
      typeof claims.sid !== "string"
    ) {
      next(new AppError(401, "invalid_session", "Your session is invalid."));
      return;
    }

    try {
      const session = await AuthSession.findOne({
        _id: claims.sid,
        userId: claims.sub,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      }).lean().exec();
      const user = session
        ? await User.findOne({
          _id: session.userId,
          disabledAt: null
        }).lean().exec()
        : null;

      if (!session || !user) {
        next(new AppError(401, "invalid_session", "Your session has expired."));
        return;
      }

      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
        const requestCsrfHash = request.csrfToken
          ? createHash("sha256").update(request.csrfToken).digest("hex")
          : "";
        const expectedHash = Buffer.from(session.csrfTokenHash);
        const actualHash = Buffer.from(requestCsrfHash);
        if (
          expectedHash.length !== actualHash.length ||
          !timingSafeEqual(expectedHash, actualHash)
        ) {
          next(new AppError(403, "csrf_failed", "The request could not be verified."));
          return;
        }
      }

      request.auth = {
        userId: user._id,
        sessionId: session._id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        counsellorVerified: user.counsellorVerified,
        emailVerified: Boolean(user.emailVerifiedAt),
        csrfTokenHash: session.csrfTokenHash
      };
      next();
    } catch (error) {
      next(error);
    }
  }

  function requireEmailVerified(request, response, next) {
    if (!request.auth?.emailVerified) {
      next(new AppError(
        403,
        "email_not_verified",
        "Verify your email address before using this feature."
      ));
      return;
    }
    next();
  }

  function requireRole(...allowedRoles) {
    return (request, response, next) => {
      if (!request.auth || !allowedRoles.includes(request.auth.role)) {
        next(new AppError(403, "forbidden", "You are not allowed to perform this action."));
        return;
      }
      next();
    };
  }

  return { requireAuth, requireEmailVerified, requireRole };
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSessionCookies,
  createAuthMiddleware,
  issueAccessToken,
  setSessionCookies
};
