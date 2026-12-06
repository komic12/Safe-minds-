const express = require("express");
const { randomUUID } = require("node:crypto");
const { AppError } = require("../utils/errors");

function createBootstrapAdminRouter({ database, env }) {
  const router = express.Router();
  const { User, AdminRoleAudit, SystemRoleBootstrap } = database.models;

  router.post("/bootstrap-first-admin", async (request, response) => {
    if (request.auth.email.toLowerCase() !== env.INITIAL_ADMIN_EMAIL.toLowerCase()) {
      throw new AppError(403, "forbidden", "This account is not authorized for the initial setup.");
    }

    try {
      await database.withTransaction(async session => {
        const current = await User.findOne({
          _id: request.auth.userId,
          emailLower: env.INITIAL_ADMIN_EMAIL.toLowerCase(),
          disabledAt: null,
          emailVerifiedAt: { $ne: null }
        }).session(session).lean().exec();
        if (!current) {
          throw new AppError(403, "forbidden", "Verify the designated admin account first.");
        }

        const existingBootstrap = await SystemRoleBootstrap.findById("singleton")
          .select("_id")
          .session(session)
          .lean()
          .exec();
        const adminCount = await User.countDocuments({
          role: "admin",
          disabledAt: null
        }).session(session).exec();
        if (existingBootstrap || adminCount !== 0) {
          throw new AppError(
            409,
            "bootstrap_unavailable",
            "Initial administrator setup is already complete."
          );
        }

        const now = new Date();
        await SystemRoleBootstrap.create([{
          _id: "singleton",
          userId: request.auth.userId,
          status: "complete",
          createdAt: now,
          completedAt: now,
          roleRevision: 0
        }], { session });
        await User.updateOne(
          { _id: request.auth.userId },
          {
            $set: {
              role: "admin",
              counsellorVerified: false,
              updatedAt: now
            }
          },
          { session, runValidators: true }
        ).exec();
        if (current.role !== "admin") {
          await AdminRoleAudit.create([{
            _id: randomUUID(),
            actorUserId: request.auth.userId,
            targetUserId: request.auth.userId,
            previousRole: current.role,
            newRole: "admin",
            createdAt: now
          }], { session });
        }
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(
          409,
          "bootstrap_unavailable",
          "Initial administrator setup is already complete."
        );
      }
      throw error;
    }

    const io = request.app.get("io");
    if (io) io.to(`user:${request.auth.userId}`).emit("auth:role-changed");
    response.json({ bootstrapped: true, role: "admin" });
  });

  return router;
}

module.exports = { createBootstrapAdminRouter };
