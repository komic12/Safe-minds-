const cookie = require("cookie");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { z } = require("zod");
const { ACCESS_COOKIE } = require("./middleware/auth");
const { AppError } = require("./utils/errors");
const {
  createChessService,
  createCheckersService,
  matchRoom
} = require("./services/checkers-game");

const conversationIdSchema = z.string().uuid();
const groupIdSchema = z.string().uuid();
const emptyGameInputSchema = z.object({}).strict();
const challengeGameInputSchema = z.object({
  opponentUserId: z.string().uuid()
}).strict();
const challengeResponseInputSchema = z.object({
  challengeId: z.string().uuid()
}).strict();
const matchGameInputSchema = z.object({
  matchId: z.string().uuid()
}).strict();
const checkersMoveInputSchema = z.object({
  matchId: z.string().uuid(),
  from: z.object({
    row: z.number().int().min(0).max(7),
    col: z.number().int().min(0).max(7)
  }).strict(),
  to: z.object({
    row: z.number().int().min(0).max(7),
    col: z.number().int().min(0).max(7)
  }).strict()
}).strict();
const chessMoveInputSchema = z.object({
  matchId: z.string().uuid(),
  from: z.string().regex(/^[a-h][1-8]$/),
  to: z.string().regex(/^[a-h][1-8]$/),
  promotion: z.enum(["q", "r", "b", "n"]).optional()
}).strict();
const chessDrawOfferInputSchema = z.object({
  matchId: z.string().uuid()
}).strict();
const chessDrawClaimInputSchema = z.object({
  matchId: z.string().uuid(),
  claimType: z.enum(["threefold_repetition", "fifty_move_rule"]),
  intendedMove: chessMoveInputSchema.omit({ matchId: true }).optional()
}).strict();
const chessDrawResponseInputSchema = z.object({
  matchId: z.string().uuid(),
  action: z.enum(["accept", "decline", "cancel"])
}).strict();

