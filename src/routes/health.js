const express = require("express");

function createHealthRouter(database) {
  const router = express.Router();

  router.get("/", async (request, response) => {
    try {
      await database.ping();
      response.json({ status: "ok", database: "connected" });
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        event: "health_database_check_failed",
        requestId: request.id,
        code: error.code || error.name || "unknown"
      }));
      response.status(503).json({
        status: "unavailable",
        database: "unavailable",
        requestId: request.id
      });
    }
  });

  return router;
}

module.exports = { createHealthRouter };
