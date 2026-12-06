const test = require("node:test");
const after = require("node:test").after;
const assert = require("node:assert/strict");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");
const {
  boardFromGame,
  createChessGame,
  positionKey
} = require("../src/services/chess-engine");

after(stopTestMongo);

function post(login, path, body) {
  return login.agent.post(path)
    .set("X-CSRF-Token", login.csrfToken)
    .send(body || {});
}

function patch(login, path, body) {
  return login.agent.patch(path)
    .set("X-CSRF-Token", login.csrfToken)
    .send(body);
}

function remove(login, path) {
  return login.agent.delete(path)
    .set("X-CSRF-Token", login.csrfToken);
}

function get(login, path) {
  return login.agent.get(path);
}

async function createChessMatch(challenger, opponent, opponentId) {
  const challenge = await post(challenger, "/api/games/chess/challenges", {
    opponentUserId: opponentId
  });
  assert.equal(challenge.status, 201, JSON.stringify(challenge.body));
  const accepted = await patch(
    opponent,
    `/api/games/chess/challenges/${challenge.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  return accepted.body.match;
}

async function setChessPosition(context, matchId, fen) {
  const game = createChessGame(fen);
  await context.database.models.GameMatch.updateOne({ _id: matchId }, {
    $set: {
      board: boardFromGame(game),
      currentTurn: game.turn() === "w" ? "r" : "b",
      fen: game.fen(),
      pgn: "",
      moveCount: 0,
      noProgressPlyCount: Number(game.fen().split(" ")[4]),
      initialPositionKey: positionKey(game.fen()),
      version: 0
    }
  }).exec();
}

test("Chess matches validate moves, persist PGN history and FEN, share active locks, and record results", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, {
    email: "chess-white@example.test",
    displayName: "White Player"
  });
  const black = await insertUser(context.database, {
    email: "chess-black@example.test",
    displayName: "Black Player",
    role: "counsellor"
  });
  const outsider = await insertUser(context.database, {
    email: "chess-outsider@example.test"
  });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const outsiderLogin = await createSignedInAgent(context, outsider);

  const match = await createChessMatch(whiteLogin, blackLogin, black.id);
  assert.equal(match.gameType, "chess");
  assert.equal(match.players.length, 2);
  assert.deepEqual(match.players.map(player => player.color), ["white", "black"]);
  assert.equal(match.board[52], "P");
  assert.equal(match.board[12], "p");
  assert.equal(match.currentTurn, "white");
  assert.equal(match.fen.split(" ")[0].includes("rnbqkbnr"), true);

  const outsiderRead = await get(outsiderLogin, `/api/games/chess/matches/${match.id}`);
  assert.equal(outsiderRead.status, 404);
  const blackOutOfTurn = await post(
    blackLogin,
    `/api/games/chess/matches/${match.id}/moves`,
    { from: "e7", to: "e5" }
  );
  assert.equal(blackOutOfTurn.status, 409);
  const illegal = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/moves`,
    { from: "e2", to: "e5" }
  );
  assert.equal(illegal.status, 400);
  const spoofed = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/moves`,
    { from: "e2", to: "e4", winnerUserId: white.id, board: [] }
  );
  assert.equal(spoofed.status, 400);

  const whiteMove = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/moves`,
    { from: "e2", to: "e4" }
  );
  assert.equal(whiteMove.status, 201, JSON.stringify(whiteMove.body));
  assert.equal(whiteMove.body.match.currentTurn, "black");
  assert.equal(whiteMove.body.move.san, "e4");
  assert.match(whiteMove.body.match.fen, / b /);
  const history = await get(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/moves?limit=10`
  );
  assert.equal(history.body.moves[0].san, "e4");
  assert.equal(history.body.moves[0].color, "white");

  const activeCheckersQueue = await post(whiteLogin, "/api/games/matchmaking");
  assert.equal(activeCheckersQueue.status, 409);
  const resigned = await post(
    blackLogin,
    `/api/games/chess/matches/${match.id}/resign`
  );
  assert.equal(resigned.status, 200);
  assert.equal(resigned.body.match.status, "resigned");
  assert.equal(resigned.body.match.winnerUserId, white.id);
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 0);

  const leaderboard = await get(whiteLogin, "/api/games/chess/leaderboard");
  assert.equal(leaderboard.status, 200);
  assert.equal(leaderboard.body.players[0].userId, white.id);
  assert.equal(leaderboard.body.players[0].wins, 1);
  assert.equal(leaderboard.body.players[0].gamesPlayed, 1);
  const whiteStats = await context.database.models.GamePlayerStats.findOne({
    userId: white.id,
    gameType: "chess"
  }).lean().exec();
  const blackStats = await context.database.models.GamePlayerStats.findOne({
    userId: black.id,
    gameType: "chess"
  }).lean().exec();
  assert.deepEqual([whiteStats.wins, whiteStats.losses, whiteStats.draws], [1, 0, 0]);
  assert.deepEqual([blackStats.wins, blackStats.losses, blackStats.draws], [0, 1, 0]);
});

test("a standard Chess match can progress beyond twelve moves in the rate-limit window", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, { email: "chess-rate-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-rate-black@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const match = await createChessMatch(whiteLogin, blackLogin, black.id);
  const moves = [
    [whiteLogin, "e2", "e4"],
    [blackLogin, "e7", "e5"],
    [whiteLogin, "g1", "f3"],
    [blackLogin, "b8", "c6"],
    [whiteLogin, "f1", "b5"],
    [blackLogin, "a7", "a6"],
    [whiteLogin, "b5", "a4"],
    [blackLogin, "g8", "f6"],
    [whiteLogin, "e1", "g1"],
    [blackLogin, "f8", "e7"],
    [whiteLogin, "f1", "e1"],
    [blackLogin, "b7", "b5"],
    [whiteLogin, "a4", "b3"]
  ];

  let result;
  for (const [login, from, to] of moves) {
    result = await post(login, `/api/games/chess/matches/${match.id}/moves`, {
      from,
      to
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
  }
  assert.equal(result.body.match.moveCount, 13);
});

test("Chess supports rematches and offers, accepts, declines, and cancels agreed draws", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, { email: "chess-draw-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-draw-black@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const firstMatch = await createChessMatch(whiteLogin, blackLogin, black.id);
  const resigned = await post(whiteLogin, `/api/games/chess/matches/${firstMatch.id}/resign`);
  assert.equal(resigned.status, 200);

  const rematch = await post(blackLogin, `/api/games/chess/matches/${firstMatch.id}/rematch`);
  assert.equal(rematch.status, 201);
  const rematchAccepted = await patch(
    whiteLogin,
    `/api/games/chess/challenges/${rematch.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(rematchAccepted.status, 200);
  const matchId = rematchAccepted.body.match.id;

  const firstOffer = await post(
    whiteLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "offer" }
  );
  assert.equal(firstOffer.status, 200);
  assert.equal(firstOffer.body.match.drawOffer.offeredByUserId, white.id);
  const duplicateOffer = await post(
    whiteLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "offer" }
  );
  assert.equal(duplicateOffer.status, 409);
  const wrongResponder = await patch(
    whiteLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "accept" }
  );
  assert.equal(wrongResponder.status, 403);
  const declined = await patch(
    blackLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "decline" }
  );
  assert.equal(declined.status, 200);
  assert.equal(declined.body.match.drawOffer, null);

  const canceledOffer = await post(
    blackLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "offer" }
  );
  assert.equal(canceledOffer.status, 200);
  const canceled = await patch(
    blackLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "cancel" }
  );
  assert.equal(canceled.status, 200);
  assert.equal(canceled.body.match.drawOffer, null);

  await post(whiteLogin, `/api/games/chess/matches/${matchId}/draw-offer`, { action: "offer" });
  const accepted = await patch(
    blackLogin,
    `/api/games/chess/matches/${matchId}/draw-offer`,
    { action: "accept" }
  );
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.match.status, "draw");
  assert.equal(accepted.body.match.resultReason, "agreement");
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 0);

  const stats = await context.database.models.GamePlayerStats.find({
    gameType: "chess"
  }).sort({ userId: 1 }).lean().exec();
  assert.equal(stats.length, 2);
  assert.ok(stats.every(player => player.gamesPlayed === 2 && player.draws === 1));
});