function createRealtimeServer(server, { database, env }) {
  const {
    AuthSession,
    User,
    ConversationParticipant,
    Group,
    GroupMembership,
    ActiveGamePlayer,
    GameMatch
  } = database.models;
  const checkers = createCheckersService({ database });
  const chess = createChessService({ database });
  const io = new Server(server, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true
    },
    allowRequest(request, callback) {
      const origin = request.headers.origin;
      callback(null, !origin || env.CORS_ORIGINS.includes(origin));
    }
  });
  const gameRateWindows = new Map();
  const gameRateCleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [userId, window] of gameRateWindows) {
      if (now - window.startedAt >= 20000) gameRateWindows.delete(userId);
    }
  }, 20000);
  gameRateCleanupTimer.unref();
  io.on("close", () => clearInterval(gameRateCleanupTimer));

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
      socket.data.role = user.role;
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
    const joinedCheckersMatches = new Set();
    const joinedChessMatches = new Set();
    function gameCommandAllowed() {
      const now = Date.now();
      let window = gameRateWindows.get(socket.data.userId);
      if (!window || now - window.startedAt >= 10000) {
        window = { startedAt: now, count: 0 };
        gameRateWindows.set(socket.data.userId, window);
      }
      if (window.count >= 30) return false;
      window.count++;
      return true;
    }

    function registerCheckersCommand(eventName, schema, handler) {
      socket.on(eventName, async (input, callback) => {
        if (!gameCommandAllowed()) {
          reply(callback, { ok: false, error: "rate_limited", message: "Too many game actions. Try again shortly." });
          return;
        }
        try {
          if (!(await sessionIsActive())) {
            reply(callback, { ok: false, error: "unauthorized", message: "Your session is no longer active." });
            return;
          }
          const parsed = schema.safeParse(input === undefined ? {} : input);
          if (!parsed.success) {
            reply(callback, { ok: false, error: "invalid_request", message: "The game request is invalid." });
            return;
          }
          if (!(await gamePlayerIsEligible())) {
            reply(callback, {
              ok: false,
              error: "game_player_ineligible",
              message: "Your account is not eligible to play games."
            });
            return;
          }
          const result = await handler(parsed.data);
          reply(callback, { ok: true, ...(result || {}) });
        } catch (error) {
          if (error instanceof AppError) {
            reply(callback, { ok: false, error: error.code, message: error.message });
            return;
          }
          console.error(JSON.stringify({
            level: "error",
            event: "checkers_socket_action_failed",
            action: eventName,
            userId: socket.data.userId,
            code: error.code || error.name || "unknown"
          }));
          reply(callback, { ok: false, error: "internal_error", message: "The game action could not be completed." });
        }
      });
    }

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

    async function gamePlayerIsEligible() {
      const user = await User.findOne({
        _id: socket.data.userId,
        disabledAt: null,
        emailVerifiedAt: { $ne: null },
        role: { $in: ["student", "counsellor"] }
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

    async function joinGroupRooms(groupId) {
      if (!(await sessionIsActive())) return false;
      const eligibleUser = await User.findOne({
        _id: socket.data.userId,
        disabledAt: null,
        emailVerifiedAt: { $ne: null },
        role: { $in: ["student", "counsellor"] }
      }).select("_id").lean().exec();
      if (!eligibleUser) return false;
      const group = await Group.findOne({
        _id: groupId,
        status: "active",
        deletedAt: null
      }).select("_id visibility").lean().exec();
      if (!group) return false;
      const membership = await GroupMembership.findOne({
        groupId,
        userId: socket.data.userId
      }).select("status").lean().exec();
      if (membership?.status === "banned") return false;

      if (group.visibility === "public") {
        await socket.join(`group:public:${groupId}`);
      }
      if (membership?.status === "active") {
        await socket.join(`group:members:${groupId}`);
      } else if (group.visibility === "private") {
        return false;
      }
      return true;
    }

    socket.on("group:join", async (input, callback) => {
      const parsed = groupIdSchema.safeParse(input?.groupId);
      if (!parsed.success) {
        reply(callback, { ok: false, error: "invalid_group" });
        return;
      }
      try {
        const joined = await joinGroupRooms(parsed.data);
        reply(callback, joined
          ? { ok: true }
          : { ok: false, error: "group_unavailable" });
      } catch (error) {
        reply(callback, { ok: false, error: "realtime_unavailable" });
        console.error(JSON.stringify({
          level: "error",
          event: "socket_group_join_failed",
          userId: socket.data.userId,
          code: error.code || "unknown"
        }));
      }
    });

    socket.on("group:leave", async (input, callback) => {
      const parsed = groupIdSchema.safeParse(input?.groupId);
      if (!parsed.success) {
        reply(callback, { ok: false, error: "invalid_group" });
        return;
      }
      await socket.leave(`group:public:${parsed.data}`);
      await socket.leave(`group:members:${parsed.data}`);
      reply(callback, { ok: true });
    });

    registerCheckersCommand("checkers:matchmaking:join", emptyGameInputSchema, () =>
      checkers.joinQueue(socket.data.userId, io));
    registerCheckersCommand("checkers:matchmaking:leave", emptyGameInputSchema, () =>
      checkers.leaveQueue(socket.data.userId, io));
    registerCheckersCommand("checkers:challenge:create", challengeGameInputSchema, input =>
      checkers.createChallenge(
        socket.data.userId,
        input.opponentUserId,
        io
      ).then(challenge => ({ challenge })));
    for (const action of ["accept", "decline", "cancel"]) {
      registerCheckersCommand(
        `checkers:challenge:${action}`,
        challengeResponseInputSchema,
        input => checkers.respondToChallenge(
          socket.data.userId,
          input.challengeId,
          action,
          io
        )
      );
    }
    registerCheckersCommand("checkers:match:join", matchGameInputSchema, async input => {
      const matchState = await checkers.getMatchState(input.matchId, socket.data.userId);
      await socket.join(matchRoom(input.matchId));
      joinedCheckersMatches.add(input.matchId);
      io.to(matchRoom(input.matchId)).emit("checkers:player:connection", {
        matchId: input.matchId,
        userId: socket.data.userId,
        connected: true
      });
      return {
        ...(await checkers.getMatchStateAndMoves(input.matchId, socket.data.userId)),
        match: matchState
      };
    });
    registerCheckersCommand("checkers:match:leave", matchGameInputSchema, async input => {
      await checkers.getMatchState(input.matchId, socket.data.userId);
      await socket.leave(matchRoom(input.matchId));
      joinedCheckersMatches.delete(input.matchId);
      return {};
    });
    registerCheckersCommand("checkers:move", checkersMoveInputSchema, input =>
      checkers.playMove(
        input.matchId,
        socket.data.userId,
        { from: input.from, to: input.to },
        io
      ));
    registerCheckersCommand("checkers:resign", matchGameInputSchema, input =>
      checkers.resign(input.matchId, socket.data.userId, io));
    registerCheckersCommand("checkers:rematch", matchGameInputSchema, async input => ({
      challenge: await checkers.createRematch(input.matchId, socket.data.userId, io)
    }));

    registerCheckersCommand("chess:matchmaking:join", emptyGameInputSchema, () =>
      chess.joinQueue(socket.data.userId, io));
    registerCheckersCommand("chess:matchmaking:leave", emptyGameInputSchema, () =>
      chess.leaveQueue(socket.data.userId, io));
    registerCheckersCommand("chess:challenge:create", challengeGameInputSchema, input =>
      chess.createChallenge(socket.data.userId, input.opponentUserId, io)
        .then(challenge => ({ challenge })));
    for (const action of ["accept", "decline", "cancel"]) {
      registerCheckersCommand(
        `chess:challenge:${action}`,
        challengeResponseInputSchema,
        input => chess.respondToChallenge(
          socket.data.userId,
          input.challengeId,
          action,
          io
        )
      );
    }
    registerCheckersCommand("chess:match:join", matchGameInputSchema, async input => {
      const matchState = await chess.getMatchState(input.matchId, socket.data.userId);
      await socket.join(matchRoom(input.matchId, "chess"));
      joinedChessMatches.add(input.matchId);
      io.to(matchRoom(input.matchId, "chess")).emit("chess:player:connection", {
        matchId: input.matchId,
        userId: socket.data.userId,
        connected: true
      });
      return {
        ...(await chess.getMatchStateAndMoves(input.matchId, socket.data.userId)),
        match: matchState
      };
    });
    registerCheckersCommand("chess:match:leave", matchGameInputSchema, async input => {
      await chess.getMatchState(input.matchId, socket.data.userId);
      await socket.leave(matchRoom(input.matchId, "chess"));
      joinedChessMatches.delete(input.matchId);
      return {};
    });
    registerCheckersCommand("chess:move", chessMoveInputSchema, input =>
      chess.playMove(input.matchId, socket.data.userId, {
        from: input.from,
        to: input.to,
        ...(input.promotion ? { promotion: input.promotion } : {})
      }, io));
    registerCheckersCommand("chess:resign", matchGameInputSchema, input =>
      chess.resign(input.matchId, socket.data.userId, io));
    registerCheckersCommand("chess:rematch", matchGameInputSchema, async input => ({
      challenge: await chess.createRematch(input.matchId, socket.data.userId, io)
    }));
    registerCheckersCommand("chess:draw-offer:create", chessDrawOfferInputSchema, input =>
      chess.respondToDrawOffer(input.matchId, socket.data.userId, "offer", io));
    registerCheckersCommand("chess:draw-claim", chessDrawClaimInputSchema, input =>
      chess.claimDraw(input.matchId, socket.data.userId, {
        claimType: input.claimType,
        ...(input.intendedMove ? { intendedMove: input.intendedMove } : {})
      }, io));
    registerCheckersCommand("chess:draw-offer:response", chessDrawResponseInputSchema, input =>
      chess.respondToDrawOffer(input.matchId, socket.data.userId, input.action, io));

    async function resumeActiveCheckersMatches() {
      if (!(await gamePlayerIsEligible())) return;
      const activePlayers = await ActiveGamePlayer.find({
        _id: socket.data.userId,
        gameType: "checkers"
      }).limit(1).lean().exec();
      for (const activePlayer of activePlayers) {
        const match = await GameMatch.findOne({
          _id: activePlayer.matchId,
          gameType: "checkers",
          status: "active",
          $or: [
            { redUserId: socket.data.userId },
            { blackUserId: socket.data.userId }
          ]
        }).select("_id").lean().exec();
        if (!match) continue;
        await socket.join(matchRoom(match._id));
        joinedCheckersMatches.add(match._id);
        socket.emit("checkers:match:state", await checkers.getMatchStateAndMoves(
          match._id,
          socket.data.userId
        ));
        socket.to(matchRoom(match._id)).emit("checkers:player:connection", {
          matchId: match._id,
          userId: socket.data.userId,
          connected: true
        });
      }
    }
    resumeActiveCheckersMatches().catch(error => {
      console.error(JSON.stringify({
        level: "error",
        event: "checkers_resume_failed",
        userId: socket.data.userId,
        code: error.code || error.name || "unknown"
      }));
    });

    async function resumeActiveChessMatches() {
      if (!(await gamePlayerIsEligible())) return;
      const activePlayers = await ActiveGamePlayer.find({
        _id: socket.data.userId,
        gameType: "chess"
      }).limit(1).lean().exec();
      for (const activePlayer of activePlayers) {
        const match = await GameMatch.findOne({
          _id: activePlayer.matchId,
          gameType: "chess",
          status: "active",
          $or: [
            { redUserId: socket.data.userId },
            { blackUserId: socket.data.userId }
          ]
        }).select("_id").lean().exec();
        if (!match) continue;
        await socket.join(matchRoom(match._id, "chess"));
        joinedChessMatches.add(match._id);
        socket.emit("chess:match:state", await chess.getMatchStateAndMoves(
          match._id,
          socket.data.userId
        ));
        socket.to(matchRoom(match._id, "chess")).emit("chess:player:connection", {
          matchId: match._id,
          userId: socket.data.userId,
          connected: true
        });
      }
    }
    resumeActiveChessMatches().catch(error => {
      console.error(JSON.stringify({
        level: "error",
        event: "chess_resume_failed",
        userId: socket.data.userId,
        code: error.code || error.name || "unknown"
      }));
    });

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
    socket.on("disconnect", async () => {
      try {
        const remainingSockets = await io.in(`user:${socket.data.userId}`).fetchSockets();
        if (remainingSockets.length) return;
        await checkers.leaveQueue(socket.data.userId, io);
        await chess.leaveQueue(socket.data.userId, io);
        for (const activeMatchId of joinedCheckersMatches) {
          emitGameConnection(io, activeMatchId, socket.data.userId, false, "checkers");
        }
        for (const activeMatchId of joinedChessMatches) {
          emitGameConnection(io, activeMatchId, socket.data.userId, false, "chess");
        }
      } catch (error) {
        console.error(JSON.stringify({
          level: "warn",
          event: "checkers_disconnect_presence_failed",
          userId: socket.data.userId,
          code: error.code || error.name || "unknown"
        }));
      }
    });
  });

  return io;
}

function emitGameConnection(io, matchId, userId, connected, gameType) {
  io.to(matchRoom(matchId, gameType)).emit(`${gameType}:player:connection`, {
    matchId,
    userId,
    connected
  });
}

module.exports = { createRealtimeServer };
