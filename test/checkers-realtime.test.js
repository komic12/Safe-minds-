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

function createAuthenticatedSocket(url, login) {
  const cookies = login?.response.headers["set-cookie"] || [];
  const cookieHeader = cookies.map(value => value.split(";")[0]).join("; ");
  return createSocket(url, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: cookieHeader ? { Cookie: cookieHeader } : {}
  });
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

test("authenticated Checkers socket commands enforce match membership and move validation", async t => {
  const context = await createTestContext();
  const red = await insertUser(context.database, {
    email: "checkers-socket-red@example.test"
  });
  const black = await insertUser(context.database, {
    email: "checkers-socket-black@example.test"
  });
  const outsider = await insertUser(context.database, {
    email: "checkers-socket-outsider@example.test"
  });
  const redLogin = await createSignedInAgent(context, red);
  const blackLogin = await createSignedInAgent(context, black);
  const outsiderLogin = await createSignedInAgent(context, outsider);
  const challenge = await post(redLogin, "/api/games/challenges", {
    opponentUserId: black.id
  });
  assert.equal(challenge.status, 201);
  const accepted = await blackLogin.agent.patch(
    `/api/games/challenges/${challenge.body.challenge.id}`
  ).set("X-CSRF-Token", blackLogin.csrfToken).send({ action: "accept" });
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
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    await new Promise(resolve => io.close(resolve));
    await context.close();
  });

  const redSocket = await connectSocket(url, redLogin);
  sockets.push(redSocket);
  const blackSocket = await connectSocket(url, blackLogin);
  sockets.push(blackSocket);
  const outsiderSocket = await connectSocket(url, outsiderLogin);
  sockets.push(outsiderSocket);
  const anonymousSocket = createSocket(url, {
    transports: ["websocket"],
    reconnection: false
  });
  sockets.push(anonymousSocket);
  const authError = await new Promise(resolve => {
    anonymousSocket.once("connect_error", resolve);
  });
  assert.equal(authError.message, "unauthorized");

  const outsiderJoin = await emitAck(outsiderSocket, "checkers:match:join", { matchId });
  assert.equal(outsiderJoin.ok, false);
  assert.equal(outsiderJoin.error, "match_not_found");

  const redJoin = await emitAck(redSocket, "checkers:match:join", { matchId });
  assert.equal(redJoin.ok, true);
  assert.equal(redJoin.match.id, matchId);
  const blackJoin = await emitAck(blackSocket, "checkers:match:join", { matchId });
  assert.equal(blackJoin.ok, true);
  let outsiderReceivedMove = false;
  const redReceivedMove = once(redSocket, "checkers:move");
  const blackReceivedMove = once(blackSocket, "checkers:move");
  outsiderSocket.once("checkers:move", () => {
    outsiderReceivedMove = true;
  });
  const illegalMove = await emitAck(outsiderSocket, "checkers:move", {
    matchId,
    from: { row: 5, col: 0 },
    to: { row: 4, col: 1 }
  });
  assert.equal(illegalMove.ok, false);
  assert.equal(illegalMove.error, "match_not_found");

  const validMove = await emitAck(redSocket, "checkers:move", {
    matchId,
    from: { row: 5, col: 0 },
    to: { row: 4, col: 1 }
  });
  assert.equal(validMove.ok, true);
  assert.equal(validMove.match.currentTurn, "black");
  assert.equal((await redReceivedMove).match.currentTurn, "black");
  assert.equal((await blackReceivedMove).match.currentTurn, "black");
  assert.equal(outsiderReceivedMove, false);

  const outOfTurn = await emitAck(redSocket, "checkers:move", {
    matchId,
    from: { row: 5, col: 2 },
    to: { row: 4, col: 3 }
  });
  assert.equal(outOfTurn.ok, false);
  assert.equal(outOfTurn.error, "not_your_turn");

  redSocket.disconnect();
  const recoveredSocket = createAuthenticatedSocket(url, redLogin);
  sockets.push(recoveredSocket);
  const recoveredState = once(recoveredSocket, "checkers:match:state");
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
  const state = await recoveredState;
  assert.equal(state.match.id, matchId);
  assert.equal(state.match.currentTurn, "black");
});
