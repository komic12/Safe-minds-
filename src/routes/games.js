const express = require("express");
const { z } = require("zod");
const { AppError } = require("../utils/errors");
const {
  createChessService,
  createCheckersService
} = require("../services/checkers-game");

const uuidSchema = z.string().uuid();
const emptyBodySchema = z.object({}).strict();
const createChallengeSchema = z.object({
  opponentUserId: uuidSchema
}).strict();
const challengeActionSchema = z.object({
  action: z.enum(["accept", "decline", "cancel"])
}).strict();
const movesQuerySchema = z.object({
  before: z.string().regex(/^[1-9]\d{0,7}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100)
}).strict();

function requireEmptyBody(body) {
  const parsed = emptyBodySchema.safeParse(body || {});
  if (!parsed.success) {
    throw new AppError(400, "invalid_request", "This request does not accept additional fields.");
  }
}

function createGamesRouter({ database, gameType }) {
  const router = express.Router();
  const gameName = gameType === "chess" ? "Chess" : "Checkers";
  const games = gameType === "chess"
    ? createChessService({ database })
    : createCheckersService({ database });

  router.get("/", async (request, response) => {
    response.json(await games.getLobby(request.auth.userId));
  });

  router.get("/challenges", async (request, response) => {
    response.json(await games.listChallenges(request.auth.userId));
  });

  router.get("/leaderboard", async (request, response) => {
    response.json(await games.getLeaderboard());
  });

  router.post("/challenges", async (request, response) => {
    const parsed = createChallengeSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_challenge", `Select an eligible ${gameName} opponent.`);
    }
    const challenge = await games.createChallenge(
      request.auth.userId,
      parsed.data.opponentUserId,
      request.app.get("io")
    );
    response.status(201).json({ challenge });
  });

  router.patch("/challenges/:challengeId", async (request, response) => {
    const id = uuidSchema.safeParse(request.params.challengeId);
    const parsed = challengeActionSchema.safeParse(request.body);
    if (!id.success || !parsed.success) {
      throw new AppError(400, "invalid_challenge_action", "The challenge action is invalid.");
    }
    response.json(await games.respondToChallenge(
      request.auth.userId,
      id.data,
      parsed.data.action,
      request.app.get("io")
    ));
  });

  router.post("/matchmaking", async (request, response) => {
    requireEmptyBody(request.body);
    const result = await games.joinQueue(request.auth.userId, request.app.get("io"));
    response.status(result.status === "matched" ? 201 : 200).json(result);
  });

  router.delete("/matchmaking", async (request, response) => {
    response.json(await games.leaveQueue(request.auth.userId, request.app.get("io")));
  });

  router.get("/matches/active", async (request, response) => {
    const lobby = await games.getLobby(request.auth.userId);
    response.json({ matches: lobby.activeMatches });
  });

  router.get("/matches/:matchId/moves", async (request, response) => {
    const parsed = movesQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_page", "The move history page is invalid.");
    }
    response.json(await games.listMoves(
      request.params.matchId,
      request.auth.userId,
      parsed.data
    ));
  });

  router.get("/matches/:matchId", async (request, response) => {
    response.json({
      ...(await games.getMatchStateAndMoves(
        request.params.matchId,
        request.auth.userId
      ))
    });
  });

  router.post("/matches/:matchId/resign", async (request, response) => {
    requireEmptyBody(request.body);
    response.json(await games.resign(
      request.params.matchId,
      request.auth.userId,
      request.app.get("io")
    ));
  });

  if (gameType === "chess") {
    router.post("/matches/:matchId/draw-claim", async (request, response) => {
      response.json(await games.claimDraw(
        request.params.matchId,
        request.auth.userId,
        request.body,
        request.app.get("io")
      ));
    });

    router.post("/matches/:matchId/draw-offer", async (request, response) => {
      const parsed = z.object({ action: z.literal("offer") }).strict().safeParse(request.body);
      if (!parsed.success) {
        throw new AppError(400, "invalid_draw_action", "The draw offer request is invalid.");
      }
      response.json(await games.respondToDrawOffer(
        request.params.matchId,
        request.auth.userId,
        parsed.data.action,
        request.app.get("io")
      ));
    });

    router.patch("/matches/:matchId/draw-offer", async (request, response) => {
      const parsed = z.object({
        action: z.enum(["accept", "decline", "cancel"])
      }).strict().safeParse(request.body);
      if (!parsed.success) {
        throw new AppError(400, "invalid_draw_action", "The draw offer response is invalid.");
      }
      response.json(await games.respondToDrawOffer(
        request.params.matchId,
        request.auth.userId,
        parsed.data.action,
        request.app.get("io")
      ));
    });
  }

  router.post("/matches/:matchId/rematch", async (request, response) => {
    requireEmptyBody(request.body);
    const challenge = await games.createRematch(
      request.params.matchId,
      request.auth.userId,
      request.app.get("io")
    );
    response.status(201).json({ challenge });
  });

  router.post("/matches/:matchId/moves", async (request, response) => {
    response.status(201).json(await games.playMove(
      request.params.matchId,
      request.auth.userId,
      request.body,
      request.app.get("io")
    ));
  });

  return router;
}

function createCheckersRouter({ database }) {
  return createGamesRouter({ database, gameType: "checkers" });
}

function createChessRouter({ database }) {
  return createGamesRouter({ database, gameType: "chess" });
}

module.exports = { createChessRouter, createCheckersRouter };
