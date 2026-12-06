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

test("health reports the isolated database connection", async t => {
  const context = await createTestContext();
  t.after(() => context.close());

  const response = await context.request.get("/api/health");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: "ok", database: "connected" });
});

test("registration creates a student, verifies email and supports login", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const agent = require("supertest").agent(context.app);
  const csrf = await agent.get("/api/auth/csrf");
  const registration = await agent.post("/api/auth/register")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({
      displayName: "A Student",
      email: "student@example.test",
      password: "student-test-password"
    });

  assert.equal(registration.status, 201);
  assert.equal(registration.body.user.role, "student");
  assert.equal(registration.body.user.emailVerified, false);
  assert.equal(context.mail.verification.length, 1);
  assert.equal(
    new URL(context.mail.verification[0].link).pathname,
    "/verify-email"
  );

  const firstToken = new URL(context.mail.verification[0].link).searchParams.get("token");
  const resend = await agent.post("/api/auth/verification/resend")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: "student@example.test" });
  assert.equal(resend.status, 200);
  const token = new URL(context.mail.verification[1].link).searchParams.get("token");
  const staleVerification = await agent.post("/api/auth/verify-email")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ token: firstToken });
  assert.equal(staleVerification.status, 400);
  const verification = await agent.post("/api/auth/verify-email")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ token });
  assert.equal(verification.status, 200);
  assert.equal(verification.body.verified, true);

  const login = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: "student@example.test", password: "student-test-password" });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, "student");
  assert.equal((await agent.get("/api/auth/me")).body.user.emailVerified, true);
});

test("password reset revokes sessions and logout ends the new session", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const user = await insertUser(context.database, { email: "reset@example.test" });
  const agent = require("supertest").agent(context.app);
  const csrf = await agent.get("/api/auth/csrf");
  const login = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email, password: user.password });
  assert.equal(login.status, 200);

  const firstReset = await agent.post("/api/auth/password-reset/request")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email });
  assert.equal(firstReset.status, 200);
  assert.equal(
    new URL(context.mail.passwordReset[0].link).pathname,
    "/forgot-password"
  );
  const staleToken = new URL(context.mail.passwordReset[0].link).searchParams.get("token");
  await agent.post("/api/auth/password-reset/request")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email });
  const token = new URL(context.mail.passwordReset[1].link).searchParams.get("token");
  const staleReset = await agent.post("/api/auth/password-reset/complete")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ token: staleToken, password: "new-reset-password" });
  assert.equal(staleReset.status, 400);
  const reset = await agent.post("/api/auth/password-reset/complete")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ token, password: "new-reset-password" });
  assert.equal(reset.status, 200);
  assert.equal((await agent.get("/api/auth/me")).status, 401);

  const oldPassword = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email, password: user.password });
  assert.equal(oldPassword.status, 401);
  const newPassword = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email, password: "new-reset-password" });
  assert.equal(newPassword.status, 200);

  const logout = await agent.post("/api/auth/logout")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({});
  assert.equal(logout.status, 204);
  assert.equal((await agent.get("/api/auth/me")).status, 401);
  const refreshAfterLogout = await agent.post("/api/auth/refresh")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({});
  assert.equal(refreshAfterLogout.status, 401);
  assert.equal((await agent.get("/api/conversations")).status, 401);
});

test("registration rejects passwords over bcrypt's byte limit", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const agent = require("supertest").agent(context.app);
  const csrf = await agent.get("/api/auth/csrf");
  const response = await agent.post("/api/auth/register")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({
      displayName: "Long Password",
      email: "long-password@example.test",
      password: "x".repeat(73)
    });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, "password_too_long");
});

test("login rejects invalid credentials without revealing account state", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const user = await insertUser(context.database, { email: "known@example.test" });
  const agent = require("supertest").agent(context.app);
  const csrf = await agent.get("/api/auth/csrf");

  const known = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email, password: "wrong-password" });
  const unknown = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: "missing@example.test", password: "wrong-password" });

  assert.equal(known.status, 401);
  assert.equal(known.body.error.code, unknown.body.error.code);
  assert.equal(known.body.error.message, unknown.body.error.message);
});

test("protected API checks database roles and rejects missing CSRF tokens", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const student = await insertUser(context.database);
  const { agent, response } = await createSignedInAgent(context, student);
  assert.equal(response.status, 200);

  const adminList = await agent.get("/api/admin/users");
  assert.equal(adminList.status, 403);
  const invalidCsrf = await agent.patch("/api/users/me")
    .send({ displayName: "Changed Name" });
  assert.equal(invalidCsrf.status, 403);
});

test("authenticated profile updates change only public profile fields", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const user = await insertUser(context.database, { displayName: "Original Name" });
  const { agent, csrfToken } = await createSignedInAgent(context, user);
  const response = await agent.patch("/api/users/me")
    .set("X-CSRF-Token", csrfToken)
    .send({ displayName: "Updated Name", role: "admin" });

  assert.equal(response.status, 400);
  const validUpdate = await agent.patch("/api/users/me")
    .set("X-CSRF-Token", csrfToken)
    .send({ displayName: "Updated Name" });
  assert.equal(validUpdate.status, 200);
  assert.equal(validUpdate.body.user.displayName, "Updated Name");
  assert.equal(validUpdate.body.user.role, "student");
});

test("profile search does not expose private email addresses", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const caller = await insertUser(context.database, { displayName: "Caller" });
  await insertUser(context.database, {
    email: "private-person@example.test",
    displayName: "Private Person"
  });
  const { agent } = await createSignedInAgent(context, caller);
  const response = await agent.get("/api/users/search?name=Pri");

  assert.equal(response.status, 200);
  assert.equal(response.body.members.length, 1);
  assert.equal(response.body.members[0].displayName, "Private Person");
  assert.equal("email" in response.body.members[0], false);
});