test("pending Chess challenges can be cancelled by their challenger", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const challenger = await insertUser(context.database, {
    email: "chess-cancel-challenger@example.test"
  });
  const recipient = await insertUser(context.database, {
    email: "chess-cancel-recipient@example.test"
  });
  const challengerLogin = await createSignedInAgent(context, challenger);
  const recipientLogin = await createSignedInAgent(context, recipient);
  const created = await post(challengerLogin, "/api/games/chess/challenges", {
    opponentUserId: recipient.id
  });
  assert.equal(created.status, 201);

  const recipientCancel = await patch(
    recipientLogin,
    `/api/games/chess/challenges/${created.body.challenge.id}`,
    { action: "cancel" }
  );
  assert.equal(recipientCancel.status, 403);
  const cancelled = await patch(
    challengerLogin,
    `/api/games/chess/challenges/${created.body.challenge.id}`,
    { action: "cancel" }
  );
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.challenge.status, "cancelled");
  const acceptCancelled = await patch(
    recipientLogin,
    `/api/games/chess/challenges/${created.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(acceptCancelled.status, 409);

  const second = await post(challengerLogin, "/api/games/chess/challenges", {
    opponentUserId: recipient.id
  });
  assert.equal(second.status, 201);
  const declined = await patch(
    recipientLogin,
    `/api/games/chess/challenges/${second.body.challenge.id}`,
    { action: "decline" }
  );
  assert.equal(declined.status, 200);
  assert.equal(declined.body.challenge.status, "declined");
});

test("Chess matchmaking can be cancelled and leaves no waiting queue entry", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const player = await insertUser(context.database, {
    email: "chess-queue-cancel@example.test"
  });
  const login = await createSignedInAgent(context, player);
  const joined = await post(login, "/api/games/chess/matchmaking");
  assert.equal(joined.status, 200);
  assert.equal(joined.body.status, "waiting");

  const cancelled = await remove(login, "/api/games/chess/matchmaking");
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.status, "cancelled");
  const queueEntry = await context.database.models.GameQueueEntry.findOne({
    userId: player.id,
    status: "waiting"
  }).lean().exec();
  assert.equal(queueEntry, null);
  assert.equal((await get(login, "/api/games/chess")).body.queue, null);
});

test("threefold repetition is claimable and an invalid claim leaves Chess active", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, { email: "chess-repeat-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-repeat-black@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const match = await createChessMatch(whiteLogin, blackLogin, black.id);
  const invalidClaim = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/draw-claim`,
    { claimType: "threefold_repetition" }
  );
  assert.equal(invalidClaim.status, 409);
  assert.equal(invalidClaim.body.error.code, "draw_not_claimable");
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 2);

  const cycle = [
    [whiteLogin, "g1", "f3"],
    [blackLogin, "g8", "f6"],
    [whiteLogin, "f3", "g1"],
    [blackLogin, "f6", "g8"]
  ];
  let finalResult;
  for (let repetition = 0; repetition < 2; repetition++) {
    for (const [login, from, to] of cycle) {
      finalResult = await post(login, `/api/games/chess/matches/${match.id}/moves`, {
        from,
        to
      });
      assert.equal(finalResult.status, 201, JSON.stringify(finalResult.body));
    }
  }
  assert.equal(finalResult.body.match.status, "active");
  const whiteState = await get(whiteLogin, `/api/games/chess/matches/${match.id}`);
  assert.ok(whiteState.body.match.claimableDraws.some(claim =>
    claim.claimType === "threefold_repetition" && !claim.intendedMove
  ));
  const claimed = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/draw-claim`,
    { claimType: "threefold_repetition" }
  );
  assert.equal(claimed.status, 200);
  assert.equal(claimed.body.match.status, "draw");
  assert.equal(claimed.body.match.resultReason, "threefold_repetition");
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 0);
});

test("a player can claim threefold repetition by announcing the move that completes it", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, { email: "chess-intended-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-intended-black@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const match = await createChessMatch(whiteLogin, blackLogin, black.id);
  const cycle = [
    [whiteLogin, "g1", "f3"],
    [blackLogin, "g8", "f6"],
    [whiteLogin, "f3", "g1"],
    [blackLogin, "f6", "g8"],
    [whiteLogin, "g1", "f3"],
    [blackLogin, "g8", "f6"],
    [whiteLogin, "f3", "g1"]
  ];
  for (const [login, from, to] of cycle) {
    const result = await post(login, `/api/games/chess/matches/${match.id}/moves`, {
      from,
      to
    });
    assert.equal(result.status, 201);
  }

  const blackState = await get(blackLogin, `/api/games/chess/matches/${match.id}`);
  assert.ok(blackState.body.match.claimableDraws.some(claim =>
    claim.claimType === "threefold_repetition" &&
    claim.intendedMove?.from === "f6" &&
    claim.intendedMove?.to === "g8"
  ));
  const invalidMoveClaim = await post(
    blackLogin,
    `/api/games/chess/matches/${match.id}/draw-claim`,
    {
      claimType: "threefold_repetition",
      intendedMove: { from: "f6", to: "f4" }
    }
  );
  assert.equal(invalidMoveClaim.status, 400);

  const claimed = await post(
    blackLogin,
    `/api/games/chess/matches/${match.id}/draw-claim`,
    {
      claimType: "threefold_repetition",
      intendedMove: { from: "f6", to: "g8" }
    }
  );
  assert.equal(claimed.status, 200);
  assert.equal(claimed.body.match.status, "draw");
  assert.equal(claimed.body.match.resultReason, "threefold_repetition");
  assert.equal(claimed.body.match.moveCount, 7);
  assert.equal(await context.database.models.GameMove.countDocuments({ matchId: match.id }), 7);
});

test("fivefold repetition ends Chess automatically without ending at threefold", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, { email: "chess-fivefold-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-fivefold-black@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const match = await createChessMatch(whiteLogin, blackLogin, black.id);
  const cycle = [
    [whiteLogin, "g1", "f3"],
    [blackLogin, "g8", "f6"],
    [whiteLogin, "f3", "g1"],
    [blackLogin, "f6", "g8"]
  ];

  let result;
  for (let repetition = 0; repetition < 4; repetition++) {
    for (const [login, from, to] of cycle) {
      result = await post(login, `/api/games/chess/matches/${match.id}/moves`, {
        from,
        to
      });
      assert.equal(result.status, 201);
      if (result.body.match.moveCount === 8) assert.equal(result.body.match.status, "active");
    }
  }
  assert.equal(result.body.match.status, "draw");
  assert.equal(result.body.match.resultReason, "fivefold_repetition");
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 0);
});

test("the fifty-move rule is claimable and the 75-move rule is automatic", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const white = await insertUser(context.database, { email: "chess-fifty-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-fifty-black@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const prospectiveMatch = await createChessMatch(whiteLogin, blackLogin, black.id);
  await setChessPosition(context, prospectiveMatch.id, "7k/8/8/8/8/8/8/KR6 w - - 99 50");
  const prematureClaim = await post(
    whiteLogin,
    `/api/games/chess/matches/${prospectiveMatch.id}/draw-claim`,
    { claimType: "fifty_move_rule" }
  );
  assert.equal(prematureClaim.status, 409);
  const whiteState = await get(whiteLogin, `/api/games/chess/matches/${prospectiveMatch.id}`);
  assert.ok(whiteState.body.match.claimableDraws.some(claim =>
    claim.claimType === "fifty_move_rule" &&
    claim.intendedMove?.from === "b1" &&
    claim.intendedMove?.to === "b2"
  ));
  const prospectiveClaim = await post(
    whiteLogin,
    `/api/games/chess/matches/${prospectiveMatch.id}/draw-claim`,
    {
      claimType: "fifty_move_rule",
      intendedMove: { from: "b1", to: "b2" }
    }
  );
  assert.equal(prospectiveClaim.status, 200);
  assert.equal(prospectiveClaim.body.match.resultReason, "fifty_move_rule");
  assert.equal(prospectiveClaim.body.match.moveCount, 0);

  const match = await createChessMatch(whiteLogin, blackLogin, black.id);
  await setChessPosition(context, match.id, "7k/8/8/8/8/8/8/KR6 w - - 99 50");
  const hundredthPly = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/moves`,
    { from: "b1", to: "b2" }
  );
  assert.equal(hundredthPly.status, 201);
  assert.equal(hundredthPly.body.match.status, "active");
  const blackState = await get(blackLogin, `/api/games/chess/matches/${match.id}`);
  assert.ok(blackState.body.match.claimableDraws.some(claim =>
    claim.claimType === "fifty_move_rule" && !claim.intendedMove
  ));
  const outOfTurnClaim = await post(
    whiteLogin,
    `/api/games/chess/matches/${match.id}/draw-claim`,
    { claimType: "fifty_move_rule" }
  );
  assert.equal(outOfTurnClaim.status, 409);
  const fiftyClaim = await post(
    blackLogin,
    `/api/games/chess/matches/${match.id}/draw-claim`,
    { claimType: "fifty_move_rule" }
  );
  assert.equal(fiftyClaim.status, 200);
  assert.equal(fiftyClaim.body.match.resultReason, "fifty_move_rule");

  const seventyFiveMatch = await createChessMatch(whiteLogin, blackLogin, black.id);
  await setChessPosition(context, seventyFiveMatch.id, "7k/8/8/8/8/8/8/KR6 w - - 149 76");
  const automatic = await post(
    whiteLogin,
    `/api/games/chess/matches/${seventyFiveMatch.id}/moves`,
    { from: "b1", to: "b2" }
  );
  assert.equal(automatic.status, 201);
  assert.equal(automatic.body.match.status, "draw");
  assert.equal(automatic.body.match.resultReason, "seventyfive_move_rule");
});

