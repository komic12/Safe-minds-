require("dotenv").config();

const { loadEnv } = require("../src/config/env");
const { connectDatabase, ensureDatabaseReady } = require("../src/config/database");

async function migrate() {
  const env = loadEnv();
  const database = await connectDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);

  try {
    await database.ping();
    await ensureDatabaseReady(database.models);
    console.log(JSON.stringify({ level: "info", event: "mongoose_models_ready", version: 1 }));
  } finally {
    await database.close();
  }
}

migrate().catch(error => {
  console.error(JSON.stringify({
    level: "error",
    event: "schema_migration_failed",
    code: error.code || error.name || "unknown"
  }));
  process.exitCode = 1;
});
