const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");
const {
  applyMove,
  createInitialBoard,
  drawReason,
  positionKey
} = require("./checkers-engine");
const {
  applyChessMove,
  chessAutomaticRepetitionReason,
  boardFromGame,
  createChessGame,
  positionKey: chessPositionKey,
  restoreChessGame
} = require("./chess-engine");

const uuidSchema = z.string().uuid();
const coordinateSchema = z.object({
  row: z.number().int().min(0).max(7),
  col: z.number().int().min(0).max(7)
}).strict();
const moveSchema = z.object({
  from: coordinateSchema,
  to: coordinateSchema
}).strict();
const chessMoveSchema = z.object({
  from: z.string().regex(/^[a-h][1-8]$/),
  to: z.string().regex(/^[a-h][1-8]$/),
  promotion: z.enum(["q", "r", "b", "n"]).optional()
}).strict();
const chessDrawClaimSchema = z.object({
  claimType: z.enum(["threefold_repetition", "fifty_move_rule"]),
  intendedMove: chessMoveSchema.optional()
}).strict();
const PAGE_MAX = 100;

function assertUuid(value, code, message) {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) throw new AppError(400, code, message);
  return parsed.data;
}

function pairKey(firstUserId, secondUserId) {
  return [firstUserId, secondUserId].sort().join(":");
}

function matchRoom(matchId, gameType = "checkers") {
  return `${gameType}:match:${matchId}`;
}

function emitUser(io, userId, event, payload) {
  if (io) io.to(`user:${userId}`).emit(event, payload);
}

function playerColor(match, userId) {
  if (match.redUserId === userId) return "r";
  if (match.blackUserId === userId) return "b";
  return null;
}

function externalColor(color, gameType = "checkers") {
  if (gameType === "chess") return color === "r" ? "white" : "black";
  return color === "r" ? "red" : "black";
}

function mapMove(move, gameType = "checkers") {
  return {
    id: move._id,
    ply: move.ply,
    userId: move.userId,
    color: externalColor(move.color, gameType),
    from: move.from,
    to: move.to,
    captured: move.captured || null,
    promoted: move.promoted,
    san: move.san || "",
    uci: move.uci || "",
    promotion: move.promotion || null,
    createdAt: move.createdAt
  };
}

function createCheckersService({ database }) {
  return createGameService({ database, gameType: "checkers" });
}

function createChessService({ database }) {
  return createGameService({ database, gameType: "chess" });
}

