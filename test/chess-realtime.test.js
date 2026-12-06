const test = require("node:test");
const after = require("node:test").after;
const assert = require("node:assert/strict");
const http = require("node:http");
const { io: createSocket } = require("socket.io-client");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");
const { createRealtimeServer } = require("../src/realtime");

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

function createAuthenticatedSocket(url, login, origin) {
  const cookies = login?.response.headers["set-cookie"] || [];
  const cookieHeader = cookies.map(value => value.split(";")[0]).join("; ");
  return createSocket(url, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: {
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(origin ? { Origin: origin } : {})
    }
  });
}

function expectConnectionRejection(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket connection was not rejected.")), 5000);
    socket.once("connect_error", error => {
      clearTimeout(timer);
      resolve(error);
    });
    socket.once("connect", () => {
      clearTimeout(timer);
      reject(new Error("Socket unexpectedly connected."));
    });
  });
}

async function connectSocket(url, login) {
  const socket = createAuthenticatedSocket(url, login);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket connection timed out.")), 5000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return socket;
}

function once(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${event} event timed out.`)), 5000);
    socket.once(event, value => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${event} acknowledgement timed out.`)), 5000);
    socket.emit(event, payload, result => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

test("authenticated Chess socket rooms, moves, draw offers and reconnection are member-only", async t => {
  const context = await createTestContext();
  const white = await insertUser(context.database, { email: "chess-socket-white@example.test" });
  const black = await insertUser(context.database, { email: "chess-socket-black@example.test" });
  const outsider = await insertUser(context.database, { email: "chess-socket-outsider@example.test" });
  const whiteLogin = await createSignedInAgent(context, white);
  const blackLogin = await createSignedInAgent(context, black);
  const outsiderLogin = await createSignedInAgent(context, outsider);
  const challenge = await post(whiteLogin, "/api/games/chess/challenges", {
    opponentUserId: black.id
  });
  assert.equal(challenge.status, 201);
  const accepted = await patch(
    blackLogin,
    `/api/games/chess/challenges/${challenge.body.challenge.id}`,
    { action: "accept" }
  );
  assert.equal(accepted.status, 200);
  const matchId = accepted.body.match.id;

  const server = http.createServer(context.app);
  const io = createRealtimeServer(server, {
    database: context.database,
    env: context.env
  });
  context.app.set("io", io);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    await new Promise(resolve => io.close(resolve));
    await context.close();
  });

  const whiteSocket = createAuthenticatedSocket(url, whiteLogin, "http://localhost:3000");
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Allowed-origin socket connection timed out.")), 5000);
    whiteSocket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    whiteSocket.once("connect_error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  sockets.push(whiteSocket);
  const blackSocket = await connectSocket(url, blackLogin);
  sockets.push(blackSocket);
  const outsiderSocket = await connectSocket(url, outsiderLogin);
  sockets.push(outsiderSocket);
  const untrustedOriginSocket = createAuthenticatedSocket(
    url,
    outsiderLogin,
    "https://untrusted.example"
  );
  sockets.push(untrustedOriginSocket);
  await expectConnectionRejection(untrustedOriginSocket);

  const outsiderJoin = await emitAck(outsiderSocket, "chess:match:join", { matchId });
  assert.equal(outsiderJoin.ok, false);
  assert.equal(outsiderJoin.error, "match_not_found");
  assert.equal((await emitAck(whiteSocket, "chess:match:join", { matchId })).ok, true);
  assert.equal((await emitAck(blackSocket, "chess:match:join", { matchId })).ok, true);

  let outsiderSawMove = false;
  outsiderSocket.once("chess:move", () => {
    outsiderSawMove = true;
  });
  const blackSawMove = once(blackSocket, "chess:move");
  const whiteMove = await emitAck(whiteSocket, "chess:move", {
    matchId,
    from: "e2",
    to: "e4"
  });
  assert.equal(whiteMove.ok, true);
  assert.equal(whiteMove.move.san, "e4");
  const blackUpdate = await blackSawMove;
  assert.equal(blackUpdate.match.currentTurn, "black");
  assert.equal(blackUpdate.match.yourColor, "black");
  assert.equal(outsiderSawMove, false);

  await context.database.models.User.updateOne(
    { _id: black.id },
    { $set: { role: "admin" } }
  ).exec();
  const ineligiblePlayerMove = await emitAck(blackSocket, "chess:move", {
    matchId,
    from: "e7",
    to: "e5"
  });
  assert.equal(ineligiblePlayerMove.ok, false);
  assert.equal(ineligiblePlayerMove.error, "game_player_ineligible");
  await context.database.models.User.updateOne(
    { _id: black.id },
    { $set: { role: "counsellor" } }
  ).exec();

  const invalidClaim = await emitAck(blackSocket, "chess:draw-claim", {
    matchId,
    claimType: "threefold_repetition"
  });
  assert.equal(invalidClaim.ok, false);
  assert.equal(invalidClaim.error, "draw_not_claimable");

  whiteSocket.disconnect();
  const recoveredSocket = createAuthenticatedSocket(url, whiteLogin);
  sockets.push(recoveredSocket);
  const recoveredState = once(recoveredSocket, "chess:match:state");
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Reconnected socket timed out.")), 5000);
    recoveredSocket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    recoveredSocket.once("connect_error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  assert.equal((await recoveredState).match.id, matchId);

  const drawNotice = once(recoveredSocket, "chess:draw-offer:updated");
  const offer = await emitAck(blackSocket, "chess:draw-offer:create", { matchId });
  assert.equal(offer.ok, true);
  assert.equal((await drawNotice).match.drawOffer.offeredByUserId, black.id);
  const completed = await emitAck(recoveredSocket, "chess:draw-offer:response", {
    matchId,
    action: "accept"
  });
  assert.equal(completed.ok, true);
  assert.equal(completed.match.status, "draw");

  const outsiderAction = await emitAck(outsiderSocket, "chess:draw-offer:create", { matchId });
  assert.equal(outsiderAction.ok, false);
  assert.equal(outsiderAction.error, "match_not_found");
  await context.database.models.User.updateOne(
    { _id: outsider.id },
    { $set: { emailVerifiedAt: null } }
  ).exec();
  const unverifiedPlayerAction = await emitAck(outsiderSocket, "chess:matchmaking:join");
  assert.equal(unverifiedPlayerAction.ok, false);
  assert.equal(unverifiedPlayerAction.error, "unauthorized");
});

test("game Socket.IO rate limits are shared across connections for the same account", async t => {
  const context = await createTestContext();
  const player = await insertUser(context.database, {
    email: "chess-socket-rate-player@example.test"
  });
  const login = await createSignedInAgent(context, player);
  const server = http.createServer(context.app);
  const io = createRealtimeServer(server, {
    database: context.database,
    env: context.env
  });
  context.app.set("io", io);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    await new Promise(resolve => io.close(resolve));
    await context.close();
  });
  const first = await connectSocket(url, login);
  sockets.push(first);
  const second = await connectSocket(url, login);
  sockets.push(second);

  const requests = Array.from({ length: 30 }, (_, index) =>
    emitAck(index % 2 ? first : second, "chess:matchmaking:leave", { unexpected: true })
  );
  const allowed = await Promise.all(requests);
  assert.ok(allowed.every(result => result.error === "invalid_request"));
  const limited = await emitAck(first, "chess:matchmaking:leave", { unexpected: true });
  assert.equal(limited.error, "rate_limited");
});
