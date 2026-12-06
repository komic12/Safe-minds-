const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { io: connectSocket } = require("socket.io-client");
const { createRealtimeServer } = require("../src/realtime");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");

after(stopTestMongo);

function connect(url, cookieHeader) {
  return new Promise((resolve, reject) => {
    const socket = connectSocket(url, {
      extraHeaders: { Cookie: cookieHeader },
      timeout: 5000
    });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

function joinConversation(socket, conversationId) {
  return new Promise(resolve => {
    socket.emit("conversation:join", { conversationId }, resolve);
  });
}

test("Socket.IO typing presence requires an authenticated conversation member", async t => {
  const context = await createTestContext();
  const sender = await insertUser(context.database, { email: "typing-sender@example.test" });
  const recipient = await insertUser(context.database, { email: "typing-recipient@example.test" });
  const outsider = await insertUser(context.database, { email: "typing-outsider@example.test" });
  const senderLogin = await createSignedInAgent(context, sender);
  const recipientLogin = await createSignedInAgent(context, recipient);
  const outsiderLogin = await createSignedInAgent(context, outsider);
  const invitationId = randomUUID();
  const conversationId = randomUUID();

  const now = new Date();
  await context.database.models.ChatInvitation.create({
    _id: invitationId,
    fromUserId: sender.id,
    toUserId: recipient.id,
    fromDisplayName: sender.displayName,
    fromCounsellorVerified: false,
    relationship: "friend",
    status: "accepted",
    createdAt: now,
    acceptedAt: now
  });
  await context.database.models.Conversation.create({
    _id: conversationId,
    invitationId,
    relationship: "friend",
    createdAt: now,
    lastMessageAt: null
  });
  await context.database.models.ConversationParticipant.create([
    {
      _id: `${conversationId}:${sender.id}`,
      conversationId,
      userId: sender.id,
      displayNameSnapshot: sender.displayName,
      counsellorVerifiedSnapshot: false,
      joinedAt: now
    },
    {
      _id: `${conversationId}:${recipient.id}`,
      conversationId,
      userId: recipient.id,
      displayNameSnapshot: recipient.displayName,
      counsellorVerifiedSnapshot: false,
      joinedAt: now
    }
  ]);

  const server = http.createServer(context.app);
  const io = createRealtimeServer(server, { database: context.database, env: context.env });
  context.app.set("io", io);
  server.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const cookieValue = login => login.response.headers["set-cookie"]
    .find(cookie => cookie.startsWith("sm_access="))
    .split(";")[0];
  const sockets = [];

  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    await new Promise(resolve => io.close(resolve));
    await context.close();
  });

  const senderSocket = await connect(url, cookieValue(senderLogin));
  const recipientSocket = await connect(url, cookieValue(recipientLogin));
  const outsiderSocket = await connect(url, cookieValue(outsiderLogin));
  sockets.push(senderSocket, recipientSocket, outsiderSocket);

  assert.deepEqual(await joinConversation(senderSocket, conversationId), { ok: true });
  assert.deepEqual(await joinConversation(recipientSocket, conversationId), { ok: true });
  assert.deepEqual(await joinConversation(outsiderSocket, conversationId), {
    ok: false,
    error: "conversation_unavailable"
  });

  const typingChanged = new Promise(resolve => {
    recipientSocket.once("typing:changed", resolve);
  });
  senderSocket.emit("typing:start", { conversationId });
  const typing = await typingChanged;
  assert.equal(typing.userId, sender.id);
  assert.equal(typing.isTyping, true);

  const disconnected = new Promise(resolve => {
    senderSocket.once("disconnect", resolve);
  });
  const logout = await senderLogin.agent.post("/api/auth/logout")
    .set("X-CSRF-Token", senderLogin.csrfToken)
    .send({});
  assert.equal(logout.status, 204);
  assert.equal(await disconnected, "io server disconnect");
  assert.equal(recipientSocket.connected, true);
});
