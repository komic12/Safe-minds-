const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");

after(stopTestMongo);

test("chat invitations, accepted conversations and private messages are enforced", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const sender = await insertUser(context.database, {
    email: "sender@example.test",
    displayName: "Sender"
  });
  const recipient = await insertUser(context.database, {
    email: "recipient@example.test",
    displayName: "Recipient"
  });
  const outsider = await insertUser(context.database, {
    email: "outsider@example.test",
    displayName: "Outsider"
  });
  const { agent: senderAgent, csrfToken: senderCsrf } = await createSignedInAgent(context, sender);
  const { agent: recipientAgent, csrfToken: recipientCsrf } = await createSignedInAgent(context, recipient);
  const { agent: outsiderAgent, csrfToken: outsiderCsrf } = await createSignedInAgent(context, outsider);

  const invitation = await senderAgent.post("/api/invitations")
    .set("X-CSRF-Token", senderCsrf)
    .send({ targetUserId: recipient.id, relationship: "friend" });
  assert.equal(invitation.status, 201);

  const incoming = await recipientAgent.get("/api/invitations");
  assert.equal(incoming.status, 200);
  assert.equal(incoming.body.invitations.length, 1);
  assert.equal(incoming.body.invitations[0].fromName, sender.displayName);
  const invitationNotifications = await recipientAgent.get("/api/notifications");
  assert.equal(invitationNotifications.body.notifications[0].type, "chat_invitation");

  const duplicate = await senderAgent.post("/api/invitations")
    .set("X-CSRF-Token", senderCsrf)
    .send({ targetUserId: recipient.id, relationship: "friend" });
  assert.equal(duplicate.status, 409);

  const accepted = await recipientAgent
    .post(`/api/invitations/${invitation.body.invitation.id}/accept`)
    .set("X-CSRF-Token", recipientCsrf)
    .send({});
  assert.equal(accepted.status, 200);
  const conversationId = accepted.body.conversationId;

  const senderConversations = await senderAgent.get("/api/conversations");
  const recipientConversations = await recipientAgent.get("/api/conversations");
  assert.equal(senderConversations.body.conversations.length, 1);
  assert.equal(recipientConversations.body.conversations.length, 1);
  assert.equal(senderConversations.body.conversations[0].id, conversationId);
  assert.equal(senderConversations.body.conversations[0].lastMessage, null);

  const sent = await senderAgent.post(`/api/conversations/${conversationId}/messages`)
    .set("X-CSRF-Token", senderCsrf)
    .send({ text: "Hello safely." });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.message.senderUserId, sender.id);
  const updatedConversations = await senderAgent.get("/api/conversations");
  assert.deepEqual(updatedConversations.body.conversations[0].lastMessage, {
    text: "Hello safely.",
    createdAt: sent.body.message.createdAt
  });
  const outsiderConversations = await outsiderAgent.get("/api/conversations");
  assert.deepEqual(outsiderConversations.body.conversations, []);
  const recipientNotifications = await recipientAgent.get("/api/notifications");
  const messageNotification = recipientNotifications.body.notifications.find(
    notification => notification.type === "chat_message"
  );
  assert.ok(messageNotification);

  const privateNotification = await outsiderAgent.patch(
    `/api/notifications/${messageNotification.id}/read`
  ).set("X-CSRF-Token", outsiderCsrf).send({});
  assert.equal(privateNotification.status, 404);
  const markedRead = await recipientAgent.patch(
    `/api/notifications/${messageNotification.id}/read`
  ).set("X-CSRF-Token", recipientCsrf).send({});
  assert.equal(markedRead.status, 200);

  const history = await recipientAgent.get(
    `/api/conversations/${conversationId}/messages`
  );
  assert.equal(history.status, 200);
  assert.equal(history.body.messages.length, 1);
  assert.equal(history.body.messages[0].text, "Hello safely.");

  const unauthorizedRead = await outsiderAgent.get(
    `/api/conversations/${conversationId}/messages`
  );
  assert.equal(unauthorizedRead.status, 404);
  const unauthorizedSend = await outsiderAgent
    .post(`/api/conversations/${conversationId}/messages`)
    .set("X-CSRF-Token", outsiderCsrf)
    .send({ text: "Not allowed" });
  assert.equal(unauthorizedSend.status, 404);

  const invalidMessage = await senderAgent
    .post(`/api/conversations/${conversationId}/messages`)
    .set("X-CSRF-Token", senderCsrf)
    .send({ text: "  " });
  assert.equal(invalidMessage.status, 400);
});
