
require("dotenv").config();

const http = require("node:http");
const { loadEnv } = require("./src/config/env");
const { connectDatabase, ensureDatabaseReady } = require("./src/config/database");
const { createApp } = require("./src/app");
const { createRealtimeServer } = require("./src/realtime");

async function start() {
  console.log("[STARTUP] Loading environment...");

  const env = loadEnv();

  console.log("[STARTUP] Connecting to MongoDB...");

  const database = await connectDatabase(
    env.MONGODB_URI,
    env.MONGODB_DB_NAME
  );

  console.log("[STARTUP] Checking database connection...");

  await database.ping();

  console.log("[STARTUP] Preparing database models...");

  await ensureDatabaseReady(database.models);

  console.log("[STARTUP] Creating Express application...");

  const app = createApp({ env, database });

  const server = http.createServer(app);

  const io = createRealtimeServer(server, {
    database,
    env
  });

  app.set("io", io);

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(JSON.stringify({
      level: "info",
      event: "server_started",
      port: env.PORT,
      nodeEnv: env.NODE_ENV
    }));
  });

  const shutdown = async (signal) => {
    console.log(`[SHUTDOWN] Received ${signal}`);

    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });

    await io.close();
    await database.close();

    process.exit(0);
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(error => {
  console.error("\n========== SERVER START FAILURE ==========");
  console.error("Name:", error.name);
  console.error("Code:", error.code);
  console.error("Message:", error.message);
  console.error("Stack:", error.stack);
  console.error("===========================================\n");

  process.exit(1);
});
