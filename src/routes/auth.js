
const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");
const { issueCsrfToken } = require("../middleware/csrf");
const {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSessionCookies,
  setSessionCookies
} = require("../middleware/auth");
const {
  createInviteCode,
  createOpaqueToken,
  hashToken
} = require("../services/crypto-tokens");

function fitsBcryptLimit(password) {
  return Buffer.byteLength(password, "utf8") <= 72;
}

const newPasswordSchema = z.string()
  .min(12)
  .max(128)
  .refine(fitsBcryptLimit);

const registerSchema = z.object({
  displayName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: newPasswordSchema
}).strict();

const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128).refine(fitsBcryptLimit)
}).strict();

function parse(schema, body) {
  const result = schema.safeParse(body);

  if (!result.success) {
    if (
      typeof body?.password === "string" &&
      !fitsBcryptLimit(body.password)
    ) {
      throw new AppError(
        400,
        "password_too_long",
        "Passwords cannot exceed 72 UTF-8 bytes."
      );
    }

    throw new AppError(
      400,
      "invalid_request",
      "Check the submitted fields and try again."
    );
  }

  return result.data;
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function publicUser(user) {
  return {
    id: user._id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    counsellorVerified: user.counsellorVerified,
    emailVerified: Boolean(user.emailVerifiedAt),
    inviteCode: user.inviteCode
  };
}

function createAuthRouter({ database, env }) {
  const router = express.Router();
  const { User, AuthSession } = database.models;

  router.get("/csrf", (request, response) => {
    const csrfToken = issueCsrfToken(request, response, env);
    response.json({ csrfToken });
  });

  // Register an account without email verification or SMTP.
  router.post("/register", async (request, response, next) => {
    try {
      const input = parse(registerSchema, request.body);

      const displayName = input.displayName.trim();
      const email = input.email.trim();
      const emailLower = normalizeEmail(email);
      const passwordHash = await bcrypt.hash(input.password, 12);

      let user;

      for (let attempt = 0; attempt < 3; attempt++) {
        const now = new Date();

        user = {
          _id: randomUUID(),
          email,
          emailLower,
          passwordHash,
          passwordResetRequired: false,
          displayName,
          displayNameLower: displayName.toLowerCase(),
          inviteCode: createInviteCode(),
          role: "student",
          counsellorVerified: false,
          emailVerifiedAt: now,
          createdAt: now,
          updatedAt: now,
          disabledAt: null,
          authVersion: 0
        };

        try {
          await database.withTransaction(async session => {
            await User.create([user], { session });
          });

          break;
        } catch (error) {
          if (
            error.code === 11000 &&
            error.keyPattern?.emailLower
          ) {
            throw new AppError(
              409,
              "email_in_use",
              "An account already exists for that email."
            );
          }

          if (error.code === 11000 && attempt < 2) {
            user = null;
            continue;
          }

          throw error;
        }
      }

      if (!user) {
        throw new AppError(
          503,
          "registration_unavailable",
          "Registration could not be completed. Please try again."
        );
      }

      response.status(201).json({
        message: "Account created successfully. You can now sign in.",
        user: publicUser(user)
      });
    } catch (error) {
      next(error);
    }
  });

  // Sign in using email and password.
  router.post("/login", async (request, response, next) => {
    try {
      const input = parse(credentialsSchema, request.body);

      const user = await User.findOne({
        emailLower: normalizeEmail(input.email),
        disabledAt: null
      }).select("+passwordHash").lean().exec();

      const passwordMatches = user?.passwordHash
        ? await bcrypt.compare(input.password, user.passwordHash)
        : false;

      if (!user || !passwordMatches) {
        throw new AppError(
          401,
          "invalid_credentials",
          "Email or password is incorrect."
        );
      }

      if (user.passwordResetRequired) {
        throw new AppError(
          403,
          "password_reset_required",
          "Contact an administrator to reset your password."
        );
      }

      const csrfRaw = request.cookies.sm_csrf?.split(".")[0];

      if (!csrfRaw) {
        throw new AppError(
          403,
          "csrf_failed",
          "Refresh the page and try again."
        );
      }

      const sessionId = randomUUID();
      const refreshToken = createOpaqueToken();
      const now = new Date();

      await AuthSession.create([{
        _id: sessionId,
        userId: user._id,
        refreshTokenHash: hashToken(refreshToken),
        csrfTokenHash: hashToken(csrfRaw),
        expiresAt: new Date(
          now.getTime() + env.REFRESH_SESSION_DAYS * 86400000
        ),
        lastUsedAt: now,
        revokedAt: null,
        createdAt: now
      }]);

      setSessionCookies(response, {
        id: sessionId,
        userId: user._id,
        refreshToken
      }, env);

      response.json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  // Refresh an existing session.
  router.post("/refresh", async (request, response, next) => {
    try {
      const oldToken = request.cookies[REFRESH_COOKIE];
      const csrfRaw = request.cookies.sm_csrf?.split(".")[0];

      if (!oldToken || !csrfRaw) {
        throw new AppError(
          401,
          "invalid_session",
          "Sign in to continue."
        );
      }

      const now = new Date();

      const oldSession = await AuthSession.findOne({
        refreshTokenHash: hashToken(oldToken),
        csrfTokenHash: hashToken(csrfRaw),
        revokedAt: null,
        expiresAt: { $gt: now }
      }).lean().exec();

      if (
        !oldSession ||
        !await User.findOne({
          _id: oldSession.userId,
          disabledAt: null
        }).select("_id").lean().exec()
      ) {
        throw new AppError(
          401,
          "invalid_session",
          "Sign in to continue."
        );
      }

      const newRefreshToken = createOpaqueToken();

      const session = await AuthSession.findOneAndUpdate(
        {
          _id: oldSession._id,
          refreshTokenHash: hashToken(oldToken),
          csrfTokenHash: hashToken(csrfRaw),
          revokedAt: null,
          expiresAt: { $gt: now }
        },
        {
          $set: {
            refreshTokenHash: hashToken(newRefreshToken),
            lastUsedAt: now
          }
        },
        {
          returnDocument: "after",
          runValidators: true
        }
      ).lean().exec();

      if (!session) {
        throw new AppError(
          401,
          "invalid_session",
          "Sign in to continue."
        );
      }

      setSessionCookies(response, {
        id: session._id,
        userId: session.userId,
        refreshToken: newRefreshToken
      }, env);

      response.json({ refreshed: true });
    } catch (error) {
      next(error);
    }
  });

  // Get the currently signed-in user.
  router.get("/me", async (request, response, next) => {
    try {
      const token = request.cookies[ACCESS_COOKIE];

      if (!token) {
        throw new AppError(
          401,
          "unauthenticated",
          "Sign in to continue."
        );
      }

      const claims = jwt.verify(token, env.JWT_SECRET, {
        issuer: "safer-minds",
        audience: "safer-minds-web"
      });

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

      if (!user) {
        throw new AppError(
          401,
          "invalid_session",
          "Sign in to continue."
        );
      }

      response.json({ user: publicUser(user) });
    } catch (error) {
      next(
        error instanceof jwt.JsonWebTokenError
          ? new AppError(
            401,
            "invalid_session",
            "Sign in to continue."
          )
          : error
      );
    }
  });

  // Sign out and revoke the current session.
  router.post("/logout", async (request, response, next) => {
    try {
      const token = request.cookies[ACCESS_COOKIE];

      if (token) {
        let claims;

        try {
          claims = jwt.verify(token, env.JWT_SECRET, {
            issuer: "safer-minds",
            audience: "safer-minds-web",
            ignoreExpiration: true
          });
        } catch {
          claims = null;
        }

        if (claims?.sid) {
          const result = await AuthSession.updateOne(
            {
              _id: claims.sid,
              revokedAt: null
            },
            {
              $set: { revokedAt: new Date() }
            }
          ).exec();

          const io = request.app.get("io");

          if (io && result.modifiedCount) {
            io.in(`session:${claims.sid}`).disconnectSockets(true);
          }
        }
      }

      clearSessionCookies(response, env);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createAuthRouter };
