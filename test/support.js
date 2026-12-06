const { randomUUID } = require("node:crypto");
const bcrypt = require("bcrypt");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { connectDatabase, ensureDatabaseReady } = require("../src/config/database");
const { createApp } = require("../src/app");
const { loadEnv } = require("../src/config/env");

let mongoServerPromise;

async function getMongoServer() {
  if (!mongoServerPromise) {
    mongoServerPromise = MongoMemoryReplSet.create({
      replSet: { count: 1 }
    });
  }
  return mongoServerPromise;
}

async function stopTestMongo() {
  if (!mongoServerPromise) return;
  const server = await mongoServerPromise;
  mongoServerPromise = null;
  await server.stop();
}

async function createTestContext() {
  const mongoServer = await getMongoServer();
  const database = await connectDatabase(
    mongoServer.getUri(),
    `test_${randomUUID().replace(/-/g, "")}`
  );
  await ensureDatabaseReady(database.models);
  const env = loadEnv({
    NODE_ENV: "test",
    JWT_SECRET: "test-secret-value-that-is-at-least-thirty-two-characters",
    CORS_ORIGINS: "http://localhost:3000,http://127.0.0.1:3000",
    PUBLIC_APP_URL: "http://localhost:3000"
  });
  const mail = { verification: [], passwordReset: [] };
  const mailer = {
    isConfigured: () => true,
    async sendVerification(to, link) {
      mail.verification.push({ to, link });
    },
    async sendPasswordReset(to, link) {
      mail.passwordReset.push({ to, link });
    }
  };
  const app = createApp({ env, database, mailer });
  return {
    app,
    env,
    mail,
    database,
    request: request(app),
    async close() {
      await database.connection.dropDatabase();
      await database.close();
    }
  };
}

async function insertUser(database, {
  id = randomUUID(),
  email = `${randomUUID()}@example.test`,
  displayName = "Test Member",
  password = "test-password-123",
  role = "student",
  counsellorVerified = role === "counsellor",
  emailVerified = true
} = {}) {
  const now = new Date();
  const user = {
    _id: id,
    email,
    emailLower: email.toLowerCase(),
    passwordHash: await bcrypt.hash(password, 4),
    passwordResetRequired: false,
    displayName,
    displayNameLower: displayName.toLowerCase(),
    inviteCode: randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase(),
    role,
    counsellorVerified,
    emailVerifiedAt: emailVerified ? now : null,
    createdAt: now,
    updatedAt: now,
    disabledAt: null,
    authVersion: 0
  };
  await new database.models.User(user).save();
  if (role === "admin") {
    const now = new Date();
    await new database.models.SystemRoleBootstrap({
      _id: "singleton",
      userId: id,
      status: "complete",
      createdAt: now,
      completedAt: now,
      roleRevision: 0
    }).save();
  }
  return { id, email, displayName, password, role };
}

async function createSignedInAgent(context, user) {
  const agent = request.agent(context.app);
  const csrf = await agent.get("/api/auth/csrf");
  const response = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ email: user.email, password: user.password });
  return { agent, response, csrfToken: csrf.body.csrfToken };
}

module.exports = {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
};