test("Chess matchmaking reuses the shared queue and creates concurrent independent matches", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const users = await Promise.all(Array.from({ length: 4 }, (_, index) =>
    insertUser(context.database, {
      email: `chess-queue-${index}@example.test`,
      displayName: `Chess Queue ${index}`
    })
  ));
  const logins = await Promise.all(users.map(user => createSignedInAgent(context, user)));
  const first = await post(logins[0], "/api/games/chess/matchmaking");
  assert.equal(first.status, 200);
  assert.equal(first.body.status, "waiting");
  const crossGameQueue = await post(logins[0], "/api/games/matchmaking");
  assert.equal(crossGameQueue.status, 409);

  const rest = await Promise.all(logins.slice(1).map(login =>
    post(login, "/api/games/chess/matchmaking")
  ));
  assert.ok(rest.every(result => [200, 201].includes(result.status)));
  const matches = await context.database.models.GameMatch.find({
    gameType: "chess",
    status: "active"
  }).lean().exec();
  const locks = await context.database.models.ActiveGamePlayer.find({}).lean().exec();
  assert.equal(matches.length, 2);
  assert.equal(locks.length, 4);
  assert.ok(matches.every(match => match.redUserId !== match.blackUserId));
  assert.equal(new Set(locks.map(lock => lock._id)).size, 4);
});

