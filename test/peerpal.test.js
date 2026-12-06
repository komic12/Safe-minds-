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

test("PeerPal requires authentication and validates message length", async t => {
  const context = await createTestContext();
  t.after(() => context.close());

  const unauthenticatedAgent = require("supertest").agent(context.app);
  const csrf = await unauthenticatedAgent.get("/api/auth/csrf");
  const unauthenticated = await unauthenticatedAgent
    .post("/api/peerpal/message")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ message: "Hello" });
  assert.equal(unauthenticated.status, 401);

  const user = await insertUser(context.database, { email: "peerpal@example.test" });
  const { agent, csrfToken } = await createSignedInAgent(context, user);

  const missing = await agent.post("/api/peerpal/message")
    .set("X-CSRF-Token", csrfToken)
    .send({ message: "   " });
  assert.equal(missing.status, 400);

  const tooLong = await agent.post("/api/peerpal/message")
    .set("X-CSRF-Token", csrfToken)
    .send({ message: "x".repeat(2001) });
  assert.equal(tooLong.status, 413);

  const unavailable = await agent.post("/api/peerpal/message")
    .set("X-CSRF-Token", csrfToken)
    .send({ message: "Help me manage stress." });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error.code, "peerpal_unavailable");
});
