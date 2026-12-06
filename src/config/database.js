const mongoose = require("mongoose");
const { createModels } = require("../models");

async function connectDatabase(uri, databaseName) {
  if (!uri || !databaseName) {
    throw new Error("MONGODB_URI and MONGODB_DB_NAME are required.");
  }

  const connection = mongoose.createConnection(uri, {
    dbName: databaseName,
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    retryWrites: true,
    w: "majority",
    autoIndex: false
  });
  await connection.asPromise();

  return {
    connection,
    models: createModels(connection),
    async ping() {
      await connection.db.command({ ping: 1 });
    },
    async close() {
      await connection.close();
    },
    async withTransaction(operation) {
      const session = await connection.startSession();
      try {
        return await session.withTransaction(
          () => operation(session),
          {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
            readPreference: "primary"
          }
        );
      } finally {
        await session.endSession();
      }
    }
  };
}

async function ensureDatabaseReady(models) {
  for (const model of Object.values(models)) {
    try {
      await model.createCollection();
    } catch (error) {
      if (error.code !== 48) throw error;
    }
    await model.createIndexes();
  }
}

module.exports = { connectDatabase, ensureDatabaseReady };
