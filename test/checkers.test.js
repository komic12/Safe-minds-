const test = require("node:test");
const after = require("node:test").after;
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");
const { positionKey } = require("../src/services/checkers-engine");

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

function get(login, path) {
  return login.agent.get(path);
}

async function createMatch(challenger, opponent, opponentUserId) {
  const challenge = await post(challenger, "/api/games/challenges", {
    opponentUserId
  });
  assert.equal(challenge.status, 201, JSON.stringify(challenge.body));
  const accepted = await patch(
    opponent,
    `/api/games/challenges/${challenge.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(accepted.status, 200);
  return accepted.body.match;
}

test("Checkers challenges, server-validated moves, resignation, rematches, and active-player locks", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const red = await insertUser(context.database, {
    email: "checkers-red@example.test",
    displayName: "Red Player"
  });
  const black = await insertUser(context.database, {
    email: "checkers-black@example.test",
    displayName: "Black Player",
    role: "counsellor"
  });
  const third = await insertUser(context.database, {
    email: "checkers-third@example.test",
    displayName: "Third Player"
  });
  const fourth = await insertUser(context.database, {
    email: "checkers-fourth@example.test",
    displayName: "Fourth Player",
    role: "counsellor"
  });
  const outsider = await insertUser(context.database, {
    email: "checkers-outsider@example.test",
    displayName: "Outside Player"
  });
  const redLogin = await createSignedInAgent(context, red);
  const blackLogin = await createSignedInAgent(context, black);
  const thirdLogin = await createSignedInAgent(context, third);
  const fourthLogin = await createSignedInAgent(context, fourth);
  const outsiderLogin = await createSignedInAgent(context, outsider);

  const createdChallenge = await post(redLogin, "/api/games/challenges", {
    opponentUserId: black.id
  });
  assert.equal(createdChallenge.status, 201);
  const lobby = await get(blackLogin, "/api/games");
  assert.equal(lobby.status, 200);
  assert.equal(lobby.body.incomingChallenges[0].challenger.displayName, red.displayName);
  assert.equal(JSON.stringify(lobby.body).includes(red.email), false);
  const wrongRecipient = await patch(
    outsiderLogin,
    `/api/games/challenges/${createdChallenge.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(wrongRecipient.status, 404);
  const accepted = await patch(
    blackLogin,
    `/api/games/challenges/${createdChallenge.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(accepted.status, 200);
  const match = accepted.body.match;
  assert.equal(match.status, "active");
  assert.equal(match.players.length, 2);
  assert.deepEqual(match.players.map(player => player.color), ["red", "black"]);
  assert.equal(match.board.filter(piece => piece === "r").length, 12);
  assert.equal(match.board.filter(piece => piece === "b").length, 12);

  const blackOutOfTurn = await post(
    blackLogin,
    `/api/games/matches/${match.id}/moves`,
    { from: { row: 2, col: 1 }, to: { row: 3, col: 0 } }
  );
  assert.equal(blackOutOfTurn.status, 409);
  const illegal = await post(
    redLogin,
    `/api/games/matches/${match.id}/moves`,
    { from: { row: 5, col: 0 }, to: { row: 5, col: 1 } }
  );
  assert.equal(illegal.status, 400);
  const massAssignment = await post(
    redLogin,
    `/api/games/matches/${match.id}/moves`,
    {
      from: { row: 5, col: 0 },
      to: { row: 4, col: 1 },
      winnerUserId: red.id,
      board: []
    }
  );
  assert.equal(massAssignment.status, 400);

  const redMove = await post(
    redLogin,
    `/api/games/matches/${match.id}/moves`,
    { from: { row: 5, col: 0 }, to: { row: 4, col: 1 } }
  );
  assert.equal(redMove.status, 201);
  assert.equal(redMove.body.match.currentTurn, "black");
  assert.equal(redMove.body.match.board[4 * 8 + 1], "r");
  const blackMove = await post(
    blackLogin,
    `/api/games/matches/${match.id}/moves`,
    { from: { row: 2, col: 1 }, to: { row: 3, col: 0 } }
  );
  assert.equal(blackMove.status, 201);
  const history = await get(redLogin, `/api/games/matches/${match.id}/moves?limit=10`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.body.moves.map(item => item.ply), [1, 2]);

  const activeQueue = await post(redLogin, "/api/games/matchmaking");
  assert.equal(activeQueue.status, 409);
  const activeChallenge = await post(redLogin, "/api/games/challenges", {
    opponentUserId: third.id
  });
  assert.equal(activeChallenge.status, 409);

  const independentMatch = await createMatch(thirdLogin, fourthLogin, fourth.id);
  assert.notEqual(independentMatch.id, match.id);
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 4);

  const resigned = await post(
    redLogin,
    `/api/games/matches/${match.id}/resign`
  );
  assert.equal(resigned.status, 200);
  assert.equal(resigned.body.match.status, "resigned");
  assert.equal(resigned.body.match.winnerUserId, black.id);
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 2);

  const rematch = await post(
    blackLogin,
    `/api/games/matches/${match.id}/rematch`
  );
  assert.equal(rematch.status, 201);
  const rematchAccepted = await patch(
    redLogin,
    `/api/games/challenges/${rematch.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(rematchAccepted.status, 200);
  assert.equal(rematchAccepted.body.match.players.length, 2);
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 4);

  const independentResignation = await post(
    thirdLogin,
    `/api/games/matches/${independentMatch.id}/resign`
  );
  assert.equal(independentResignation.status, 200);
});

test("a challenged member can decline an invitation", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const challenger = await insertUser(context.database, {
    email: "checkers-decline-challenger@example.test"
  });
  const recipient = await insertUser(context.database, {
    email: "checkers-decline-recipient@example.test"
  });
  const challengerLogin = await createSignedInAgent(context, challenger);
  const recipientLogin = await createSignedInAgent(context, recipient);
  const created = await post(challengerLogin, "/api/games/challenges", {
    opponentUserId: recipient.id
  });
  assert.equal(created.status, 201);
  const duplicate = await post(challengerLogin, "/api/games/challenges", {
    opponentUserId: recipient.id
  });
  assert.equal(duplicate.status, 409);
  const declined = await patch(
    recipientLogin,
    `/api/games/challenges/${created.body.challenge.id}`,
    { action: "decline" }
  );
  assert.equal(declined.status, 200);
  assert.equal(declined.body.challenge.status, "declined");
});

test("only the challenger can cancel a pending challenge", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const challenger = await insertUser(context.database, {
    email: "checkers-cancel-challenger@example.test"
  });
  const recipient = await insertUser(context.database, {
    email: "checkers-cancel-recipient@example.test"
  });
  const challengerLogin = await createSignedInAgent(context, challenger);
  const recipientLogin = await createSignedInAgent(context, recipient);
  const created = await post(challengerLogin, "/api/games/challenges", {
    opponentUserId: recipient.id
  });
  assert.equal(created.status, 201);

  const forbidden = await patch(
    recipientLogin,
    `/api/games/challenges/${created.body.challenge.id}`,
    { action: "cancel" }
  );
  assert.equal(forbidden.status, 403);
  const cancelled = await patch(
    challengerLogin,
    `/api/games/challenges/${created.body.challenge.id}`,
    { action: "cancel" }
  );
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.challenge.status, "cancelled");
  const cannotAccept = await patch(
    recipientLogin,
    `/api/games/challenges/${created.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(cannotAccept.status, 409);
});

test("concurrent matchmaking pairs four users into separate two-player matches", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const users = await Promise.all(Array.from({ length: 4 }, (_, index) =>
    insertUser(context.database, {
      email: `checkers-queue-${index}@example.test`,
      displayName: `Queue Player ${index}`
    })
  ));
  const logins = await Promise.all(users.map(user => createSignedInAgent(context, user)));
  const results = await Promise.all(logins.map(login =>
    post(login, "/api/games/matchmaking")
  ));
  assert.ok(
    results.every(result => [200, 201].includes(result.status)),
    JSON.stringify(results.map(result => ({ status: result.status, body: result.body })))
  );
  const activePlayers = await context.database.models.ActiveGamePlayer.find({}).lean().exec();
  const activeMatches = await context.database.models.GameMatch.find({ status: "active" }).lean().exec();
  assert.equal(activePlayers.length, 4);
  assert.equal(activeMatches.length, 2);
  assert.ok(activeMatches.every(match =>
    match.redUserId !== match.blackUserId &&
    activePlayers.filter(lock => lock.matchId === match._id).length === 2
  ));
  assert.equal(new Set(activePlayers.map(lock => lock._id)).size, 4);
});

test("threefold repetition finishes as a draw and releases both global player locks", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const red = await insertUser(context.database, { email: "draw-red@example.test" });
  const black = await insertUser(context.database, { email: "draw-black@example.test" });
  const redLogin = await createSignedInAgent(context, red);
  const blackLogin = await createSignedInAgent(context, black);
  const matchId = randomUUID();
  const board = Array(64).fill("");
  board[4 * 8 + 1] = "R";
  board[3 * 8 + 6] = "B";
  const now = new Date();
  await context.database.models.GameMatch.create({
    _id: matchId,
    gameType: "checkers",
    redUserId: red.id,
    blackUserId: black.id,
    board,
    currentTurn: "r",
    forcedPiece: null,
    status: "active",
    winnerUserId: null,
    resultReason: null,
    noProgressPlyCount: 0,
    moveCount: 0,
    initialPositionKey: positionKey(board, "r"),
    version: 0,
    createdAt: now,
    startedAt: now,
    updatedAt: now,
    completedAt: null
  });
  await context.database.models.ActiveGamePlayer.create([
    { _id: red.id, gameType: "checkers", matchId, createdAt: now },
    { _id: black.id, gameType: "checkers", matchId, createdAt: now }
  ]);
  const cycle = [
    [redLogin, { row: 4, col: 1 }, { row: 3, col: 0 }],
    [blackLogin, { row: 3, col: 6 }, { row: 4, col: 7 }],
    [redLogin, { row: 3, col: 0 }, { row: 4, col: 1 }],
    [blackLogin, { row: 4, col: 7 }, { row: 3, col: 6 }]
  ];
  let finalResult;
  for (let repetition = 0; repetition < 2; repetition++) {
    for (const [login, from, to] of cycle) {
      finalResult = await post(login, `/api/games/matches/${matchId}/moves`, {
        from,
        to
      });
      assert.equal(finalResult.status, 201);
    }
  }
  assert.equal(finalResult.body.match.status, "draw");
  assert.equal(finalResult.body.match.resultReason, "threefold_repetition");
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 0);
});

test("eighty king-only plies without progress finish as a draw", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const red = await insertUser(context.database, { email: "no-progress-red@example.test" });
  const black = await insertUser(context.database, { email: "no-progress-black@example.test" });
  const redLogin = await createSignedInAgent(context, red);
  const matchId = randomUUID();
  const board = Array(64).fill("");
  board[4 * 8 + 1] = "R";
  board[3 * 8 + 6] = "B";
  const now = new Date();
  await context.database.models.GameMatch.create({
    _id: matchId,
    gameType: "checkers",
    redUserId: red.id,
    blackUserId: black.id,
    board,
    currentTurn: "r",
    status: "active",
    winnerUserId: null,
    resultReason: null,
    noProgressPlyCount: 79,
    moveCount: 79,
    initialPositionKey: positionKey(board, "r"),
    version: 79,
    createdAt: now,
    startedAt: now,
    updatedAt: now,
    completedAt: null
  });
  await context.database.models.ActiveGamePlayer.create([
    { _id: red.id, gameType: "checkers", matchId, createdAt: now },
    { _id: black.id, gameType: "checkers", matchId, createdAt: now }
  ], { ordered: true });
  const result = await post(redLogin, `/api/games/matches/${matchId}/moves`, {
    from: { row: 4, col: 1 },
    to: { row: 3, col: 0 }
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.match.status, "draw");
  assert.equal(result.body.match.resultReason, "no_progress");
  assert.equal(await context.database.models.ActiveGamePlayer.countDocuments({}), 0);
});

test("a stale no-progress count cannot draw a position that still has men", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const red = await insertUser(context.database, { email: "men-progress-red@example.test" });
  const black = await insertUser(context.database, { email: "men-progress-black@example.test" });
  const redLogin = await createSignedInAgent(context, red);
  const board = Array(64).fill("");
  board[4 * 8 + 1] = "R";
  board[6 * 8 + 5] = "r";
  board[1 * 8] = "b";
  const now = new Date();
  const matchId = randomUUID();
  await context.database.models.GameMatch.create({
    _id: matchId,
    gameType: "checkers",
    redUserId: red.id,
    blackUserId: black.id,
    board,
    currentTurn: "r",
    status: "active",
    winnerUserId: null,
    resultReason: null,
    noProgressPlyCount: 79,
    moveCount: 79,
    initialPositionKey: positionKey(board, "r"),
    version: 79,
    createdAt: now,
    startedAt: now,
    updatedAt: now,
    completedAt: null
  });
  await context.database.models.ActiveGamePlayer.create([
    { _id: red.id, gameType: "checkers", matchId, createdAt: now },
    { _id: black.id, gameType: "checkers", matchId, createdAt: now }
  ]);
  const result = await post(redLogin, `/api/games/matches/${matchId}/moves`, {
    from: { row: 4, col: 1 },
    to: { row: 3, col: 0 }
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.match.status, "active");
  assert.equal(result.body.match.noProgressPlyCount, 0);
});
