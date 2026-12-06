const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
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

function joinGroup(socket, groupId) {
  return new Promise(resolve => {
    socket.emit("group:join", { groupId }, resolve);
  });
}

function createGroup(login, input) {
  return login.agent.post("/api/groups")
    .set("X-CSRF-Token", login.csrfToken)
    .send(input);
}

test("private group rooms require current membership and deliver updates only to members", async t => {
  const context = await createTestContext();
  const sockets = [];
  let io;
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    if (io) await new Promise(resolve => io.close(resolve));
    await context.close();
  });
  const owner = await insertUser(context.database, {
    email: "realtime-group-owner@example.test",
    displayName: "Realtime Owner"
  });
  const member = await insertUser(context.database, {
    email: "realtime-group-member@example.test",
    displayName: "Realtime Member",
    role: "counsellor"
  });
  const outsider = await insertUser(context.database, {
    email: "realtime-group-outsider@example.test",
    displayName: "Realtime Outsider"
  });
  const admin = await insertUser(context.database, {
    email: "realtime-group-admin@example.test",
    displayName: "Realtime Admin",
    role: "admin"
  });
  const ownerLogin = await createSignedInAgent(context, owner);
  const memberLogin = await createSignedInAgent(context, member);
  const outsiderLogin = await createSignedInAgent(context, outsider);
  const adminLogin = await createSignedInAgent(context, admin);
  const created = await createGroup(ownerLogin, {
    name: "Realtime Private Circle",
    description: "A private group used to test realtime authorization.",
    category: "Support",
    rules: "",
    visibility: "private",
    joinPolicy: "approval"
  });
  const groupId = created.body.group.id;
  const invitation = await ownerLogin.agent.post(`/api/groups/${groupId}/invitations`)
    .set("X-CSRF-Token", ownerLogin.csrfToken)
    .send({ userId: member.id });
  assert.equal(invitation.status, 201);
  const accepted = await memberLogin.agent.patch(
    `/api/groups/invitations/${invitation.body.invitation.id}`
  ).set("X-CSRF-Token", memberLogin.csrfToken).send({ action: "accept" });
  assert.equal(accepted.status, 200);

  const server = http.createServer(context.app);
  io = createRealtimeServer(server, { database: context.database, env: context.env });
  context.app.set("io", io);
  server.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const cookieValue = login => login.response.headers["set-cookie"]
    .find(cookie => cookie.startsWith("sm_access="))
    .split(";")[0];
  const ownerSocket = await connect(url, cookieValue(ownerLogin));
  const memberSocket = await connect(url, cookieValue(memberLogin));
  const outsiderSocket = await connect(url, cookieValue(outsiderLogin));
  const adminSocket = await connect(url, cookieValue(adminLogin));
  sockets.push(ownerSocket, memberSocket, outsiderSocket, adminSocket);
  assert.deepEqual(await joinGroup(ownerSocket, groupId), { ok: true });
  assert.deepEqual(await joinGroup(memberSocket, groupId), { ok: true });
  assert.deepEqual(await joinGroup(outsiderSocket, groupId), {
    ok: false,
    error: "group_unavailable"
  });
  assert.deepEqual(await joinGroup(adminSocket, groupId), {
    ok: false,
    error: "group_unavailable"
  });

  const ownerEvent = new Promise(resolve => {
    ownerSocket.once("groups:discussion:new", resolve);
  });
  let outsiderReceived = false;
  outsiderSocket.once("groups:discussion:new", () => {
    outsiderReceived = true;
  });
  const discussion = await memberLogin.agent.post(`/api/groups/${groupId}/discussions`)
    .set("X-CSRF-Token", memberLogin.csrfToken)
    .send({ body: "An update for private members." });
  assert.equal(discussion.status, 201);
  const delivered = await ownerEvent;
  assert.equal(delivered.discussion.id, discussion.body.discussion.id);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(outsiderReceived, false);

  const removed = await ownerLogin.agent.patch(
    `/api/groups/${groupId}/members/${member.id}`
  ).set("X-CSRF-Token", ownerLogin.csrfToken).send({ action: "remove" });
  assert.equal(removed.status, 200);
  assert.deepEqual(await joinGroup(memberSocket, groupId), {
    ok: false,
    error: "group_unavailable"
  });
});

