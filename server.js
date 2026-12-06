require("dotenv").config();

const http = require("node:http");
const { loadEnv } = require("./src/config/env");
const { connectDatabase } = require("./src/config/database");
const { ensureDatabaseReady } = require("./src/config/database");
const { createApp } = require("./src/app");
const { createRealtimeServer } = require("./src/realtime");

async function start() {
  const env = loadEnv();
  const database = await connectDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);
  await database.ping();
  await ensureDatabaseReady(database.db);

  const app = createApp({ env, database });
  const server = http.createServer(app);
  const io = createRealtimeServer(server, { database, env });
  app.set("io", io);

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(JSON.stringify({
      level: "info",
      event: "server_started",
      port: env.PORT,
      nodeEnv: env.NODE_ENV
    }));
  });

  const shutdown = async signal => {
    console.log(JSON.stringify({ level: "info", event: "server_shutdown", signal }));
    await new Promise(resolve => io.close(resolve));
    await database.close();
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(error => {
  console.error(JSON.stringify({
    level: "fatal",
    event: "server_start_failed",
    code: error.code || error.name || "unknown"
  }));
  process.exitCode = 1;
});
