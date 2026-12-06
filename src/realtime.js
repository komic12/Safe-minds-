const cookie = require("cookie");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { z } = require("zod");
const { ACCESS_COOKIE } = require("./middleware/auth");

const conversationIdSchema = z.string().uuid();

function createRealtimeServer(server, { database, env }) {
  const { AuthSession, User, ConversationParticipant } = database.models;
  const io = new Server(server, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true
    }
  });

  io.use(async (socket, next) => {
    try {
      const cookies = cookie.parseCookie(socket.request.headers.cookie || "");
      const accessToken = cookies[ACCESS_COOKIE];
      if (!accessToken) {
        next(new Error("unauthorized"));
        return;
      }

      const claims = jwt.verify(accessToken, env.JWT_SECRET, {
        issuer: "safer-minds",
        audience: "safer-minds-web"
      });
      if (typeof claims.sub !== "string" || typeof claims.sid !== "string") {
        next(new Error("unauthorized"));
        return;
      }

      const session = await AuthSession.findOne({
        _id: claims.sid,
        userId: claims.sub,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      }).lean().exec();
      const user = session
        ? await User.findOne({
          _id: session.userId,
          disabledAt: null,
          emailVerifiedAt: { $ne: null }
        }).lean().exec()
        : null;
      if (!session || !user) {
        next(new Error("unauthorized"));
        return;
      }

      socket.data.userId = user._id;
      socket.data.sessionId = session._id;
      socket.data.displayName = user.displayName;
      await socket.join(`user:${socket.data.userId}`);
      await socket.join(`session:${socket.data.sessionId}`);
      await socket.join("community:feed");
      socket.data.accessExpiresAt = claims.exp * 1000;
      next();
    } catch (error) {
      console.error(JSON.stringify({
        level: "warn",
        event: "socket_auth_failed",
        code: error.code || error.name || "unknown"
      }));
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", socket => {
    const expiresIn = Math.max(0, socket.data.accessExpiresAt - Date.now());
    const expiryTimer = setTimeout(() => socket.disconnect(true), expiresIn);
    expiryTimer.unref();

    const reply = (callback, result) => {
      if (typeof callback === "function") callback(result);
    };

    async function sessionIsActive() {
      const session = await AuthSession.findOne({
        _id: socket.data.sessionId,
        userId: socket.data.userId,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      }).select("_id").lean().exec();
      if (!session) return false;
      const user = await User.findOne({
        _id: socket.data.userId,
        disabledAt: null,
        emailVerifiedAt: { $ne: null }
      }).select("_id").lean().exec();
      return Boolean(user);
    }

    async function ensureConversationRoom(conversationId) {
      const room = `conversation:${conversationId}`;
      if (!(await sessionIsActive())) return false;
      if (socket.rooms.has(room)) return true;
      const membership = await ConversationParticipant.findOne({
        conversationId,
        userId: socket.data.userId
      }).select("_id").lean().exec();
      if (!membership) return false;
      await socket.join(room);
      return true;
    }

    socket.on("conversation:join", async (input, callback) => {
      const parsed = conversationIdSchema.safeParse(input?.conversationId);
      if (!parsed.success) {
        reply(callback, { ok: false, error: "invalid_conversation" });
        return;
      }
      try {
        const joined = await ensureConversationRoom(parsed.data);
        reply(callback, joined
          ? { ok: true }
          : { ok: false, error: "conversation_unavailable" });
      } catch (error) {
        reply(callback, { ok: false, error: "realtime_unavailable" });
        console.error(JSON.stringify({
          level: "error",
          event: "socket_conversation_join_failed",
          userId: socket.data.userId,
          code: error.code || "unknown"
        }));
      }
    });

    let typingWindowStart = Date.now();
    let typingEventCount = 0;
    for (const [event, isTyping] of [["typing:start", true], ["typing:stop", false]]) {
      socket.on(event, async input => {
        const now = Date.now();
        if (now - typingWindowStart >= 1000) {
          typingWindowStart = now;
          typingEventCount = 0;
        }
        if (typingEventCount >= 10) return;
        typingEventCount++;

        const parsed = conversationIdSchema.safeParse(input?.conversationId);
        if (!parsed.success) return;
        try {
          if (isTyping && !(await ensureConversationRoom(parsed.data))) return;
          if (!isTyping) {
            const active = await sessionIsActive();
            if (!active) return;
          }
          const room = `conversation:${parsed.data}`;
          if (!socket.rooms.has(room)) return;
          socket.to(room).emit("typing:changed", {
            conversationId: parsed.data,
            userId: socket.data.userId,
            displayName: socket.data.displayName,
            isTyping
          });
        } catch (error) {
          console.error(JSON.stringify({
            level: "error",
            event: "socket_typing_failed",
            userId: socket.data.userId,
            code: error.code || "unknown"
          }));
        }
      });
    }

    socket.on("disconnecting", () => {
      clearTimeout(expiryTimer);
      for (const room of socket.rooms) {
        if (!room.startsWith("conversation:")) continue;
        socket.to(room).emit("typing:changed", {
          conversationId: room.slice("conversation:".length),
          userId: socket.data.userId,
          displayName: socket.data.displayName,
          isTyping: false
        });
      }
    });
  });

  return io;
}

module.exports = { createRealtimeServer };