test("concurrent Chess and Checkers challenge acceptance preserves the global active-player lock", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const sharedPlayer = await insertUser(context.database, {
    email: "cross-game-shared@example.test"
  });
  const chessOpponent = await insertUser(context.database, {
    email: "cross-game-chess@example.test"
  });
  const checkersOpponent = await insertUser(context.database, {
    email: "cross-game-checkers@example.test"
  });
  const sharedLogin = await createSignedInAgent(context, sharedPlayer);
  const chessLogin = await createSignedInAgent(context, chessOpponent);
  const checkersLogin = await createSignedInAgent(context, checkersOpponent);

  const [chessChallenge, checkersChallenge] = await Promise.all([
    post(sharedLogin, "/api/games/chess/challenges", {
      opponentUserId: chessOpponent.id
    }),
    post(checkersLogin, "/api/games/challenges", {
      opponentUserId: sharedPlayer.id
    })
  ]);
  assert.equal(chessChallenge.status, 201);
  assert.equal(checkersChallenge.status, 201);

  const results = await Promise.all([
    patch(
      chessLogin,
      `/api/games/chess/challenges/${chessChallenge.body.challenge.id}`,
      { action: "accept" }
    ),
    patch(
      sharedLogin,
      `/api/games/challenges/${checkersChallenge.body.challenge.id}`,
      { action: "accept" }
    )
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);

  const activeMatches = await context.database.models.GameMatch.find({
    status: "active"
  }).lean().exec();
  const locks = await context.database.models.ActiveGamePlayer.find({}).lean().exec();
  assert.equal(activeMatches.length, 1);
  assert.equal(locks.length, 2);
  assert.equal(locks.filter(lock => lock._id === sharedPlayer.id).length, 1);
  assert.equal(activeMatches[0].redUserId === sharedPlayer.id ||
    activeMatches[0].blackUserId === sharedPlayer.id, true);
});

test("concurrent Chess and Checkers matchmaking cannot queue one user in both games", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const player = await insertUser(context.database, {
    email: "cross-game-queue@example.test"
  });
  const login = await createSignedInAgent(context, player);

  await Promise.all([
    post(login, "/api/games/chess/matchmaking"),
    post(login, "/api/games/matchmaking")
  ]);

  const waitingEntries = await context.database.models.GameQueueEntry.find({
    userId: player.id,
    status: "waiting"
  }).lean().exec();
  assert.equal(waitingEntries.length, 1);
  assert.ok(["chess", "checkers"].includes(waitingEntries[0].gameType));
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({
    _id: player.id
  }), 0);
});
