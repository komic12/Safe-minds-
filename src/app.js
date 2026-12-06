
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const { rateLimit } = require("express-rate-limit");

const { createHealthRouter } = require("./routes/health");
const { createAuthRouter } = require("./routes/auth");
const { createUsersRouter } = require("./routes/users");
const { createInvitationsRouter } = require("./routes/invitations");
const { createConversationsRouter } = require("./routes/conversations");
const { createNotificationsRouter } = require("./routes/notifications");
const { createAdminRouter } = require("./routes/admin");
const { createBootstrapAdminRouter } = require("./routes/bootstrap-admin");
const { createCommunityRouter } = require("./routes/community");
const { createSearchRouter } = require("./routes/search");
const { createPeerPalRouter } = require("./routes/peerpal");
const { createMailer } = require("./services/mailer");
const { requireCsrf } = require("./middleware/csrf");
const { createAuthMiddleware } = require("./middleware/auth");
const { requestId } = require("./middleware/request-id");
const { errorHandler, AppError } = require("./utils/errors");

function createApp({ env, database, mailer }) {
  if (!env || !database?.models) {
    throw new Error(
      "createApp requires validated environment and a MongoDB database."
    );
  }

  const app = express();
  const allowedOrigins = new Set(env.CORS_ORIGINS);

  app.disable("x-powered-by");
  app.set("trust proxy", env.NODE_ENV === "production" ? 1 : false);

  app.use(requestId);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'", "ws:", "wss:"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        upgradeInsecureRequests:
          env.NODE_ENV === "production" ? [] : null
      }
    },
    strictTransportSecurity: env.NODE_ENV === "production"
  }));

  app.use(cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(
        new AppError(
          403,
          "origin_not_allowed",
          "This origin is not allowed."
        )
      );
    },
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token"]
  }));

  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many authentication attempts. Try again later."
      }
    }
  });

  const sensitiveActionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many changes were requested. Try again later."
      }
    }
  });

  const invitationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many invitations were sent. Try again later."
      }
    }
  });

  const conversationLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many chat requests. Try again shortly."
      }
    }
  });

  const communityLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 90,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many community requests. Try again shortly."
      }
    }
  });

  const searchLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many searches. Try again shortly."
      }
    }
  });
  const peerPalLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "rate_limited",
        message: "Too many PeerPal requests. Please wait before trying again."
      }
    }
  });

  app.use("/api/auth", authLimiter);
  app.use("/api/admin", sensitiveActionLimiter);
  app.use("/api/invitations", invitationLimiter);
  app.use("/api/conversations", conversationLimiter);
  app.use("/api/notifications", conversationLimiter);
  app.use("/api/community", communityLimiter);
  app.use("/api/search", searchLimiter);
  app.use("/api/peerpal", peerPalLimiter);
  app.use("/api/users/search", searchLimiter);
  app.use("/api/conversations/search", searchLimiter);
  app.use("/api/community/search", searchLimiter);

  app.use("/api/health", createHealthRouter(database));

  app.use("/api", requireCsrf(env));

  app.use("/api/auth", createAuthRouter({
    env,
    database,
    mailer: mailer || createMailer(env)
  }));

  const auth = createAuthMiddleware({ env, database });

  app.use("/api/users", auth.requireAuth, createUsersRouter({
    database,
    requireEmailVerified: auth.requireEmailVerified
  }));
  app.use(
    "/api/search",
    auth.requireAuth,
    auth.requireEmailVerified,
    createSearchRouter({ database })
  );

  // Authentication is required, but email verification is not.
  app.use(
    "/api/admin",
    auth.requireAuth,
    createBootstrapAdminRouter({ database, env })
  );

  app.use(
    "/api/invitations",
    auth.requireAuth,
    createInvitationsRouter({ database })
  );

  app.use(
    "/api/conversations",
    auth.requireAuth,
    createConversationsRouter({
      database,
      requireEmailVerified: auth.requireEmailVerified
    })
  );

  app.use(
    "/api/notifications",
    auth.requireAuth,
    createNotificationsRouter({ database })
  );

  app.use(
    "/api/community",
    auth.requireAuth,
    auth.requireEmailVerified,
    createCommunityRouter({ database })
  );
  app.use(
    "/api/peerpal",
    auth.requireAuth,
    auth.requireEmailVerified,
    createPeerPalRouter({ env })
  );

  app.use(
    "/api/admin",
    auth.requireAuth,
    auth.requireRole("admin"),
    createAdminRouter({ database })
  );

  app.use("/api", (request, response, next) => {
    next(
      new AppError(
        404,
        "api_route_not_found",
        "API route not found."
      )
    );
  });

  app.use(express.static(path.join(__dirname, "..", "site"), {
    index: "index.html",
    fallthrough: true,
    setHeaders(response) {
      response.setHeader("X-Content-Type-Options", "nosniff");
    }
  }));

  app.use((request, response, next) => {
    if (
      request.method === "GET" &&
      !path.extname(request.path)
    ) {
      response.sendFile(
        path.join(__dirname, "..", "site", "index.html"),
        error => {
          if (error) next(error);
        }
      );
      return;
    }

    next(new AppError(404, "not_found", "Page not found."));
  });

  app.use(errorHandler);

  return app;
}

module.exports = { createApp };










