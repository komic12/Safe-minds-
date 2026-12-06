const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

const roleSchema = z.object({
  role: z.enum(["student", "counsellor", "admin"])
}).strict();
const reportStatusSchema = z.enum(["all", "pending", "under_review", "resolved", "rejected"]);
const reportUpdateSchema = z.object({
  status: z.enum(["under_review", "resolved", "rejected"]),
  contentAction: z.enum(["keep", "hide", "remove", "restore"]).default("keep"),
  note: z.string().trim().max(1000).default("")
}).strict();

function createAdminRouter({ database }) {
  const router = express.Router();
  const {
    User,
    AdminRoleAudit,
    SystemRoleBootstrap,
    Notification,
    CommunityPost,
    CommunityComment,
    CommunityReport,
    ModerationAction
  } = database.models;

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

  router.get("/community/reports", async (request, response) => {
    const parsedStatus = reportStatusSchema.safeParse(request.query.status ?? "pending");
    if (!parsedStatus.success) {
      throw new AppError(400, "invalid_report_status", "Choose a valid moderation status.");
    }
    const filter = parsedStatus.data === "all" ? {} : { status: parsedStatus.data };
    const [reports, total] = await Promise.all([
      CommunityReport.find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(100)
        .lean()
        .exec(),
      CommunityReport.countDocuments(filter).exec()
    ]);
    const postIds = reports.filter(report => report.targetType === "post")
      .map(report => report.targetId);
    const commentIds = reports.filter(report => report.targetType === "comment")
      .map(report => report.targetId);
    const [posts, comments] = await Promise.all([
      postIds.length
        ? CommunityPost.find({ _id: { $in: postIds } })
          .select("authorDisplayName body status deletedAt")
          .lean()
          .exec()
        : [],
      commentIds.length
        ? CommunityComment.find({ _id: { $in: commentIds } })
          .select("authorDisplayName body status deletedAt")
          .lean()
          .exec()
        : []
    ]);
    const targets = new Map([
      ...posts.map(post => [post._id, post]),
      ...comments.map(comment => [comment._id, comment])
    ]);
    response.json({
      total,
      reports: reports.map(report => {
        const target = targets.get(report.targetId);
        return {
          id: report._id,
          targetType: report.targetType,
          targetId: report.targetId,
          targetAuthor: target?.authorDisplayName || "Unavailable content",
          targetPreview: target?.body || "",
          targetStatus: target?.status || "unavailable",
          targetIsDeleted: Boolean(target?.deletedAt),
          reason: report.reason,
          details: report.details,
          status: report.status,
          resolutionNote: report.resolutionNote,
          createdAt: report.createdAt
        };
      })
    });
  });

  router.patch("/community/reports/:reportId", async (request, response) => {
    const reportId = z.string().uuid().safeParse(request.params.reportId);
    const input = reportUpdateSchema.safeParse(request.body);
    if (!reportId.success || !input.success) {
      throw new AppError(400, "invalid_report_update", "The report update is invalid.");
    }

    let updatedReport;
    let communityChanged = false;
    await database.withTransaction(async session => {
      const report = await CommunityReport.findById(reportId.data)
        .session(session)
        .lean()
        .exec();
      if (!report) {
        throw new AppError(404, "report_not_found", "This report is unavailable.");
      }

      const nextStatus = input.data.status;
      const isTerminal = ["resolved", "rejected"].includes(report.status);
      if (isTerminal && nextStatus !== report.status) {
        throw new AppError(409, "report_closed", "A closed report cannot be reopened.");
      }

      const now = new Date();
      if (input.data.contentAction !== "keep") {
        const model = report.targetType === "post" ? CommunityPost : CommunityComment;
        const target = await model.findOne({
          _id: report.targetId,
          deletedAt: null
        }).session(session).lean().exec();
        if (!target) {
          throw new AppError(404, "content_not_found", "The reported content is unavailable.");
        }

        const nextContentStatus = {
          hide: "hidden",
          remove: "removed",
          restore: "published"
        }[input.data.contentAction];
        if (
          input.data.contentAction === "restore" &&
          !["hidden", "removed"].includes(target.status)
        ) {
          throw new AppError(409, "content_not_hidden", "Only moderated content can be restored.");
        }
        await model.updateOne(
          { _id: report.targetId, deletedAt: null },
          { $set: { status: nextContentStatus, updatedAt: now } },
          { session, runValidators: true }
        ).exec();
        const action = {
          hide: "hidden",
          remove: "removed",
          restore: "restored"
        }[input.data.contentAction];
        await ModerationAction.create([{
          _id: randomUUID(),
          reportId: report._id,
          actorUserId: request.auth.userId,
          targetType: report.targetType,
          targetId: report.targetId,
          action,
          note: input.data.note,
          createdAt: now
        }], { session });
        communityChanged = true;
      }

      if (report.status !== nextStatus) {
        await ModerationAction.create([{
          _id: randomUUID(),
          reportId: report._id,
          actorUserId: request.auth.userId,
          targetType: report.targetType,
          targetId: report.targetId,
          action: nextStatus,
          note: input.data.note,
          createdAt: now
        }], { session });
      }

      updatedReport = await CommunityReport.findOneAndUpdate(
        { _id: report._id },
        {
          $set: {
            status: nextStatus,
            resolutionNote: input.data.note,
            reviewedByUserId: request.auth.userId,
            updatedAt: now,
            resolvedAt: ["resolved", "rejected"].includes(nextStatus)
              ? report.resolvedAt || now
              : null
          }
        },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
    });

    const io = request.app.get("io");
    if (io && communityChanged) io.to("community:feed").emit("community:changed");
    response.json({
      report: {
        id: updatedReport._id,
        status: updatedReport.status,
        resolutionNote: updatedReport.resolutionNote,
        resolvedAt: updatedReport.resolvedAt
      }
    });
  });

  return router;
}

module.exports = { createAdminRouter };
