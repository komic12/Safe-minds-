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

test("the designated verified account can bootstrap admin once", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const initialAdmin = await insertUser(context.database, {
    email: "komic102@gmail.com",
    displayName: "Initial Admin"
  });
  const ordinary = await insertUser(context.database, {
    email: "ordinary@example.test",
    displayName: "Ordinary Member"
  });
  const { agent: ordinaryAgent, csrfToken: ordinaryCsrf } =
    await createSignedInAgent(context, ordinary);
  const unauthorized = await ordinaryAgent.post("/api/admin/bootstrap-first-admin")
    .set("X-CSRF-Token", ordinaryCsrf)
    .send({});
  assert.equal(unauthorized.status, 403);

  const { agent, csrfToken, response: login } = await createSignedInAgent(context, initialAdmin);
  assert.equal(login.status, 200);

  const bootstrap = await agent.post("/api/admin/bootstrap-first-admin")
    .set("X-CSRF-Token", csrfToken)
    .send({});
  assert.equal(bootstrap.status, 200);
  assert.deepEqual(bootstrap.body, { bootstrapped: true, role: "admin" });

  const updated = await context.database.models.User.findById(initialAdmin.id)
    .select("role counsellorVerified")
    .lean()
    .exec();
  assert.equal(updated.role, "admin");
  assert.equal(updated.counsellorVerified, false);

  const repeated = await agent.post("/api/admin/bootstrap-first-admin")
    .set("X-CSRF-Token", csrfToken)
    .send({});
  assert.equal(repeated.status, 409);
});

test("admins can assign counsellor roles, but cannot remove the last admin", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const admin = await insertUser(context.database, {
    email: "admin@example.test",
    displayName: "Platform Admin",
    role: "admin"
  });
  const target = await insertUser(context.database, {
    email: "counsellor@example.test",
    displayName: "New Counsellor"
  });
  const { agent, csrfToken, response: login } = await createSignedInAgent(context, admin);
  assert.equal(login.status, 200);
  const userList = await agent.get("/api/admin/users");
  assert.equal(userList.status, 200);
  assert.equal(userList.body.totals.registeredUsers, 2);

  const assignment = await agent.patch(`/api/admin/users/${target.id}/role`)
    .set("X-CSRF-Token", csrfToken)
    .send({ role: "counsellor" });
  assert.equal(assignment.status, 200);
  assert.equal(assignment.body.user.role, "counsellor");
  assert.equal(assignment.body.user.counsellorVerified, true);
  const { agent: targetAgent } = await createSignedInAgent(context, target);
  const roleNotifications = await targetAgent.get("/api/notifications");
  assert.equal(roleNotifications.body.notifications[0].type, "role_changed");

  const audit = await context.database.models.AdminRoleAudit.find({ targetUserId: target.id })
    .lean()
    .exec();
  assert.equal(audit.length, 1);
  assert.equal(audit[0].previousRole, "student");
  assert.equal(audit[0].newRole, "counsellor");

  const demotion = await agent.patch(`/api/admin/users/${admin.id}/role`)
    .set("X-CSRF-Token", csrfToken)
    .send({ role: "student" });
  assert.equal(demotion.status, 409);
  assert.equal(demotion.body.error.code, "last_admin");
});

test("unverified accounts cannot receive a privileged role", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const admin = await insertUser(context.database, {
    email: "admin@example.test",
    role: "admin"
  });
  const target = await insertUser(context.database, {
    email: "unverified@example.test",
    emailVerified: false
  });
  const { agent, csrfToken } = await createSignedInAgent(context, admin);

  const response = await agent.patch(`/api/admin/users/${target.id}/role`)
    .set("X-CSRF-Token", csrfToken)
    .send({ role: "counsellor" });
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, "email_not_verified");
});