function createGameService({ database, gameType }) {
  const isChess = gameType === "chess";
  const gameName = isChess ? "Chess" : "Checkers";
  const eventPrefix = gameType;
  const {
    User,
    GameMatch,
    GameChallenge,
    GameQueueEntry,
    GameMove,
    ActiveGamePlayer,
    GamePlayerStats
  } = database.models;

  async function findEligiblePlayer(userId, session) {
    let query = User.findOne({
      _id: userId,
      role: { $in: ["student", "counsellor"] },
      disabledAt: null,
      emailVerifiedAt: { $ne: null }
    }).select("_id displayName role");
    if (session) query = query.session(session);
    const user = await query.lean().exec();
    if (!user) {
      throw new AppError(403, "game_player_ineligible", `Only verified students and counsellors can play ${gameName}.`);
    }
    return user;
  }

  async function getPlayerMap(userIds, session) {
    let query = User.find({
      _id: { $in: [...new Set(userIds)] },
      disabledAt: null,
      emailVerifiedAt: { $ne: null }
    }).select("_id displayName role");
    if (session) query = query.session(session);
    const users = await query.lean().exec();
    return new Map(users.map(user => [user._id, user]));
  }

  function serializeMatch(match, users, viewerId, lastMove = null) {
    const red = users.get(match.redUserId);
    const black = users.get(match.blackUserId);
    const chess = isChess ? createChessGame(match.fen) : null;
    return {
      id: match._id,
      gameType: match.gameType,
      players: [
        red ? { id: red._id, displayName: red.displayName, role: red.role, color: isChess ? "white" : "red" } : null,
        black ? { id: black._id, displayName: black.displayName, role: black.role, color: "black" } : null
      ].filter(Boolean),
      yourColor: externalColor(playerColor(match, viewerId), gameType),
      board: match.board,
      fen: isChess ? match.fen : null,
      legalMoves: chess
        ? chess.moves({ verbose: true }).map(move => ({
          from: move.from,
          to: move.to,
          promotion: move.promotion || null
        }))
        : [],
      lastMove: lastMove ? mapMove(lastMove, gameType) : null,
      currentTurn: externalColor(match.currentTurn, gameType),
      currentTurnUserId: match.currentTurn === "r" ? match.redUserId : match.blackUserId,
      forcedPiece: match.forcedPiece || null,
      status: match.status,
      winnerUserId: match.winnerUserId,
      resultReason: match.resultReason,
      isCheck: chess ? chess.isCheck() : false,
      drawOffer: match.drawOfferByUserId
        ? { offeredByUserId: match.drawOfferByUserId }
        : null,
      claimableDraws: [],
      moveCount: match.moveCount,
      noProgressPlyCount: match.noProgressPlyCount,
      version: match.version,
      createdAt: match.createdAt,
      startedAt: match.startedAt,
      updatedAt: match.updatedAt,
      completedAt: match.completedAt
    };
  }

  async function serializeMatches(matches, viewerId) {
    const users = await getPlayerMap(matches.flatMap(match => [
      match.redUserId,
      match.blackUserId
    ]));
    return matches.map(match => serializeMatch(match, users, viewerId));
  }

  async function updatePlayerStats(session, match, winnerUserId) {
    const now = new Date();
    for (const userId of [match.redUserId, match.blackUserId]) {
      await GamePlayerStats.updateOne({
        gameType,
        userId
      }, {
        $inc: {
          gamesPlayed: 1,
          wins: winnerUserId === userId ? 1 : 0,
          losses: winnerUserId && winnerUserId !== userId ? 1 : 0,
          draws: winnerUserId ? 0 : 1
        },
        $set: { updatedAt: now },
        $setOnInsert: { _id: `${gameType}:${userId}`, gameType, userId }
      }, {
        upsert: true,
        session,
        runValidators: true
      }).exec();
    }
  }

  function serializeChallenge(challenge, users) {
    const challenger = users.get(challenge.challengerUserId);
    const challenged = users.get(challenge.challengedUserId);
    return {
      id: challenge._id,
      gameType: challenge.gameType,
      challenger: challenger
        ? { id: challenger._id, displayName: challenger.displayName, role: challenger.role }
        : null,
      challenged: challenged
        ? { id: challenged._id, displayName: challenged.displayName, role: challenged.role }
        : null,
      status: challenge.status,
      matchId: challenge.matchId,
      rematchOf: challenge.rematchOf,
      createdAt: challenge.createdAt,
      expiresAt: challenge.expiresAt,
      isRecipient: challenge.challengedUserId === challenge.viewerUserId
    };
  }

  async function publishMatchCreated(matchId, io) {
    if (!io) return;
    const match = await GameMatch.findById(matchId).lean().exec();
    if (!match) return;
    for (const userId of [match.redUserId, match.blackUserId]) {
      const state = await getMatchState(matchId, userId);
      emitUser(io, userId, `${eventPrefix}:match:created`, { match: state });
    }
  }

  async function createMatchInTransaction(session, redUserId, blackUserId) {
    if (redUserId === blackUserId) {
      throw new AppError(400, "invalid_players", `A ${gameName} match requires two different players.`);
    }
    const red = await findEligiblePlayer(redUserId, session);
    const black = await findEligiblePlayer(blackUserId, session);
    const activeLocks = await ActiveGamePlayer.find({
      _id: { $in: [redUserId, blackUserId] }
    }).session(session).lean().exec();
    if (activeLocks.length) {
      throw new AppError(409, "player_in_active_match", "A player is already in an active game.");
    }
    const now = new Date();
    const id = randomUUID();
    const chess = isChess ? createChessGame() : null;
    const board = chess ? boardFromGame(chess) : createInitialBoard();
    const match = {
      _id: id,
      gameType,
      redUserId: red._id,
      blackUserId: black._id,
      board,
      currentTurn: "r",
      forcedPiece: null,
      status: "active",
      winnerUserId: null,
      resultReason: null,
      noProgressPlyCount: 0,
      moveCount: 0,
      initialPositionKey: chess
        ? chessPositionKey(chess.fen())
        : positionKey(board, "r"),
      fen: chess ? chess.fen() : null,
      pgn: "",
      drawOfferByUserId: null,
      version: 0,
      createdAt: now,
      startedAt: now,
      updatedAt: now,
      completedAt: null
    };
    await GameMatch.create([match], { session });
    await ActiveGamePlayer.create([
      { _id: red._id, gameType, matchId: id, createdAt: now },
      { _id: black._id, gameType, matchId: id, createdAt: now }
    ], { session, ordered: true });
    return match;
  }

  async function getMatchState(matchId, userId, session) {
    assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    let query = GameMatch.findById(matchId);
    if (session) query = query.session(session);
    const match = await query.lean().exec();
    if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
      throw new AppError(404, "match_not_found", `This ${gameName} match is unavailable.`);
    }
    let lastMoveQuery = GameMove.findOne({ matchId }).sort({ ply: -1 });
    if (session) lastMoveQuery = lastMoveQuery.session(session);
    const [users, lastMove] = await Promise.all([
      getPlayerMap([match.redUserId, match.blackUserId], session),
      lastMoveQuery.lean().exec()
    ]);
    const serialized = serializeMatch(match, users, userId, lastMove);
    if (isChess) {
      serialized.claimableDraws = await getClaimableDraws(match, userId, session);
    }
    return serialized;
  }

  async function getClaimableDraws(match, userId, session) {
    if (
      match.status !== "active" ||
      match.currentTurn !== playerColor(match, userId)
    ) return [];

    const game = restoreChessGame(match.fen, match.pgn);
    const currentKey = chessPositionKey(match.fen);
    const candidates = game.moves({ verbose: true }).map(move => {
      const next = createChessGame(match.fen);
      next.move({
        from: move.from,
        to: move.to,
        ...(move.promotion ? { promotion: move.promotion } : {})
      });
      return {
        move: {
          from: move.from,
          to: move.to,
          ...(move.promotion ? { promotion: move.promotion } : {})
        },
        notation: move.san,
        positionKey: chessPositionKey(next.fen()),
        halfmoveCount: Number(next.fen().split(" ")[4]),
        checkmate: next.isCheckmate()
      };
    });
    const keys = [...new Set([currentKey, ...candidates.map(candidate => candidate.positionKey)])];
    let historyQuery = GameMove.find({
      matchId: match._id,
      positionKey: { $in: keys }
    }).select("positionKey");
    if (session) historyQuery = historyQuery.session(session);
    const history = await historyQuery.lean().exec();
    const occurrenceCounts = new Map();
    for (const move of history) {
      occurrenceCounts.set(move.positionKey, (occurrenceCounts.get(move.positionKey) || 0) + 1);
    }
    const countOccurrences = key =>
      (occurrenceCounts.get(key) || 0) + (match.initialPositionKey === key ? 1 : 0);

    const claimable = [];
    if (countOccurrences(currentKey) >= 3) {
      claimable.push({ claimType: "threefold_repetition", intendedMove: null });
    }
    if (Number(match.fen.split(" ")[4]) >= 100) {
      claimable.push({ claimType: "fifty_move_rule", intendedMove: null });
    }
    for (const candidate of candidates) {
      if (candidate.checkmate) continue;
      const intendedMove = candidate.move;
      if (countOccurrences(candidate.positionKey) + 1 >= 3) {
        claimable.push({
          claimType: "threefold_repetition",
          intendedMove,
          notation: candidate.notation
        });
      }
      if (candidate.halfmoveCount >= 100) {
        claimable.push({
          claimType: "fifty_move_rule",
          intendedMove,
          notation: candidate.notation
        });
      }
    }
    return claimable;
  }

  async function createChallenge(challengerUserId, challengedUserId, io, rematchOf = null) {
    const recipientId = assertUuid(challengedUserId, "invalid_player_id", "The challenged player ID is invalid.");
    if (recipientId === challengerUserId) {
      throw new AppError(400, "self_challenge", "You cannot challenge yourself.");
    }
    await expireChallenges();
    const players = await Promise.all([
      findEligiblePlayer(challengerUserId),
      findEligiblePlayer(recipientId)
    ]);
    const [active, waiting, pendingChallenge] = await Promise.all([
      ActiveGamePlayer.find({ _id: { $in: [challengerUserId, recipientId] } }).lean().exec(),
      GameQueueEntry.find({ userId: { $in: [challengerUserId, recipientId] }, status: "waiting" }).lean().exec(),
      GameChallenge.findOne({
        gameType,
        pairKey: pairKey(challengerUserId, recipientId),
        status: "pending",
        expiresAt: { $gt: new Date() }
      }).lean().exec()
    ]);
    if (active.length) {
      throw new AppError(409, "player_in_active_match", "A player is already in an active game.");
    }
    if (waiting.length) {
      throw new AppError(409, "player_in_matchmaking", "A player must leave matchmaking before accepting a challenge.");
    }
    if (pendingChallenge) {
      throw new AppError(409, "challenge_already_pending", "There is already a pending challenge between these players.");
    }
    if (rematchOf !== null) {
      rematchOf = assertUuid(rematchOf, "invalid_match_id", "The previous match ID is invalid.");
      const priorMatch = await GameMatch.findOne({
        _id: rematchOf,
        status: { $in: ["completed", "draw", "resigned"] },
        $or: [
          { redUserId: challengerUserId, blackUserId: recipientId },
          { redUserId: recipientId, blackUserId: challengerUserId }
        ]
      }).select("_id").lean().exec();
      if (!priorMatch) {
        throw new AppError(404, "match_not_found", "The previous match is unavailable.");
      }
    }

    const now = new Date();
    const challenge = {
      _id: randomUUID(),
      gameType,
      challengerUserId,
      challengedUserId: recipientId,
      pairKey: pairKey(challengerUserId, recipientId),
      status: "pending",
      matchId: null,
      rematchOf,
      createdAt: now,
      respondedAt: null,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000)
    };
    try {
      await GameChallenge.create(challenge);
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "challenge_already_pending", "There is already a pending challenge between these players.");
      }
      throw error;
    }
    const users = new Map(players.map(player => [player._id, player]));
    const outgoing = await serializeChallenge({ ...challenge, viewerUserId: challengerUserId }, users);
    const incoming = await serializeChallenge({ ...challenge, viewerUserId: recipientId }, users);
    emitUser(io, challengerUserId, `${eventPrefix}:challenge:sent`, { challenge: outgoing });
    emitUser(io, recipientId, `${eventPrefix}:challenge:received`, { challenge: incoming });
    return outgoing;
  }

  async function expireChallenges() {
    const now = new Date();
    await GameChallenge.updateMany({
      status: "pending",
      expiresAt: { $lte: now }
    }, {
      $set: { status: "expired", respondedAt: now }
    }).exec();
  }

  async function listChallenges(userId) {
    await expireChallenges();
    const challenges = await GameChallenge.find({
      gameType,
      status: "pending",
      $or: [{ challengerUserId: userId }, { challengedUserId: userId }]
    }).sort({ createdAt: -1, _id: -1 }).limit(100).lean().exec();
    const users = await getPlayerMap(challenges.flatMap(challenge => [
      challenge.challengerUserId,
      challenge.challengedUserId
    ]));
    return {
      incoming: challenges
        .filter(challenge => challenge.challengedUserId === userId)
        .map(challenge => serializeChallenge({ ...challenge, viewerUserId: userId }, users)),
      outgoing: challenges
        .filter(challenge => challenge.challengerUserId === userId)
        .map(challenge => serializeChallenge({ ...challenge, viewerUserId: userId }, users))
    };
  }

  async function respondToChallenge(userId, challengeId, action, io) {
    const id = assertUuid(challengeId, "invalid_challenge_id", "The challenge ID is invalid.");
    if (!["accept", "decline", "cancel"].includes(action)) {
      throw new AppError(400, "invalid_challenge_action", "The challenge action is invalid.");
    }
    let resultMatchId = null;
    let updatedChallenge;
    const now = new Date();
    try {
      await database.withTransaction(async session => {
        const challenge = await GameChallenge.findById(id).session(session).lean().exec();
        if (!challenge || challenge.gameType !== gameType) {
          throw new AppError(404, "challenge_not_found", `This ${gameName} challenge is unavailable.`);
        }
        if (
          challenge.challengerUserId !== userId &&
          challenge.challengedUserId !== userId
        ) {
          throw new AppError(404, "challenge_not_found", `This ${gameName} challenge is unavailable.`);
        }
        if (challenge.status !== "pending" || challenge.expiresAt <= now) {
          throw new AppError(409, "challenge_not_pending", "This challenge is no longer available.");
        }
        if (action === "cancel" && challenge.challengerUserId !== userId) {
          throw new AppError(403, "challenge_action_forbidden", "Only the challenger can cancel this challenge.");
        }
        if (action !== "cancel" && challenge.challengedUserId !== userId) {
          throw new AppError(403, "challenge_action_forbidden", "Only the invited player can respond to this challenge.");
        }
        let match = null;
        if (action === "accept") {
          match = await createMatchInTransaction(
            session,
            challenge.challengerUserId,
            challenge.challengedUserId
          );
          await GameQueueEntry.updateMany({
            userId: { $in: [challenge.challengerUserId, challenge.challengedUserId] },
            status: "waiting"
          }, {
            $set: { status: "cancelled", updatedAt: now }
          }, { session }).exec();
          resultMatchId = match._id;
        }
        const status = action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled";
        const update = await GameChallenge.updateOne({
          _id: id,
          status: "pending",
          expiresAt: { $gt: now }
        }, {
          $set: { status, matchId: resultMatchId, respondedAt: now }
        }, { session }).exec();
        if (update.modifiedCount !== 1) {
          throw new AppError(409, "challenge_not_pending", "This challenge was already handled.");
        }
        updatedChallenge = { ...challenge, status, matchId: resultMatchId, respondedAt: now };
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "player_in_active_match", "A player is already in an active game.");
      }
      throw error;
    }
    for (const participantId of [
      updatedChallenge.challengerUserId,
      updatedChallenge.challengedUserId
    ]) {
      emitUser(io, participantId, `${eventPrefix}:challenge:updated`, {
        challengeId: id,
        status: updatedChallenge.status,
        matchId: resultMatchId
      });
    }
    if (resultMatchId) await publishMatchCreated(resultMatchId, io);
    return {
      challenge: { id, status: updatedChallenge.status, matchId: resultMatchId },
      match: resultMatchId ? await getMatchState(resultMatchId, userId) : null
    };
  }

  async function attemptPairing(io) {
    for (let attempt = 0; attempt < 8; attempt++) {
      let matchId = null;
      let removedStaleEntry = false;
      try {
        await database.withTransaction(async session => {
          const entries = await GameQueueEntry.find({
            gameType,
            status: "waiting"
          }).sort({ createdAt: 1, _id: 1 }).limit(2).session(session).lean().exec();
          if (entries.length < 2) return;

          const active = await ActiveGamePlayer.find({
            _id: { $in: entries.map(entry => entry.userId) }
          }).session(session).lean().exec();
          if (active.length) {
            const stale = entries.find(entry =>
              active.some(lock => lock._id === entry.userId)
            );
            await GameQueueEntry.updateOne({
              _id: stale._id,
              status: "waiting"
            }, {
              $set: { status: "cancelled", updatedAt: new Date() }
            }, { session }).exec();
            removedStaleEntry = true;
            return;
          }

          const match = await createMatchInTransaction(
            session,
            entries[0].userId,
            entries[1].userId
          );
          const now = new Date();
          const updated = await GameQueueEntry.updateMany({
            _id: { $in: entries.map(entry => entry._id) },
            status: "waiting"
          }, {
            $set: { status: "matched", matchId: match._id, updatedAt: now }
          }, { session }).exec();
          if (updated.modifiedCount !== 2) {
            throw new AppError(409, "queue_changed", "Matchmaking changed. Please try again.");
          }
          matchId = match._id;
        });
      } catch (error) {
        if (error.code === 11000) continue;
        throw error;
      }
      if (matchId) await publishMatchCreated(matchId, io);
      if (!removedStaleEntry && !matchId) break;
    }
  }

  async function joinQueue(userId, io) {
    await findEligiblePlayer(userId);
    const now = new Date();
    try {
      await database.withTransaction(async session => {
        const active = await ActiveGamePlayer.findById(userId).session(session).lean().exec();
        if (active) {
          throw new AppError(409, "player_in_active_match", "Leave your active game before joining matchmaking.");
        }
        const existing = await GameQueueEntry.findOne({
          userId,
          status: "waiting"
        }).session(session).lean().exec();
        if (existing) {
          if (existing.gameType !== gameType) {
            throw new AppError(409, "player_in_matchmaking", "Leave the other game queue before joining matchmaking.");
          }
          return;
        }
        const pendingChallenge = await GameChallenge.findOne({
          status: "pending",
          expiresAt: { $gt: now },
          $or: [{ challengerUserId: userId }, { challengedUserId: userId }]
        }).session(session).lean().exec();
        if (pendingChallenge) {
          throw new AppError(409, "pending_challenge", "Respond to your pending challenge before joining matchmaking.");
        }
        await GameQueueEntry.create([{
          _id: randomUUID(),
          gameType,
          userId,
          status: "waiting",
          matchId: null,
          createdAt: now,
          updatedAt: now
        }], { session });
      });
    } catch (error) {
      if (error.code === 11000) {
        const active = await ActiveGamePlayer.findById(userId).lean().exec();
        if (active) {
          throw new AppError(409, "player_in_active_match", "Leave your active game before joining matchmaking.");
        }
      } else {
        throw error;
      }
    }

    await attemptPairing(io);
    const active = await ActiveGamePlayer.findById(userId).lean().exec();
    if (active) {
      if (active.gameType !== gameType) {
        throw new AppError(409, "player_in_active_match", "Leave your active game before joining matchmaking.");
      }
      return { status: "matched", match: await getMatchState(active.matchId, userId) };
    }
    const queueEntry = await GameQueueEntry.findOne({
      userId,
      gameType,
      status: "waiting"
    }).lean().exec();
    if (!queueEntry) {
      return { status: "cancelled", match: null };
    }
    return { status: "waiting", queuedAt: queueEntry.createdAt };
  }

  async function leaveQueue(userId, io) {
    const now = new Date();
    await GameQueueEntry.updateOne({
      userId,
      gameType,
      status: "waiting"
    }, {
      $set: { status: "cancelled", updatedAt: now }
    }).exec();
    emitUser(io, userId, `${eventPrefix}:matchmaking:cancelled`, {});
    return { status: "cancelled" };
  }

  async function playMove(matchId, userId, input, io) {
    const id = assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    const parsedMove = (isChess ? chessMoveSchema : moveSchema).safeParse(input);
    if (!parsedMove.success) {
      throw new AppError(400, "invalid_move", "The move input is invalid.");
    }
    let updatedMatch;
    let moveRecord;
    await database.withTransaction(async session => {
      const match = await GameMatch.findById(id).session(session).lean().exec();
      if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
        throw new AppError(404, "match_not_found", "This game match is unavailable.");
      }
      if (match.status !== "active") {
        throw new AppError(409, "match_not_active", "This match is already finished.");
      }
      const color = playerColor(match, userId);
      if (match.currentTurn !== color) {
        throw new AppError(409, "not_your_turn", "Wait for your opponent to move.");
      }

      let result;
      let move;
      let key;
      let noProgressPlyCount;
      let kingOnlyPosition = false;
      if (isChess) {
        const chess = restoreChessGame(match.fen, match.pgn);
        try {
          result = applyChessMove(chess, parsedMove.data);
        } catch (error) {
          if (error.code === "promotion_required" || error.code === "invalid_promotion") {
            throw new AppError(400, error.code, error.message);
          }
          if (error.code === "illegal_move" || error.code === "invalid_move") {
            throw new AppError(400, "illegal_move", error.message);
          }
          throw error;
        }
        key = result.positionKey;
        noProgressPlyCount = Number(result.fen.split(" ")[4]);
        move = {
          _id: randomUUID(),
          matchId: id,
          ply: match.moveCount + 1,
          userId,
          color,
          from: result.from,
          to: result.to,
          captured: result.captured,
          promoted: result.promoted,
          san: result.san,
          uci: result.uci,
          promotion: result.promotion,
          fenAfter: result.fen,
          positionKey: key,
          createdAt: new Date()
        };
      } else {
        try {
          result = applyMove({
            board: match.board,
            turn: match.currentTurn,
            forcedPiece: match.forcedPiece
          }, parsedMove.data);
        } catch (error) {
          if (error.code === "illegal_move") {
            throw new AppError(400, "illegal_move", error.message);
          }
          throw error;
        }
        const movingPiece = match.board[parsedMove.data.from.row * 8 + parsedMove.data.from.col];
        kingOnlyPosition = result.board.every(piece =>
          !piece || piece === "R" || piece === "B"
        );
        noProgressPlyCount = kingOnlyPosition &&
          !result.captured &&
          !result.promoted &&
          movingPiece === movingPiece.toUpperCase()
          ? match.noProgressPlyCount + 1
          : 0;
        key = result.turnCompleted ? positionKey(result.board, result.turn) : "";
        move = {
          _id: randomUUID(),
          matchId: id,
          ply: match.moveCount + 1,
          userId,
          color,
          from: parsedMove.data.from,
          to: parsedMove.data.to,
          captured: result.captured,
          promoted: result.promoted,
          positionKey: key,
          createdAt: new Date()
        };
      }
      await GameMove.create([move], { session, ordered: true });

      let status = "active";
      let winnerUserId = null;
      let resultReason = null;
      if (result.outcome) {
        status = result.outcome.status;
        if (result.outcome.winnerColor) {
          const winnerColor = isChess
            ? result.outcome.winnerColor === "w" ? "r" : "b"
            : result.outcome.winnerColor;
          winnerUserId = winnerColor === "r" ? match.redUserId : match.blackUserId;
        }
        resultReason = result.outcome.reason;
      } else if (key) {
        const repetitions = await GameMove.countDocuments({
          matchId: id,
          positionKey: key
        }).session(session).exec();
        const initialOccurrences = match.initialPositionKey === key ? 1 : 0;
        const automaticDraw = isChess
          ? chessAutomaticRepetitionReason(repetitions + initialOccurrences)
          : drawReason(repetitions + initialOccurrences, noProgressPlyCount, kingOnlyPosition);
        if (automaticDraw) {
          status = "draw";
          resultReason = automaticDraw;
        }
      }
      const completedAt = status === "active" ? null : new Date();
      if (status !== "active") {
        const released = await ActiveGamePlayer.deleteMany({
          _id: { $in: [match.redUserId, match.blackUserId] },
          matchId: id
        }, { session }).exec();
        if (released.deletedCount !== 2) {
          throw new AppError(409, "active_match_lock_missing", "The match state could not be finalized safely.");
        }
        await updatePlayerStats(session, match, winnerUserId);
      }

      const now = new Date();
      const update = {
        board: result.board,
        currentTurn: result.turn,
        forcedPiece: result.forcedPiece || null,
        ...(isChess ? { fen: result.fen, pgn: result.pgn } : {}),
        drawOfferByUserId: null,
        status,
        winnerUserId,
        resultReason,
        noProgressPlyCount,
        moveCount: match.moveCount + 1,
        version: match.version + 1,
        updatedAt: now,
        completedAt
      };
      const saved = await GameMatch.updateOne({
        _id: id,
        status: "active",
        version: match.version,
        currentTurn: color
      }, { $set: update }, { session, runValidators: true }).exec();
      if (saved.modifiedCount !== 1) {
        throw new AppError(409, "match_state_changed", "The match changed. Refresh and retry your move.");
      }
      updatedMatch = { ...match, ...update };
      moveRecord = move;
    });

    const snapshot = await getMatchState(id, userId);
    const mappedMove = mapMove(moveRecord, gameType);
    if (snapshot.status === "active") {
      for (const playerId of [updatedMatch.redUserId, updatedMatch.blackUserId]) {
        const playerSnapshot = await getMatchState(id, playerId);
        emitUser(io, playerId, `${eventPrefix}:move`, {
          match: playerSnapshot,
          move: mappedMove
        });
        emitUser(io, playerId, `${eventPrefix}:turn:update`, { match: playerSnapshot });
      }
    } else {
      for (const playerId of [updatedMatch.redUserId, updatedMatch.blackUserId]) {
        const playerSnapshot = await getMatchState(id, playerId);
        emitUser(io, playerId, `${eventPrefix}:match:complete`, {
          match: playerSnapshot,
          move: mappedMove
        });
      }
    }
    return { match: snapshot, move: mappedMove };
  }

  async function resign(matchId, userId, io) {
    const id = assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    let finished;
    await database.withTransaction(async session => {
      const match = await GameMatch.findById(id).session(session).lean().exec();
      if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
        throw new AppError(404, "match_not_found", "This game match is unavailable.");
      }
      if (match.status !== "active") {
        throw new AppError(409, "match_not_active", "This match is already finished.");
      }
      const winnerUserId = match.redUserId === userId ? match.blackUserId : match.redUserId;
      const now = new Date();
      const update = await GameMatch.updateOne({
        _id: id,
        status: "active",
        version: match.version
      }, {
        $set: {
          status: "resigned",
          winnerUserId,
          resultReason: "resignation",
          drawOfferByUserId: null,
          version: match.version + 1,
          updatedAt: now,
          completedAt: now
        }
      }, { session }).exec();
      if (update.modifiedCount !== 1) {
        throw new AppError(409, "match_state_changed", "The match changed. Refresh and try again.");
      }
      const released = await ActiveGamePlayer.deleteMany({
        _id: { $in: [match.redUserId, match.blackUserId] },
        matchId: id
      }, { session }).exec();
      if (released.deletedCount !== 2) {
        throw new AppError(409, "active_match_lock_missing", "The match state could not be finalized safely.");
      }
      await updatePlayerStats(session, match, winnerUserId);
      finished = {
        ...match,
        status: "resigned",
        winnerUserId,
        resultReason: "resignation",
        drawOfferByUserId: null,
        version: match.version + 1,
        updatedAt: now,
        completedAt: now
      };
    });
    const snapshot = await getMatchState(id, userId);
    for (const playerId of [finished.redUserId, finished.blackUserId]) {
      emitUser(io, playerId, `${eventPrefix}:match:complete`, {
        match: await getMatchState(id, playerId)
      });
    }
    return { match: snapshot };
  }

  async function claimDraw(matchId, userId, input, io) {
    if (!isChess) {
      throw new AppError(404, "draw_claim_unavailable", "Draw claims are only available in Chess.");
    }
    const id = assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    const parsed = chessDrawClaimSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError(400, "invalid_draw_claim", "The draw claim is invalid.");
    }
    let updated;
    await database.withTransaction(async session => {
      const match = await GameMatch.findById(id).session(session).lean().exec();
      if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
        throw new AppError(404, "match_not_found", "This Chess match is unavailable.");
      }
      if (match.status !== "active") {
        throw new AppError(409, "match_not_active", "This match is already finished.");
      }
      if (match.currentTurn !== playerColor(match, userId)) {
        throw new AppError(409, "not_your_turn", "Only the player to move can claim a draw.");
      }

      let claimedPositionKey = chessPositionKey(match.fen);
      let halfmoveCount = Number(match.fen.split(" ")[4]);
      let intendedMoveCount = 0;
      if (parsed.data.intendedMove) {
        let result;
        try {
          result = applyChessMove(
            restoreChessGame(match.fen, match.pgn),
            parsed.data.intendedMove
          );
        } catch (error) {
          if (error.code === "promotion_required" || error.code === "invalid_promotion") {
            throw new AppError(400, error.code, error.message);
          }
          if (error.code === "illegal_move" || error.code === "invalid_move") {
            throw new AppError(400, "illegal_move", error.message);
          }
          throw error;
        }
        if (result.outcome?.reason === "checkmate") {
          throw new AppError(409, "draw_not_claimable", "A checkmating move cannot be claimed as a draw.");
        }
        claimedPositionKey = result.positionKey;
        halfmoveCount = Number(result.fen.split(" ")[4]);
        intendedMoveCount = 1;
      }

      let positionQuery = GameMove.countDocuments({
        matchId: id,
        positionKey: claimedPositionKey
      }).session(session);
      const pastOccurrences = await positionQuery.exec() +
        (match.initialPositionKey === claimedPositionKey ? 1 : 0);
      const claimable = parsed.data.claimType === "threefold_repetition"
        ? pastOccurrences + intendedMoveCount >= 3
        : halfmoveCount >= 100;
      if (!claimable) {
        throw new AppError(409, "draw_not_claimable", "The position does not qualify for that draw claim.");
      }

      const now = new Date();
      const result = await GameMatch.updateOne({
        _id: id,
        gameType,
        status: "active",
        version: match.version,
        currentTurn: match.currentTurn
      }, {
        $set: {
          status: "draw",
          winnerUserId: null,
          resultReason: parsed.data.claimType,
          drawOfferByUserId: null,
          version: match.version + 1,
          updatedAt: now,
          completedAt: now
        }
      }, { session, runValidators: true }).exec();
      if (result.modifiedCount !== 1) {
        throw new AppError(409, "match_state_changed", "The match changed. Refresh and retry.");
      }
      const released = await ActiveGamePlayer.deleteMany({
        _id: { $in: [match.redUserId, match.blackUserId] },
        matchId: id
      }, { session }).exec();
      if (released.deletedCount !== 2) {
        throw new AppError(409, "active_match_lock_missing", "The match state could not be finalized safely.");
      }
      await updatePlayerStats(session, match, null);
      updated = {
        ...match,
        status: "draw",
        winnerUserId: null,
        resultReason: parsed.data.claimType,
        drawOfferByUserId: null,
        version: match.version + 1,
        updatedAt: now,
        completedAt: now
      };
    });

    for (const playerId of [updated.redUserId, updated.blackUserId]) {
      const snapshot = await getMatchState(id, playerId);
      emitUser(io, playerId, "chess:match:complete", { match: snapshot });
    }
    return { match: await getMatchState(id, userId) };
  }

  async function respondToDrawOffer(matchId, userId, action, io) {
    if (!isChess) {
      throw new AppError(404, "draw_offer_unavailable", "Draw offers are only available in Chess.");
    }
    if (!["offer", "accept", "decline", "cancel"].includes(action)) {
      throw new AppError(400, "invalid_draw_action", "The draw offer action is invalid.");
    }
    const id = assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    let updated;
    await database.withTransaction(async session => {
      const match = await GameMatch.findById(id).session(session).lean().exec();
      if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
        throw new AppError(404, "match_not_found", "This Chess match is unavailable.");
      }
      if (match.status !== "active") {
        throw new AppError(409, "match_not_active", "This match is already finished.");
      }
      let offerer = match.drawOfferByUserId;
      let status = "active";
      let resultReason = null;
      let completedAt = null;
      if (action === "offer") {
        if (offerer === userId) {
          throw new AppError(409, "draw_offer_already_sent", "You already have an unanswered draw offer.");
        }
        if (offerer) {
          throw new AppError(409, "draw_offer_pending", "Respond to the current draw offer first.");
        }
        offerer = userId;
      } else {
        if (!offerer) {
          throw new AppError(409, "no_draw_offer", "There is no pending draw offer.");
        }
        if (action === "accept" || action === "decline") {
          if (offerer === userId) {
            throw new AppError(403, "draw_offer_forbidden", "Only the other player can respond to this offer.");
          }
        } else if (offerer !== userId) {
          throw new AppError(403, "draw_offer_forbidden", "Only the player who offered the draw can cancel it.");
        }
        if (action === "accept") {
          status = "draw";
          resultReason = "agreement";
          completedAt = new Date();
        }
        offerer = null;
      }

      const now = new Date();
      const result = await GameMatch.updateOne({
        _id: id,
        gameType,
        status: "active",
        version: match.version,
        drawOfferByUserId: match.drawOfferByUserId
      }, {
        $set: {
          drawOfferByUserId: offerer,
          status,
          resultReason,
          ...(completedAt ? { completedAt } : {}),
          version: match.version + 1,
          updatedAt: now
        }
      }, { session, runValidators: true }).exec();
      if (result.modifiedCount !== 1) {
        throw new AppError(409, "match_state_changed", "The match changed. Refresh and retry.");
      }
      if (status === "draw") {
        const released = await ActiveGamePlayer.deleteMany({
          _id: { $in: [match.redUserId, match.blackUserId] },
          matchId: id
        }, { session }).exec();
        if (released.deletedCount !== 2) {
          throw new AppError(409, "active_match_lock_missing", "The match state could not be finalized safely.");
        }
        await updatePlayerStats(session, match, null);
      }
      updated = {
        ...match,
        drawOfferByUserId: offerer,
        status,
        resultReason,
        completedAt,
        version: match.version + 1,
        updatedAt: now
      };
    });

    for (const playerId of [updated.redUserId, updated.blackUserId]) {
      const playerSnapshot = await getMatchState(id, playerId);
      emitUser(io, playerId, "chess:draw-offer:updated", { match: playerSnapshot });
      if (updated.status !== "active") {
        emitUser(io, playerId, "chess:match:complete", { match: playerSnapshot });
      }
    }
    return { match: await getMatchState(id, userId) };
  }

  async function getLeaderboard() {
    const stats = await GamePlayerStats.find({ gameType })
      .sort({ wins: -1, gamesPlayed: -1, userId: 1 })
      .limit(50)
      .lean()
      .exec();
    const users = await getPlayerMap(stats.map(stat => stat.userId));
    return {
      gameType,
      players: stats
        .filter(stat => users.has(stat.userId))
        .map((stat, index) => ({
          rank: index + 1,
          userId: stat.userId,
          displayName: users.get(stat.userId).displayName,
          gamesPlayed: stat.gamesPlayed,
          wins: stat.wins,
          losses: stat.losses,
          draws: stat.draws
        }))
    };
  }

  async function createRematch(matchId, userId, io) {
    const id = assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    const match = await GameMatch.findById(id).lean().exec();
    if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
      throw new AppError(404, "match_not_found", `This ${gameName} match is unavailable.`);
    }
    if (match.status === "active") {
      throw new AppError(409, "match_not_finished", "Finish the current match before requesting a rematch.");
    }
    const opponentId = match.redUserId === userId ? match.blackUserId : match.redUserId;
    return createChallenge(userId, opponentId, io, id);
  }

  async function listMoves(matchId, userId, { before, limit = 100 } = {}) {
    const id = assertUuid(matchId, "invalid_match_id", "The match ID is invalid.");
    const pageSize = z.number().int().min(1).max(PAGE_MAX).safeParse(Number(limit));
    const cursor = before === undefined ? undefined : z.number().int().min(1).safeParse(Number(before));
    if (!pageSize.success || (before !== undefined && !cursor.success)) {
      throw new AppError(400, "invalid_page", "The move history page is invalid.");
    }
    const match = await GameMatch.findById(id).select("gameType redUserId blackUserId").lean().exec();
    if (!match || match.gameType !== gameType || !playerColor(match, userId)) {
      throw new AppError(404, "match_not_found", `This ${gameName} match is unavailable.`);
    }
    const filter = { matchId: id };
    if (before !== undefined) filter.ply = { $lt: cursor.data };
    const found = await GameMove.find(filter)
      .sort({ ply: -1 })
      .limit(pageSize.data + 1)
      .lean()
      .exec();
    const hasMore = found.length > pageSize.data;
    const moves = found.slice(0, pageSize.data).reverse();
    return {
      moves: moves.map(move => mapMove(move, gameType)),
      hasMore,
      nextCursor: hasMore && moves.length ? String(moves[0].ply) : null
    };
  }

  async function getLobby(userId) {
    await findEligiblePlayer(userId);
    await expireChallenges();
    const [locks, challenges, queueEntry, history] = await Promise.all([
      ActiveGamePlayer.find({ _id: userId, gameType }).lean().exec(),
      GameChallenge.find({
        gameType,
        status: "pending",
        $or: [{ challengerUserId: userId }, { challengedUserId: userId }]
      }).sort({ createdAt: -1, _id: -1 }).limit(100).lean().exec(),
      GameQueueEntry.findOne({ userId, gameType, status: "waiting" }).lean().exec(),
      GameMatch.find({
        gameType,
        status: { $ne: "active" },
        $or: [{ redUserId: userId }, { blackUserId: userId }]
      }).sort({ startedAt: -1, _id: -1 }).limit(30).lean().exec()
    ]);
    const matchIds = [...new Set([
      ...locks.map(lock => lock.matchId),
      ...history.map(match => match._id)
    ])];
    const matches = matchIds.length
      ? await GameMatch.find({ _id: { $in: matchIds } }).lean().exec()
      : [];
    const mappedMatches = await serializeMatches(matches, userId);
    const byId = new Map(mappedMatches.map(match => [match.id, match]));
    const users = await getPlayerMap(challenges.flatMap(challenge => [
      challenge.challengerUserId,
      challenge.challengedUserId
    ]));
    const incoming = challenges
      .filter(challenge => challenge.challengedUserId === userId)
      .map(challenge => serializeChallenge({ ...challenge, viewerUserId: userId }, users));
    const outgoing = challenges
      .filter(challenge => challenge.challengerUserId === userId)
      .map(challenge => serializeChallenge({ ...challenge, viewerUserId: userId }, users));
    return {
      activeMatches: locks.map(lock => byId.get(lock.matchId)).filter(Boolean),
      queue: queueEntry ? { status: "waiting", createdAt: queueEntry.createdAt } : null,
      incomingChallenges: incoming,
      outgoingChallenges: outgoing,
      history: history.map(match => byId.get(match._id)).filter(Boolean)
    };
  }

  async function getMatchStateAndMoves(matchId, userId, limit = 100) {
    const [match, moves] = await Promise.all([
      getMatchState(matchId, userId),
      listMoves(matchId, userId, { limit })
    ]);
    return { match, ...moves };
  }

  async function joinQueueAndPublish(userId, io) {
    const result = await joinQueue(userId, io);
    if (result.match) emitUser(io, userId, `${eventPrefix}:matchmaking:matched`, { match: result.match });
    return result;
  }

  return {
    createChallenge,
    createRematch,
    claimDraw,
    getLeaderboard,
    getLobby,
    getMatchState,
    getMatchStateAndMoves,
    joinQueue: joinQueueAndPublish,
    leaveQueue,
    listChallenges,
    listMoves,
    playMove,
    respondToDrawOffer,
    respondToChallenge,
    resign
  };
}

module.exports = {
  createChessService,
  createCheckersService,
  matchRoom
};
