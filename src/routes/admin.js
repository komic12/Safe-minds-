const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

const roleSchema = z.object({
  role: z.enum(["student", "counsellor", "admin"])
}).strict();

function createAdminRouter({ database }) {
  const router = express.Router();
  const { User, AdminRoleAudit, SystemRoleBootstrap, Notification } = database.models;

  router.get("/users", async (request, response) => {
    const [records, registeredUsers, verifiedCounsellors] = await Promise.all([
      User.find({ disabledAt: null })
        .select("displayName role counsellorVerified emailVerifiedAt createdAt")
        .sort({ createdAt: -1 })
        .limit(500)
        .lean()
        .exec(),
      User.countDocuments({ disabledAt: null }).exec(),
      User.countDocuments({
        role: "counsellor",
        counsellorVerified: true,
        disabledAt: null
      }).exec()
    ]);

    response.json({
      users: records.map(user => ({
        id: user._id,
        displayName: user.displayName,
        role: user.role,
        counsellorVerified: user.counsellorVerified,
        emailVerified: Boolean(user.emailVerifiedAt),
        createdAt: user.createdAt
      })),
      totals: { registeredUsers, verifiedCounsellors }
    });
  });

  router.patch("/users/:userId/role", async (request, response) => {
    const userId = z.string().uuid().safeParse(request.params.userId);
    const input = roleSchema.safeParse(request.body);
    if (!userId.success || !input.success) {
      throw new AppError(400, "invalid_request", "Choose a valid user and role.");
    }

    let updatedUser;
    let roleChanged = false;
    await database.withTransaction(async session => {
      const state = await SystemRoleBootstrap.findOneAndUpdate(
        { _id: "singleton", status: "complete" },
        { $inc: { roleRevision: 1 } },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!state) {
        throw new AppError(409, "bootstrap_unavailable", "Administrator setup is not complete.");
      }

      const user = await User.findOne(
        { _id: userId.data, disabledAt: null },
      ).session(session).lean().exec();
      if (!user) {
        throw new AppError(404, "user_not_found", "That account could not be found.");
      }

      const nextRole = input.data.role;
      if (nextRole !== "student" && !user.emailVerifiedAt) {
        throw new AppError(
          409,
          "email_not_verified",
          "Verify this user's email before assigning a privileged role."
        );
      }

      if (user.role === nextRole) {
        updatedUser = {
          id: user._id,
          displayName: user.displayName,
          role: user.role,
          counsellorVerified: user.counsellorVerified,
          emailVerified: Boolean(user.emailVerifiedAt)
        };
        return;
      }

      if (user.role === "admin" && nextRole !== "admin") {
        const adminCount = await User.countDocuments({
          role: "admin",
          disabledAt: null
        }).session(session).exec();
        if (adminCount <= 1) {
          throw new AppError(
            409,
            "last_admin",
            "The last administrator cannot be removed."
          );
        }
      }

      const now = new Date();
      const updated = await User.findOneAndUpdate(
        { _id: userId.data, disabledAt: null },
        {
          $set: {
            role: nextRole,
            counsellorVerified: nextRole === "counsellor",
            updatedAt: now
          }
        },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      await AdminRoleAudit.create([{
        _id: randomUUID(),
        actorUserId: request.auth.userId,
        targetUserId: userId.data,
        previousRole: user.role,
        newRole: nextRole,
        createdAt: now
      }], { session });
      await Notification.create([{
        _id: randomUUID(),
        userId: userId.data,
        type: "role_changed",
        title: "Account role updated",
        body: `An administrator changed your role to ${nextRole}.`,
        resourceType: "account",
        resourceId: userId.data,
        createdAt: now,
        readAt: null
      }], { session });
      roleChanged = true;
      updatedUser = {
        id: updated._id,
        displayName: updated.displayName,
        role: updated.role,
        counsellorVerified: updated.counsellorVerified,
        emailVerified: Boolean(updated.emailVerifiedAt)
      };
    });

    const io = request.app.get("io");
    if (io && roleChanged) {
      io.to(`user:${userId.data}`).emit("auth:role-changed");
      io.to(`user:${userId.data}`).emit("conversations:changed");
      io.to(`user:${userId.data}`).emit("notifications:changed");
    }
    response.json({ user: updatedUser });
  });

  return router;
}

module.exports = { createAdminRouter };
