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
const skillModerationListSchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "suspended", "all"]).default("pending"),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
}).strict();
const skillModerationUpdateSchema = z.object({
  action: z.enum(["approve", "reject", "suspend", "restore"]),
  reason: z.string().trim().min(1).max(1000)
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
    ModerationAction,
    SkillListing,
    SkillExchangeProposal,
    SkillModerationAction
  } = database.models;

  router.get("/skills", async (request, response) => {
    const parsed = skillModerationListSchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_skill_filter", "The skill moderation filter is invalid.");
    }

    const { status, page, limit } = parsed.data;
    const filter = { deletedAt: null };
    if (status !== "all") filter.moderationStatus = status;
    const [records, total] = await Promise.all([
      SkillListing.find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit + 1)
        .lean()
        .exec(),
      SkillListing.countDocuments(filter).exec()
    ]);
    const hasMore = records.length > limit;
    const selected = records.slice(0, limit);
    const owners = selected.length
      ? await database.models.User.find({
        _id: { $in: [...new Set(selected.map(listing => listing.ownerUserId))] }
      }).select("_id displayName role counsellorVerified").lean().exec()
      : [];
    const ownersById = new Map(owners.map(owner => [owner._id, owner]));

    response.json({
      total,
      listings: selected.map(listing => ({
        id: listing._id,
        title: listing.title,
        description: listing.description,
        category: listing.category,
        experienceLevel: listing.experienceLevel,
        exchangeMethod: listing.exchangeMethod,
        canTeach: listing.canTeach,
        wantsToLearn: listing.wantsToLearn,
        status: listing.status,
        moderationStatus: listing.moderationStatus,
        createdAt: listing.createdAt,
        updatedAt: listing.updatedAt,
        provider: ownersById.has(listing.ownerUserId)
          ? {
            id: ownersById.get(listing.ownerUserId)._id,
            displayName: ownersById.get(listing.ownerUserId).displayName,
            role: ownersById.get(listing.ownerUserId).role,
            counsellorVerified: Boolean(ownersById.get(listing.ownerUserId).counsellorVerified)
          }
          : null
      })),
      hasMore,
      nextPage: hasMore ? page + 1 : null
    });
  });

  router.patch("/skills/:listingId/moderation", async (request, response) => {
    const listingId = z.string().uuid().safeParse(request.params.listingId);
    const input = skillModerationUpdateSchema.safeParse(request.body);
    if (!listingId.success || !input.success) {
      throw new AppError(400, "invalid_skill_moderation", "The moderation action is invalid.");
    }

    const now = new Date();
    let updatedListing;
    await database.withTransaction(async session => {
      const listing = await SkillListing.findOne({
        _id: listingId.data,
        deletedAt: null
      }).session(session).lean().exec();
      if (!listing) {
        throw new AppError(404, "skill_listing_not_found", "This skill listing is unavailable.");
      }

      const nextStatusByAction = {
        approve: listing.moderationStatus === "pending" ? "approved" : null,
        reject: ["pending", "approved"].includes(listing.moderationStatus)
          ? "rejected"
          : null,
        suspend: listing.moderationStatus === "approved" ? "suspended" : null,
        restore: listing.moderationStatus === "suspended" ? "approved" : null
      };
      const nextModerationStatus = nextStatusByAction[input.data.action];
      if (!nextModerationStatus) {
        throw new AppError(
          409,
          "invalid_skill_moderation_transition",
          "This listing cannot be changed with that moderation action."
        );
      }

      const update = await SkillListing.updateOne(
        {
          _id: listing._id,
          moderationStatus: listing.moderationStatus,
          deletedAt: null
        },
        { $set: { moderationStatus: nextModerationStatus, updatedAt: now } },
        { session, runValidators: true }
      ).exec();
      if (update.modifiedCount !== 1) {
        throw new AppError(
          409,
          "skill_listing_changed",
          "This listing changed while it was being moderated. Refresh and try again."
        );
      }

      await SkillModerationAction.create([{
        _id: randomUUID(),
        listingId: listing._id,
        adminUserId: request.auth.userId,
        action: input.data.action === "approve"
          ? "approved"
          : input.data.action === "reject"
            ? "rejected"
            : input.data.action === "suspend"
              ? "suspended"
              : "restored",
        reason: input.data.reason,
        createdAt: now
      }], { session });

      if (nextModerationStatus !== "approved") {
        await SkillExchangeProposal.updateMany(
          { listingId: listing._id, status: "pending" },
          { $set: { status: "cancelled", updatedAt: now } },
          { session, runValidators: true }
        ).exec();
      }
      updatedListing = {
        id: listing._id,
        status: listing.status,
        moderationStatus: nextModerationStatus,
        updatedAt: now
      };
    });

    response.json({ listing: updatedListing });
  });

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
