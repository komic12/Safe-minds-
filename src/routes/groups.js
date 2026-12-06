const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

const uuidSchema = z.string().uuid();
const pageSizeSchema = z.coerce.number().int().min(1).max(50).default(20);
const groupFields = {
  name: z.string().trim().min(3).max(80),
  description: z.string().trim().min(1).max(1500),
  category: z.string().trim().min(2).max(60),
  rules: z.string().trim().max(2000).default(""),
  visibility: z.enum(["public", "private"]),
  joinPolicy: z.enum(["open", "approval"])
};
const createGroupSchema = z.object(groupFields).strict().superRefine((group, context) => {
  if (group.visibility === "private" && group.joinPolicy !== "approval") {
    context.addIssue({
      code: "custom",
      path: ["joinPolicy"],
      message: "Private groups must require approval to join."
    });
  }
});
const updateGroupSchema = z.object({
  name: groupFields.name.optional(),
  description: groupFields.description.optional(),
  category: groupFields.category.optional(),
  rules: groupFields.rules.optional(),
  visibility: groupFields.visibility.optional(),
  joinPolicy: groupFields.joinPolicy.optional(),
  status: z.enum(["active", "archived"]).optional(),
  reason: z.string().trim().max(1000).optional()
}).strict().refine(value =>
  Object.keys(value).some(key => key !== "reason")
);
const browseSchema = z.object({
  q: z.string().trim().min(2).max(80).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  before: z.string().max(512).optional(),
  limit: pageSizeSchema
}).strict();
const memberListSchema = z.object({
  limit: pageSizeSchema,
  before: z.string().max(512).optional(),
  status: z.enum(["active", "banned"]).default("active")
}).strict();
const discussionListSchema = z.object({
  limit: pageSizeSchema,
  before: z.string().max(512).optional(),
  includeHidden: z.enum(["true", "false"]).optional()
}).strict();
const replyListSchema = z.object({
  limit: pageSizeSchema,
  after: z.string().max(512).optional()
}).strict();
const discussionBodySchema = z.object({
  body: z.string().trim().min(1).max(4000)
}).strict();
const replyBodySchema = z.object({
  body: z.string().trim().min(1).max(2000)
}).strict();
const inviteSchema = z.object({
  userId: uuidSchema
}).strict();
const requestActionSchema = z.object({
  action: z.enum(["approve", "reject"])
}).strict();
const invitationActionSchema = z.object({
  action: z.enum(["accept", "decline", "revoke"])
}).strict();
const memberActionSchema = z.object({
  action: z.enum(["remove", "ban", "unban", "promote", "demote"]),
  reason: z.string().trim().max(1000).default("")
}).strict();
const moderationActionSchema = z.object({
  action: z.enum(["hide", "remove", "restore"]),
  reason: z.string().trim().min(1).max(1000)
}).strict();
const cursorSchema = z.object({
  createdAt: z.string().datetime(),
  id: uuidSchema
}).strict();

function parseCursor(value) {
  if (typeof value !== "string" || value.length > 512) return null;
  try {
    const parsed = cursorSchema.safeParse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8"))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function makeCursor(record, dateField = "createdAt") {
  return Buffer.from(JSON.stringify({
    createdAt: new Date(record[dateField]).toISOString(),
    id: record._id
  })).toString("base64url");
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function emit(request, groupId, event, data, visibility) {
  const io = request.app.get("io");
  if (!io) return;
  const room = visibility === "public"
    ? `group:public:${groupId}`
    : `group:members:${groupId}`;
  io.to(room).emit(event, data);
}

function emitUser(request, userId, event, data) {
  const io = request.app.get("io");
  if (io) io.to(`user:${userId}`).emit(event, data);
}

function evictFromGroup(request, groupId, userId, includePublic = false) {
  const io = request.app.get("io");
  if (!io) return;
  const userRoom = io.in(`user:${userId}`);
  userRoom.socketsLeave(`group:members:${groupId}`);
  if (includePublic) userRoom.socketsLeave(`group:public:${groupId}`);
}

function evictGroupRooms(request, groupId) {
  const io = request.app.get("io");
  if (!io) return;
  for (const room of [`group:members:${groupId}`, `group:public:${groupId}`]) {
    io.in(room).socketsLeave(room);
  }
}

function invalidId(parsed, code, message) {
  if (!parsed.success) throw new AppError(400, code, message);
  return parsed.data;
}

function notify({
  userId,
  type,
  title,
  body,
  resourceType,
  resourceId,
  createdAt
}) {
  return {
    _id: randomUUID(),
    userId,
    type,
    title,
    body: body.slice(0, 240),
    resourceType,
    resourceId,
    createdAt,
    readAt: null
  };
}

function groupActionRecord(groupId, actorUserId, targetType, targetId, action, reason, createdAt) {
  return {
    _id: randomUUID(),
    groupId,
    actorUserId,
    targetType,
    targetId,
    action,
    reason,
    createdAt
  };
}

function mapDiscussion(discussion, viewerId) {
  return {
    id: discussion._id,
    groupId: discussion.groupId,
    author: {
      id: discussion.authorUserId,
      displayName: discussion.authorDisplayName
    },
    body: discussion.body,
    status: discussion.status,
    createdAt: discussion.createdAt,
    updatedAt: discussion.updatedAt,
    edited: Boolean(discussion.editedAt),
    isAuthor: discussion.authorUserId === viewerId
  };
}

function mapReply(reply, viewerId) {
  return {
    id: reply._id,
    groupId: reply.groupId,
    discussionId: reply.discussionId,
    author: { id: reply.authorUserId, displayName: reply.authorDisplayName },
    body: reply.body,
    status: reply.status,
    createdAt: reply.createdAt,
    updatedAt: reply.updatedAt,
    edited: Boolean(reply.editedAt),
    isAuthor: reply.authorUserId === viewerId
  };
}

function createGroupsRouter({ database }) {
  const router = express.Router();
  const {
    User,
    Group,
    GroupMembership,
    GroupInvitation,
    GroupJoinRequest,
    GroupDiscussion,
    GroupReply,
    GroupModerationAction,
    Notification
  } = database.models;

  async function findGroup(groupId, session) {
    let query = Group.findOne({ _id: groupId, deletedAt: null });
    if (session) query = query.session(session);
    return query.lean().exec();
  }

  async function findMembership(groupId, userId, session) {
    let query = GroupMembership.findOne({ groupId, userId });
    if (session) query = query.session(session);
    return query.lean().exec();
  }

  async function ensureGroupReadAccess(groupId, userId, session) {
    const group = await findGroup(groupId, session);
    if (!group || group.status !== "active") {
      throw new AppError(404, "group_not_found", "This group is unavailable.");
    }
    const membership = await findMembership(groupId, userId, session);
    if (membership?.status === "banned") {
      throw new AppError(404, "group_not_found", "This group is unavailable.");
    }
    if (
      group.visibility === "private" &&
      membership?.status !== "active"
    ) {
      throw new AppError(404, "group_not_found", "This group is unavailable.");
    }
    return { group, membership };
  }

  async function ensureActiveMember(groupId, userId, session) {
    const { group, membership } = await ensureGroupReadAccess(groupId, userId, session);
    if (membership?.status !== "active") {
      throw new AppError(403, "group_membership_required", "Join this group to continue.");
    }
    return { group, membership };
  }

  async function ensureManager(groupId, userId, session) {
    const group = await findGroup(groupId, session);
    if (!group || group.deletedAt || group.status !== "active") {
      throw new AppError(404, "group_not_found", "This group is unavailable.");
    }
    const membership = await findMembership(groupId, userId, session);
    if (membership?.status !== "active") {
      throw new AppError(404, "group_not_found", "This group is unavailable.");
    }
    const role = group.ownerUserId === userId ? "owner" : membership.role;
    if (!["owner", "moderator"].includes(role)) {
      throw new AppError(403, "group_moderation_forbidden", "You cannot manage this group.");
    }
    return { group, membership, role };
  }

  async function mapGroups(groups, viewerId, includeRules = false) {
    if (!groups.length) return [];
    const groupIds = groups.map(group => group._id);
    const ownerIds = [...new Set(groups.map(group => group.ownerUserId))];
    const [owners, counts, memberships] = await Promise.all([
      User.find({
        _id: { $in: ownerIds },
        disabledAt: null,
        emailVerifiedAt: { $ne: null }
      })
        .select("_id displayName role counsellorVerified")
        .lean()
        .exec(),
      GroupMembership.aggregate([
        { $match: { groupId: { $in: groupIds }, status: "active" } },
        { $group: { _id: "$groupId", count: { $sum: 1 } } }
      ]).exec(),
      GroupMembership.find({ groupId: { $in: groupIds }, userId: viewerId })
        .select("groupId role status")
        .lean()
        .exec()
    ]);
    const ownersById = new Map(owners.map(owner => [owner._id, owner]));
    const countsById = new Map(counts.map(item => [item._id, item.count]));
    const membershipsByGroup = new Map(memberships.map(item => [item.groupId, item]));

    return groups.map(group => {
      const owner = ownersById.get(group.ownerUserId);
      const membership = membershipsByGroup.get(group._id);
      const result = {
        id: group._id,
        name: group.name,
        description: group.description,
        category: group.category,
        visibility: group.visibility,
        joinPolicy: group.joinPolicy,
        status: group.status,
        owner: owner
          ? {
            id: owner._id,
            displayName: owner.displayName,
            role: owner.role,
            counsellorVerified: Boolean(owner.counsellorVerified)
          }
          : null,
        memberCount: countsById.get(group._id) || 0,
        membership: membership
          ? {
            status: membership.status,
            role: group.ownerUserId === viewerId ? "owner" : membership.role
          }
          : null,
        createdAt: group.createdAt,
        updatedAt: group.updatedAt
      };
      if (includeRules) result.rules = group.rules;
      if (group.archivedAt) result.archivedAt = group.archivedAt;
      return result;
    });
  }

  async function addModerationAction(session, details) {
    await GroupModerationAction.create([details], { session });
  }

  router.get("/", async (request, response) => {
    const parsed = browseSchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_group_filter", "The group search filters are invalid.");
    }
    const { q, category, before, limit } = parsed.data;
    const cursor = before === undefined ? null : parseCursor(before);
    if (before !== undefined && !cursor) {
      throw new AppError(400, "invalid_page", "The group page request is invalid.");
    }
    const banned = await GroupMembership.find({
      userId: request.auth.userId,
      status: "banned"
    }).select("groupId").lean().exec();
    const filter = {
      visibility: "public",
      status: "active",
      deletedAt: null,
      _id: { $nin: banned.map(item => item.groupId) }
    };
    if (category) filter.categoryKey = category.toLowerCase();
    if (q) {
      const expression = new RegExp(escapeRegex(q), "i");
      filter.$or = [
        { name: expression },
        { description: expression },
        { category: expression }
      ];
    }
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$and = [
        {
          $or: [
            { createdAt: { $lt: cursorDate } },
            { createdAt: cursorDate, _id: { $lt: cursor.id } }
          ]
        }
      ];
    }
    const found = await Group.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean()
      .exec();
    const hasMore = found.length > limit;
    const groups = found.slice(0, limit);
    response.json({
      groups: await mapGroups(groups, request.auth.userId),
      hasMore,
      nextCursor: hasMore && groups.length ? makeCursor(groups[groups.length - 1]) : null
    });
  });

  router.get("/mine", async (request, response) => {
    const memberships = await GroupMembership.find({
      userId: request.auth.userId,
      status: "active"
    }).select("groupId").lean().exec();
    const groups = await Group.find({
      _id: { $in: memberships.map(item => item.groupId) },
      deletedAt: null
    }).sort({ updatedAt: -1, _id: -1 }).limit(100).lean().exec();
    response.json({ groups: await mapGroups(groups, request.auth.userId, true) });
  });

  router.get("/requests/mine", async (request, response) => {
    const requests = await GroupJoinRequest.find({
      requesterUserId: request.auth.userId
    }).sort({ createdAt: -1, _id: -1 }).limit(100).lean().exec();
    const groups = await Group.find({
      _id: { $in: requests.map(joinRequest => joinRequest.groupId) },
      deletedAt: null
    }).select("_id name category visibility status").lean().exec();
    const groupsById = new Map(groups.map(group => [group._id, group]));
    response.json({
      requests: requests.map(joinRequest => ({
        id: joinRequest._id,
        group: groupsById.has(joinRequest.groupId)
          ? {
            id: joinRequest.groupId,
            name: groupsById.get(joinRequest.groupId).name,
            category: groupsById.get(joinRequest.groupId).category,
            visibility: groupsById.get(joinRequest.groupId).visibility,
            status: groupsById.get(joinRequest.groupId).status
          }
          : null,
        status: joinRequest.status,
        createdAt: joinRequest.createdAt,
        updatedAt: joinRequest.updatedAt,
        reviewedAt: joinRequest.reviewedAt
      }))
    });
  });

  router.post("/", async (request, response) => {
    const parsed = createGroupSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_group", "The group details are invalid.");
    }
    const now = new Date();
    const groupId = randomUUID();
    const group = {
      _id: groupId,
      ownerUserId: request.auth.userId,
      name: parsed.data.name,
      nameNormalized: parsed.data.name.toLowerCase(),
      description: parsed.data.description,
      category: parsed.data.category,
      categoryKey: parsed.data.category.toLowerCase(),
      rules: parsed.data.rules,
      visibility: parsed.data.visibility,
      joinPolicy: parsed.data.joinPolicy,
      status: "active",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: null
    };
    await database.withTransaction(async session => {
      await Group.create([group], { session });
      await GroupMembership.create([{
        _id: randomUUID(),
        groupId,
        userId: request.auth.userId,
        role: "member",
        status: "active",
        joinedAt: now,
        leftAt: null,
        bannedAt: null,
        bannedByUserId: null,
        banReason: ""
      }], { session });
    });
    const result = (await mapGroups([group], request.auth.userId, true))[0];
    emit(request, groupId, "groups:changed", { groupId, action: "created" }, group.visibility);
    response.status(201).json({ group: result });
  });

  router.get("/invitations", async (request, response) => {
    const invitations = await GroupInvitation.find({
      $or: [
        { inviteeUserId: request.auth.userId },
        { inviterUserId: request.auth.userId }
      ]
    }).sort({ createdAt: -1, _id: -1 }).limit(100).lean().exec();
    const groupIds = [...new Set(invitations.map(invitation => invitation.groupId))];
    const userIds = [...new Set(invitations.flatMap(invitation => [
      invitation.inviterUserId,
      invitation.inviteeUserId
    ]))];
    const [groups, users] = await Promise.all([
      Group.find({ _id: { $in: groupIds }, deletedAt: null })
        .select("_id name category visibility status")
        .lean()
        .exec(),
      User.find({ _id: { $in: userIds }, disabledAt: null })
        .select("_id displayName")
        .lean()
        .exec()
    ]);
    const groupsById = new Map(groups.map(group => [group._id, group]));
    const usersById = new Map(users.map(user => [user._id, user]));
    response.json({
      invitations: invitations.map(invitation => ({
        id: invitation._id,
        group: groupsById.has(invitation.groupId)
          ? {
            id: invitation.groupId,
            name: groupsById.get(invitation.groupId).name,
            category: groupsById.get(invitation.groupId).category,
            visibility: groupsById.get(invitation.groupId).visibility,
            status: groupsById.get(invitation.groupId).status
          }
          : null,
        inviter: usersById.has(invitation.inviterUserId)
          ? { id: invitation.inviterUserId, displayName: usersById.get(invitation.inviterUserId).displayName }
          : null,
        invitee: usersById.has(invitation.inviteeUserId)
          ? { id: invitation.inviteeUserId, displayName: usersById.get(invitation.inviteeUserId).displayName }
          : null,
        status: invitation.status,
        createdAt: invitation.createdAt,
        updatedAt: invitation.updatedAt,
        respondedAt: invitation.respondedAt,
        isRecipient: invitation.inviteeUserId === request.auth.userId
      }))
    });
  });

  router.post("/:groupId/join", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    let result;
    let notifiedUserIds = [];
    let requiresApproval = false;
    try {
      await database.withTransaction(async session => {
        const group = await findGroup(groupId, session);
        if (!group || group.status !== "active") {
          throw new AppError(404, "group_not_found", "This group is unavailable.");
        }
        const existingMembership = await findMembership(groupId, request.auth.userId, session);
        if (existingMembership?.status === "banned") {
          throw new AppError(403, "group_banned", "You cannot join this group.");
        }
        if (existingMembership?.status === "active") {
          throw new AppError(409, "already_group_member", "You are already a member of this group.");
        }
        requiresApproval = group.visibility === "private" || group.joinPolicy === "approval";
        const now = new Date();
        if (!requiresApproval) {
          if (existingMembership) {
            const joined = await GroupMembership.updateOne(
              { _id: existingMembership._id, status: "left" },
              {
                $set: {
                  status: "active",
                  role: "member",
                  joinedAt: now,
                  leftAt: null,
                  bannedAt: null,
                  bannedByUserId: null,
                  banReason: ""
                }
              },
              { session, runValidators: true }
            ).exec();
            if (joined.modifiedCount !== 1) {
              throw new AppError(409, "membership_changed", "Your membership changed. Refresh and try again.");
            }
          } else {
            await GroupMembership.create([{
              _id: randomUUID(),
              groupId,
              userId: request.auth.userId,
              role: "member",
              status: "active",
              joinedAt: now,
              leftAt: null,
              bannedAt: null,
              bannedByUserId: null,
              banReason: ""
            }], { session });
          }
          await GroupJoinRequest.updateMany(
            { groupId, requesterUserId: request.auth.userId, status: "pending" },
            { $set: { status: "cancelled", updatedAt: now } },
            { session }
          ).exec();
          await GroupInvitation.updateMany(
            { groupId, inviteeUserId: request.auth.userId, status: "pending" },
            { $set: { status: "revoked", updatedAt: now, respondedAt: now } },
            { session }
          ).exec();
          result = { status: "active" };
        } else {
          const pending = await GroupJoinRequest.findOne({
            groupId,
            requesterUserId: request.auth.userId,
            status: "pending"
          }).session(session).lean().exec();
          if (pending) {
            throw new AppError(409, "join_request_pending", "You already have a pending request.");
          }
          const joinRequest = {
            _id: randomUUID(),
            groupId,
            requesterUserId: request.auth.userId,
            status: "pending",
            createdAt: now,
            updatedAt: now,
            reviewedByUserId: null,
            reviewedAt: null
          };
          await GroupJoinRequest.create([joinRequest], { session });
          const moderators = await GroupMembership.find({
            groupId,
            status: "active",
            role: "moderator"
          }).select("userId").session(session).lean().exec();
          notifiedUserIds = [...new Set([
            group.ownerUserId,
            ...moderators.map(member => member.userId)
          ])].filter(userId => userId !== request.auth.userId);
          if (notifiedUserIds.length) {
            await Notification.create(notifiedUserIds.map(userId => notify({
              userId,
              type: "group_join_request",
              title: "New group join request",
              body: `${request.auth.displayName} requested to join ${group.name}.`,
              resourceType: "group_join_request",
              resourceId: joinRequest._id,
              createdAt: now
            })), { session, ordered: true });
          }
          result = { status: "pending", requestId: joinRequest._id };
        }
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(
          409,
          requiresApproval ? "join_request_pending" : "already_group_member",
          requiresApproval
            ? "A pending membership request already exists."
            : "You are already a member of this group."
        );
      }
      throw error;
    }
    for (const userId of notifiedUserIds) emitUser(request, userId, "notifications:changed");
    emit(request, groupId, "groups:membership_changed", { groupId }, "private");
    response.status(result.status === "pending" ? 201 : 200).json(result);
  });

  router.post("/:groupId/leave", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    let group;
    await database.withTransaction(async session => {
      group = await findGroup(groupId, session);
      if (!group || group.deletedAt) {
        throw new AppError(404, "group_not_found", "This group is unavailable.");
      }
      if (group.ownerUserId === request.auth.userId) {
        throw new AppError(409, "owner_cannot_leave", "Transfer ownership or archive the group first.");
      }
      const membership = await GroupMembership.findOneAndUpdate(
        { groupId, userId: request.auth.userId, status: "active" },
        { $set: { status: "left", role: "member", leftAt: new Date() } },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!membership) {
        throw new AppError(404, "group_membership_not_found", "You are not an active member of this group.");
      }
      await GroupJoinRequest.updateMany(
        { groupId, requesterUserId: request.auth.userId, status: "pending" },
        { $set: { status: "cancelled", updatedAt: new Date() } },
        { session }
      ).exec();
    });
    evictFromGroup(request, groupId, request.auth.userId);
    emit(request, groupId, "groups:membership_changed", { groupId }, group.visibility);
    response.status(204).end();
  });

  router.post("/:groupId/invitations", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const parsed = inviteSchema.safeParse(request.body);
    if (!parsed.success || parsed.data.userId === request.auth.userId) {
      throw new AppError(400, "invalid_invitation", "Select another eligible member to invite.");
    }
    let invitation;
    let recipient;
    try {
      await database.withTransaction(async session => {
        const { group } = await ensureManager(groupId, request.auth.userId, session);
        if (group.visibility !== "private") {
          throw new AppError(409, "group_not_private", "Invitations are only used for private groups.");
        }
        recipient = await User.findOne({
          _id: parsed.data.userId,
          disabledAt: null,
          emailVerifiedAt: { $ne: null },
          role: { $in: ["student", "counsellor"] }
        }).select("_id").session(session).lean().exec();
        if (!recipient) {
          throw new AppError(404, "member_not_found", "That member could not be found.");
        }
        const membership = await findMembership(groupId, recipient._id, session);
        if (membership?.status === "banned") {
          throw new AppError(409, "member_banned", "That member cannot be invited to this group.");
        }
        if (membership?.status === "active") {
          throw new AppError(409, "already_group_member", "That member already belongs to this group.");
        }
        const now = new Date();
        invitation = {
          _id: randomUUID(),
          groupId,
          inviterUserId: request.auth.userId,
          inviteeUserId: recipient._id,
          status: "pending",
          createdAt: now,
          updatedAt: now,
          respondedAt: null
        };
        await GroupInvitation.create([invitation], { session });
        await Notification.create([notify({
          userId: recipient._id,
          type: "group_invitation",
          title: "Group invitation",
          body: `${request.auth.displayName} invited you to join ${group.name}.`,
          resourceType: "group_invitation",
          resourceId: invitation._id,
          createdAt: now
        })], { session });
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "invitation_pending", "A pending invitation already exists.");
      }
      throw error;
    }
    emitUser(request, recipient._id, "notifications:changed");
    emitUser(request, recipient._id, "groups:invitations_changed");
    response.status(201).json({
      invitation: {
        id: invitation._id,
        groupId,
        inviteeUserId: recipient._id,
        status: invitation.status,
        createdAt: invitation.createdAt
      }
    });
  });

  router.patch("/invitations/:invitationId", async (request, response) => {
    const invitationId = invalidId(
      uuidSchema.safeParse(request.params.invitationId),
      "invalid_invitation",
      "The invitation ID is invalid."
    );
    const parsed = invitationActionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_invitation_action", "The invitation action is invalid.");
    }
    let invitation;
    let group;
    let notifierId = null;
    const now = new Date();
    try {
      await database.withTransaction(async session => {
      invitation = await GroupInvitation.findOne({
        _id: invitationId,
        status: "pending"
      }).session(session).lean().exec();
      if (!invitation) {
        throw new AppError(404, "invitation_not_found", "This invitation is unavailable.");
      }
      group = await findGroup(invitation.groupId, session);
      if (!group || group.status !== "active") {
        throw new AppError(404, "invitation_not_found", "This invitation is unavailable.");
      }
      let nextStatus;
      if (parsed.data.action === "revoke") {
        await ensureManager(group._id, request.auth.userId, session);
        nextStatus = "revoked";
        notifierId = invitation.inviteeUserId;
      } else {
        if (invitation.inviteeUserId !== request.auth.userId) {
          throw new AppError(403, "invitation_forbidden", "This invitation is for another account.");
        }
        nextStatus = parsed.data.action === "accept" ? "accepted" : "declined";
        notifierId = invitation.inviterUserId;
      }
      const updated = await GroupInvitation.updateOne(
        { _id: invitationId, status: "pending" },
        { $set: { status: nextStatus, updatedAt: now, respondedAt: now } },
        { session, runValidators: true }
      ).exec();
      if (updated.modifiedCount !== 1) {
        throw new AppError(409, "invitation_not_pending", "This invitation is no longer pending.");
      }
      invitation.status = nextStatus;
      if (nextStatus === "accepted") {
        const existing = await findMembership(group._id, request.auth.userId, session);
        if (existing?.status === "banned") {
          throw new AppError(403, "group_banned", "You cannot join this group.");
        }
        if (existing?.status === "active") {
          throw new AppError(409, "already_group_member", "You already belong to this group.");
        }
        if (existing) {
          const joined = await GroupMembership.updateOne(
            { _id: existing._id, status: "left" },
            {
              $set: {
                status: "active",
                role: "member",
                joinedAt: now,
                leftAt: null,
                bannedAt: null,
                bannedByUserId: null,
                banReason: ""
              }
            },
            { session, runValidators: true }
          ).exec();
          if (joined.modifiedCount !== 1) {
            throw new AppError(409, "membership_changed", "Your membership changed. Refresh and try again.");
          }
        } else {
          await GroupMembership.create([{
            _id: randomUUID(),
            groupId: group._id,
            userId: request.auth.userId,
            role: "member",
            status: "active",
            joinedAt: now,
            leftAt: null,
            bannedAt: null,
            bannedByUserId: null,
            banReason: ""
          }], { session });
        }
        await GroupJoinRequest.updateMany(
          { groupId: group._id, requesterUserId: request.auth.userId, status: "pending" },
          { $set: { status: "cancelled", updatedAt: now } },
          { session }
        ).exec();
      }
      if (notifierId) {
        const text = nextStatus === "accepted"
          ? `${request.auth.displayName} accepted your group invitation.`
          : nextStatus === "declined"
            ? `${request.auth.displayName} declined your group invitation.`
            : `Your invitation to ${group.name} was revoked.`;
        await Notification.create([notify({
          userId: notifierId,
          type: "group_membership",
          title: "Group invitation updated",
          body: text,
          resourceType: "group",
          resourceId: group._id,
          createdAt: now
        })], { session });
      }
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "invitation_not_pending", "This invitation was already handled.");
      }
      throw error;
    }
    emitUser(request, notifierId, "notifications:changed");
    emitUser(request, invitation.inviteeUserId, "groups:invitations_changed");
    emitUser(request, invitation.inviterUserId, "groups:invitations_changed");
    emit(request, group._id, "groups:membership_changed", { groupId: group._id }, group.visibility);
    response.json({ invitation: { id: invitation._id, status: invitation.status } });
  });

  router.get("/:groupId/requests", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    await ensureManager(groupId, request.auth.userId);
    const requests = await GroupJoinRequest.find({
      groupId,
      status: "pending"
    }).sort({ createdAt: 1, _id: 1 }).limit(100).lean().exec();
    const users = await User.find({
      _id: { $in: requests.map(joinRequest => joinRequest.requesterUserId) },
      disabledAt: null,
      emailVerifiedAt: { $ne: null }
    }).select("_id displayName role counsellorVerified").lean().exec();
    const usersById = new Map(users.map(user => [user._id, user]));
    response.json({
      requests: requests.map(joinRequest => ({
        id: joinRequest._id,
        groupId,
        requester: usersById.has(joinRequest.requesterUserId)
          ? {
            id: joinRequest.requesterUserId,
            displayName: usersById.get(joinRequest.requesterUserId).displayName,
            role: usersById.get(joinRequest.requesterUserId).role,
            counsellorVerified: Boolean(usersById.get(joinRequest.requesterUserId).counsellorVerified)
          }
          : null,
        createdAt: joinRequest.createdAt
      }))
    });
  });

  router.patch("/:groupId/requests/:requestId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const requestId = invalidId(
      uuidSchema.safeParse(request.params.requestId),
      "invalid_join_request",
      "The join request ID is invalid."
    );
    const parsed = requestActionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_join_request_action", "The join request action is invalid.");
    }
    let joinRequest;
    const now = new Date();
    try {
      await database.withTransaction(async session => {
      await ensureManager(groupId, request.auth.userId, session);
      joinRequest = await GroupJoinRequest.findOne({
        _id: requestId,
        groupId,
        status: "pending"
      }).session(session).lean().exec();
      if (!joinRequest) {
        throw new AppError(404, "join_request_not_found", "This request is unavailable.");
      }
      if (parsed.data.action === "approve") {
        const existing = await findMembership(groupId, joinRequest.requesterUserId, session);
        if (existing?.status === "banned") {
          throw new AppError(409, "member_banned", "This member cannot join the group.");
        }
        if (existing?.status === "active") {
          throw new AppError(409, "already_group_member", "This member already belongs to the group.");
        }
        if (existing) {
          const joined = await GroupMembership.updateOne(
            { _id: existing._id, status: "left" },
            {
              $set: {
                status: "active",
                role: "member",
                joinedAt: now,
                leftAt: null
              }
            },
            { session, runValidators: true }
          ).exec();
          if (joined.modifiedCount !== 1) {
            throw new AppError(409, "membership_changed", "The membership changed. Refresh and try again.");
          }
        } else {
          await GroupMembership.create([{
            _id: randomUUID(),
            groupId,
            userId: joinRequest.requesterUserId,
            role: "member",
            status: "active",
            joinedAt: now,
            leftAt: null,
            bannedAt: null,
            bannedByUserId: null,
            banReason: ""
          }], { session });
        }
        await GroupInvitation.updateMany(
          { groupId, inviteeUserId: joinRequest.requesterUserId, status: "pending" },
          { $set: { status: "revoked", updatedAt: now, respondedAt: now } },
          { session }
        ).exec();
      }
      const nextStatus = parsed.data.action === "approve" ? "approved" : "rejected";
      const update = await GroupJoinRequest.updateOne(
        { _id: requestId, groupId, status: "pending" },
        {
          $set: {
            status: nextStatus,
            updatedAt: now,
            reviewedByUserId: request.auth.userId,
            reviewedAt: now
          }
        },
        { session, runValidators: true }
      ).exec();
      if (update.modifiedCount !== 1) {
        throw new AppError(409, "join_request_not_pending", "This request is no longer pending.");
      }
      joinRequest.status = nextStatus;
      const group = await findGroup(groupId, session);
      await Notification.create([notify({
        userId: joinRequest.requesterUserId,
        type: "group_membership",
        title: nextStatus === "approved" ? "Group request approved" : "Group request declined",
        body: nextStatus === "approved"
          ? `Your request to join ${group.name} was approved.`
          : `Your request to join ${group.name} was declined.`,
        resourceType: "group",
        resourceId: groupId,
        createdAt: now
      })], { session });
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "join_request_already_handled", "The member has already joined this group.");
      }
      throw error;
    }
    emitUser(request, joinRequest.requesterUserId, "notifications:changed");
    emitUser(request, joinRequest.requesterUserId, "groups:changed", { groupId });
    emit(request, groupId, "groups:membership_changed", { groupId }, "private");
    response.json({ request: { id: joinRequest._id, status: joinRequest.status } });
  });

  router.patch("/:groupId/members/:userId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const targetUserId = invalidId(
      uuidSchema.safeParse(request.params.userId),
      "invalid_member",
      "The member ID is invalid."
    );
    const parsed = memberActionSchema.safeParse(request.body);
    if (!parsed.success || (parsed.data.action === "ban" && !parsed.data.reason)) {
      throw new AppError(400, "invalid_member_action", "The member action or reason is invalid.");
    }
    let target;
    let group;
    const now = new Date();
    await database.withTransaction(async session => {
      const manager = await ensureManager(groupId, request.auth.userId, session);
      group = manager.group;
      if (targetUserId === group.ownerUserId || targetUserId === request.auth.userId) {
        throw new AppError(409, "invalid_member_target", "This member cannot be changed with that action.");
      }
      target = await findMembership(groupId, targetUserId, session);
      if (!target) {
        throw new AppError(404, "group_member_not_found", "This member is unavailable.");
      }
      if (manager.role === "moderator" && target.role === "moderator") {
        throw new AppError(403, "moderator_target_forbidden", "Moderators cannot manage another moderator.");
      }
      const { action, reason } = parsed.data;
      if (["promote", "demote"].includes(action) && manager.role !== "owner") {
        throw new AppError(403, "owner_required", "Only the owner can change moderator roles.");
      }
      let update;
      if (action === "remove") {
        if (target.status !== "active") {
          throw new AppError(409, "member_not_active", "Only active members can be removed.");
        }
        update = {
          status: "left",
          role: "member",
          leftAt: now,
          bannedAt: null,
          bannedByUserId: null,
          banReason: ""
        };
      } else if (action === "ban") {
        if (target.status === "banned") {
          throw new AppError(409, "member_already_banned", "This member is already banned.");
        }
        update = {
          status: "banned",
          role: "member",
          leftAt: null,
          bannedAt: now,
          bannedByUserId: request.auth.userId,
          banReason: reason
        };
      } else if (action === "unban") {
        if (target.status !== "banned") {
          throw new AppError(409, "member_not_banned", "This member is not banned.");
        }
        update = {
          status: "left",
          role: "member",
          leftAt: now,
          bannedAt: null,
          bannedByUserId: null,
          banReason: ""
        };
      } else if (action === "promote") {
        if (target.status !== "active" || target.role !== "member") {
          throw new AppError(409, "member_role_invalid", "Only active members can be promoted.");
        }
        update = { role: "moderator" };
      } else {
        if (target.status !== "active" || target.role !== "moderator") {
          throw new AppError(409, "member_role_invalid", "Only active moderators can be demoted.");
        }
        update = { role: "member" };
      }
      const changed = await GroupMembership.updateOne(
        { _id: target._id, status: target.status, role: target.role },
        { $set: update },
        { session, runValidators: true }
      ).exec();
      if (changed.modifiedCount !== 1) {
        throw new AppError(409, "membership_changed", "The member status changed. Refresh and try again.");
      }
      const auditAction = {
        remove: "member_removed",
        ban: "member_banned",
        unban: "member_unbanned",
        promote: "moderator_promoted",
        demote: "moderator_demoted"
      }[action];
      await addModerationAction(session, groupActionRecord(
        groupId,
        request.auth.userId,
        "member",
        targetUserId,
        auditAction,
        reason,
        now
      ));
      await Notification.create([notify({
        userId: targetUserId,
        type: "group_membership",
        title: "Group membership updated",
        body: action === "ban"
          ? `You were banned from ${group.name}.`
          : action === "remove"
            ? `You were removed from ${group.name}.`
            : action === "unban"
              ? `Your ban from ${group.name} was lifted.`
              : `Your role in ${group.name} was updated.`,
        resourceType: "group",
        resourceId: groupId,
        createdAt: now
      })], { session });
    });
    if (["remove", "ban"].includes(parsed.data.action)) {
      evictFromGroup(request, groupId, targetUserId, parsed.data.action === "ban");
    }
    emitUser(request, targetUserId, "notifications:changed");
    emitUser(request, targetUserId, "groups:changed", { groupId });
    emit(request, groupId, "groups:membership_changed", { groupId }, group.visibility);
    response.json({ member: { userId: targetUserId, action: parsed.data.action } });
  });

  router.post("/:groupId/transfer-owner", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const parsed = z.object({ userId: uuidSchema }).strict().safeParse(request.body);
    if (!parsed.success || parsed.data.userId === request.auth.userId) {
      throw new AppError(400, "invalid_owner_transfer", "Select another active member.");
    }
    const now = new Date();
    let group;
    await database.withTransaction(async session => {
      group = await findGroup(groupId, session);
      if (!group || group.status !== "active") {
        throw new AppError(404, "group_not_found", "This group is unavailable.");
      }
      if (group.ownerUserId !== request.auth.userId) {
        throw new AppError(403, "owner_required", "Only the owner can transfer ownership.");
      }
      const newOwner = await findMembership(groupId, parsed.data.userId, session);
      if (!newOwner || newOwner.status !== "active") {
        throw new AppError(404, "group_member_not_found", "The new owner must be an active member.");
      }
      const changed = await Group.updateOne(
        { _id: groupId, ownerUserId: request.auth.userId, status: "active" },
        { $set: { ownerUserId: parsed.data.userId, updatedAt: now } },
        { session }
      ).exec();
      if (changed.modifiedCount !== 1) {
        throw new AppError(409, "ownership_changed", "Group ownership changed. Refresh and try again.");
      }
      await GroupMembership.updateOne(
        { _id: newOwner._id, status: "active" },
        { $set: { role: "member" } },
        { session }
      ).exec();
      await addModerationAction(session, groupActionRecord(
        groupId,
        request.auth.userId,
        "member",
        parsed.data.userId,
        "ownership_transferred",
        "",
        now
      ));
      await Notification.create([notify({
        userId: parsed.data.userId,
        type: "group_membership",
        title: "Group ownership transferred",
        body: `You are now the owner of ${group.name}.`,
        resourceType: "group",
        resourceId: groupId,
        createdAt: now
      })], { session });
    });
    emitUser(request, parsed.data.userId, "notifications:changed");
    emit(request, groupId, "groups:membership_changed", { groupId }, group.visibility);
    response.json({ ownerUserId: parsed.data.userId });
  });

  router.get("/:groupId/members", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const { group, membership } = await ensureGroupReadAccess(groupId, request.auth.userId);
    if (membership?.status !== "active") {
      throw new AppError(403, "group_membership_required", "Join this group to view its members.");
    }
    const parsedPage = memberListSchema.safeParse(request.query);
    const cursor = parsedPage.success && parsedPage.data.before !== undefined
      ? parseCursor(parsedPage.data.before)
      : null;
    if (
      !parsedPage.success ||
      (parsedPage.data.before !== undefined && !cursor)
    ) {
      throw new AppError(400, "invalid_page", "The member page request is invalid.");
    }
    if (parsedPage.data.status === "banned") {
      await ensureManager(groupId, request.auth.userId);
    }
    const filter = {
      groupId,
      status: parsedPage.data.status
    };
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$or = [
        { joinedAt: { $lt: cursorDate } },
        { joinedAt: cursorDate, _id: { $lt: cursor.id } }
      ];
    }
    const found = await GroupMembership.find(filter)
      .sort({ joinedAt: -1, _id: -1 })
      .limit(parsedPage.data.limit + 1)
      .lean()
      .exec();
    const hasMore = found.length > parsedPage.data.limit;
    const members = found.slice(0, parsedPage.data.limit);
    const users = await User.find({
      _id: { $in: members.map(member => member.userId) },
      disabledAt: null,
      emailVerifiedAt: { $ne: null }
    }).select("_id displayName role counsellorVerified").lean().exec();
    const usersById = new Map(users.map(user => [user._id, user]));
    response.json({
      members: members.filter(member => usersById.has(member.userId)).map(member => {
        const user = usersById.get(member.userId);
        return {
          id: user._id,
          displayName: user.displayName,
          role: user.role,
          counsellorVerified: Boolean(user.counsellorVerified),
          groupRole: group.ownerUserId === user._id ? "owner" : member.role,
          status: member.status,
          joinedAt: member.joinedAt,
          ...(member.status === "banned"
            ? { banReason: member.banReason, bannedAt: member.bannedAt }
            : {})
        };
      }),
      hasMore,
      nextCursor: hasMore && members.length
        ? makeCursor(members[members.length - 1], "joinedAt")
        : null
    });
  });

  router.get("/:groupId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const { group } = await ensureGroupReadAccess(groupId, request.auth.userId);
    response.json({ group: (await mapGroups([group], request.auth.userId, true))[0] });
  });

  router.patch("/:groupId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const parsed = updateGroupSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_group_update", "The group changes are invalid.");
    }
    const now = new Date();
    let updated;
    let previousVisibility;
    await database.withTransaction(async session => {
      const group = await findGroup(groupId, session);
      if (!group || group.deletedAt) {
        throw new AppError(404, "group_not_found", "This group is unavailable.");
      }
      if (group.ownerUserId !== request.auth.userId) {
        throw new AppError(404, "group_not_found", "This group is unavailable.");
      }
      previousVisibility = group.visibility;
      const nextVisibility = parsed.data.visibility || group.visibility;
      const nextJoinPolicy = parsed.data.joinPolicy || group.joinPolicy;
      if (nextVisibility === "private" && nextJoinPolicy !== "approval") {
        throw new AppError(400, "invalid_join_policy", "Private groups must require approval to join.");
      }
      const update = { updatedAt: now };
      for (const key of ["name", "description", "category", "rules", "visibility", "joinPolicy"]) {
        if (parsed.data[key] !== undefined) update[key] = parsed.data[key];
      }
      if (parsed.data.name !== undefined) {
        update.nameNormalized = parsed.data.name.toLowerCase();
      }
      if (parsed.data.category !== undefined) {
        update.categoryKey = parsed.data.category.toLowerCase();
      }
      let action = null;
      if (parsed.data.status && parsed.data.status !== group.status) {
        update.status = parsed.data.status;
        update.archivedAt = parsed.data.status === "archived" ? now : null;
        action = parsed.data.status === "archived" ? "group_archived" : "group_restored";
      }
      updated = await Group.findOneAndUpdate(
        { _id: groupId, ownerUserId: request.auth.userId, deletedAt: null },
        { $set: update },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!updated) {
        throw new AppError(409, "group_changed", "The group changed. Refresh and try again.");
      }
      if (action) {
        await addModerationAction(session, groupActionRecord(
          groupId,
          request.auth.userId,
          "group",
          groupId,
          action,
          parsed.data.reason || "",
          now
        ));
        if (action === "group_archived") {
          await GroupInvitation.updateMany(
            { groupId, status: "pending" },
            { $set: { status: "revoked", updatedAt: now, respondedAt: now } },
            { session }
          ).exec();
          await GroupJoinRequest.updateMany(
            { groupId, status: "pending" },
            { $set: { status: "cancelled", updatedAt: now } },
            { session }
          ).exec();
        }
      }
    });
    emit(request, groupId, "groups:changed", { groupId, status: updated.status }, updated.visibility);
    if (updated.status === "archived" || updated.visibility !== previousVisibility) {
      evictGroupRooms(request, groupId);
    }
    response.json({ group: (await mapGroups([updated], request.auth.userId, true))[0] });
  });

  router.delete("/:groupId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const now = new Date();
    let group;
    await database.withTransaction(async session => {
      group = await Group.findOneAndUpdate(
        { _id: groupId, ownerUserId: request.auth.userId, deletedAt: null },
        { $set: { status: "archived", archivedAt: now, deletedAt: now, updatedAt: now } },
        { session, returnDocument: "before" }
      ).lean().exec();
      if (!group) {
        throw new AppError(404, "group_not_found", "This group is unavailable.");
      }
      await GroupInvitation.updateMany(
        { groupId, status: "pending" },
        { $set: { status: "revoked", updatedAt: now, respondedAt: now } },
        { session }
      ).exec();
      await GroupJoinRequest.updateMany(
        { groupId, status: "pending" },
        { $set: { status: "cancelled", updatedAt: now } },
        { session }
      ).exec();
      await addModerationAction(session, groupActionRecord(
        groupId,
        request.auth.userId,
        "group",
        groupId,
        "group_archived",
        "Group deleted by owner.",
        now
      ));
    });
    emit(request, groupId, "groups:changed", { groupId, status: "archived" }, group.visibility);
    evictGroupRooms(request, groupId);
    response.status(204).end();
  });

  router.get("/:groupId/discussions", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const parsedPage = discussionListSchema.safeParse(request.query);
    const cursor = parsedPage.success && parsedPage.data.before !== undefined
      ? parseCursor(parsedPage.data.before)
      : null;
    if (
      !parsedPage.success ||
      (parsedPage.data.before !== undefined && !cursor)
    ) {
      throw new AppError(400, "invalid_page", "The discussion page request is invalid.");
    }
    const { group, membership } = await ensureGroupReadAccess(groupId, request.auth.userId);
    const isManager = membership?.status === "active" &&
      (group.ownerUserId === request.auth.userId || membership.role === "moderator");
    const includeHidden = parsedPage.data.includeHidden === "true";
    if (includeHidden && !isManager) {
      throw new AppError(403, "group_moderation_forbidden", "You cannot view hidden discussions.");
    }
    const filter = { groupId, deletedAt: null };
    if (!includeHidden) filter.status = "published";
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$or = [
        { createdAt: { $lt: cursorDate } },
        { createdAt: cursorDate, _id: { $lt: cursor.id } }
      ];
    }
    const found = await GroupDiscussion.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(parsedPage.data.limit + 1)
      .lean()
      .exec();
    const hasMore = found.length > parsedPage.data.limit;
    const discussions = found.slice(0, parsedPage.data.limit);
    response.json({
      discussions: discussions.map(item => mapDiscussion(item, request.auth.userId)),
      hasMore,
      nextCursor: hasMore && discussions.length
        ? makeCursor(discussions[discussions.length - 1])
        : null
    });
  });

  router.post("/:groupId/discussions", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const parsed = discussionBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_discussion", "The discussion text is invalid.");
    }
    let group;
    let discussion;
    await database.withTransaction(async session => {
      const active = await ensureActiveMember(groupId, request.auth.userId, session);
      group = active.group;
      const now = new Date();
      discussion = {
        _id: randomUUID(),
        groupId,
        authorUserId: request.auth.userId,
        authorDisplayName: request.auth.displayName,
        body: parsed.data.body,
        status: "published",
        createdAt: now,
        updatedAt: now,
        editedAt: null,
        deletedAt: null
      };
      await GroupDiscussion.create([discussion], { session });
    });
    emit(request, groupId, "groups:discussion:new", {
      groupId,
      discussion: mapDiscussion(discussion, request.auth.userId)
    }, group.visibility);
    response.status(201).json({ discussion: mapDiscussion(discussion, request.auth.userId) });
  });

  router.get("/:groupId/discussions/:discussionId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const discussionId = invalidId(
      uuidSchema.safeParse(request.params.discussionId),
      "invalid_discussion",
      "The discussion ID is invalid."
    );
    const { group, membership } = await ensureGroupReadAccess(groupId, request.auth.userId);
    const isManager = membership?.status === "active" &&
      (group.ownerUserId === request.auth.userId || membership.role === "moderator");
    const filter = { _id: discussionId, groupId, deletedAt: null };
    if (!isManager) filter.status = "published";
    const discussion = await GroupDiscussion.findOne(filter).lean().exec();
    if (!discussion) {
      throw new AppError(404, "discussion_not_found", "This discussion is unavailable.");
    }
    response.json({ discussion: mapDiscussion(discussion, request.auth.userId) });
  });

  router.patch("/:groupId/discussions/:discussionId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const discussionId = invalidId(
      uuidSchema.safeParse(request.params.discussionId),
      "invalid_discussion",
      "The discussion ID is invalid."
    );
    const parsed = discussionBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_discussion", "The discussion text is invalid.");
    }
    const { group } = await ensureActiveMember(groupId, request.auth.userId);
    const now = new Date();
    const updated = await GroupDiscussion.findOneAndUpdate(
      {
        _id: discussionId,
        groupId,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { body: parsed.data.body, updatedAt: now, editedAt: now } },
      { returnDocument: "after", runValidators: true }
    ).lean().exec();
    if (!updated) {
      throw new AppError(404, "discussion_not_found", "This discussion is unavailable.");
    }
    emit(request, groupId, "groups:changed", { groupId, discussionId }, group.visibility);
    response.json({ discussion: mapDiscussion(updated, request.auth.userId) });
  });

  router.delete("/:groupId/discussions/:discussionId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const discussionId = invalidId(
      uuidSchema.safeParse(request.params.discussionId),
      "invalid_discussion",
      "The discussion ID is invalid."
    );
    const { group } = await ensureActiveMember(groupId, request.auth.userId);
    const now = new Date();
    const removed = await GroupDiscussion.findOneAndUpdate(
      {
        _id: discussionId,
        groupId,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { status: "removed", deletedAt: now, updatedAt: now } },
      { returnDocument: "after" }
    ).lean().exec();
    if (!removed) {
      throw new AppError(404, "discussion_not_found", "This discussion is unavailable.");
    }
    emit(request, groupId, "groups:changed", { groupId, discussionId }, group.visibility);
    response.status(204).end();
  });

  router.patch("/:groupId/discussions/:discussionId/moderation", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const discussionId = invalidId(
      uuidSchema.safeParse(request.params.discussionId),
      "invalid_discussion",
      "The discussion ID is invalid."
    );
    const parsed = moderationActionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_moderation_action", "The moderation action is invalid.");
    }
    let group;
    let updated;
    const now = new Date();
    await database.withTransaction(async session => {
      const manager = await ensureManager(groupId, request.auth.userId, session);
      group = manager.group;
      const current = await GroupDiscussion.findOne({
        _id: discussionId,
        groupId
      }).session(session).lean().exec();
      if (!current) {
        throw new AppError(404, "discussion_not_found", "This discussion is unavailable.");
      }
      if (
        (parsed.data.action === "hide" && current.status !== "published") ||
        (parsed.data.action === "remove" && current.status === "removed") ||
        (parsed.data.action === "restore" && current.status === "published")
      ) {
        throw new AppError(409, "invalid_moderation_transition", "This discussion cannot be changed with that action.");
      }
      const status = parsed.data.action === "hide"
        ? "hidden"
        : parsed.data.action === "remove"
          ? "removed"
          : "published";
      updated = await GroupDiscussion.findOneAndUpdate(
        { _id: discussionId, groupId, status: current.status },
        {
          $set: {
            status,
            deletedAt: status === "removed" ? now : null,
            updatedAt: now
          }
        },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!updated) {
        throw new AppError(409, "discussion_changed", "The discussion changed. Refresh and try again.");
      }
      await addModerationAction(session, groupActionRecord(
        groupId,
        request.auth.userId,
        "discussion",
        discussionId,
        `discussion_${parsed.data.action === "remove" ? "removed" : parsed.data.action === "restore" ? "restored" : "hidden"}`,
        parsed.data.reason,
        now
      ));
    });
    emit(request, groupId, "groups:changed", { groupId, discussionId, status: updated.status }, group.visibility);
    response.json({ discussion: mapDiscussion(updated, request.auth.userId) });
  });

  router.get("/:groupId/discussions/:discussionId/replies", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const discussionId = invalidId(
      uuidSchema.safeParse(request.params.discussionId),
      "invalid_discussion",
      "The discussion ID is invalid."
    );
    const parsedPage = replyListSchema.safeParse(request.query);
    const cursor = parsedPage.success && parsedPage.data.after !== undefined
      ? parseCursor(parsedPage.data.after)
      : null;
    if (
      !parsedPage.success ||
      (parsedPage.data.after !== undefined && !cursor)
    ) {
      throw new AppError(400, "invalid_page", "The reply page request is invalid.");
    }
    const { group, membership } = await ensureGroupReadAccess(groupId, request.auth.userId);
    const isManager = membership?.status === "active" &&
      (group.ownerUserId === request.auth.userId || membership.role === "moderator");
    const discussionFilter = { _id: discussionId, groupId, deletedAt: null };
    if (!isManager) discussionFilter.status = "published";
    if (!(await GroupDiscussion.exists(discussionFilter))) {
      throw new AppError(404, "discussion_not_found", "This discussion is unavailable.");
    }
    const filter = { groupId, discussionId, deletedAt: null };
    if (!isManager) filter.status = "published";
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$or = [
        { createdAt: { $gt: cursorDate } },
        { createdAt: cursorDate, _id: { $gt: cursor.id } }
      ];
    }
    const found = await GroupReply.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .limit(parsedPage.data.limit + 1)
      .lean()
      .exec();
    const hasMore = found.length > parsedPage.data.limit;
    const replies = found.slice(0, parsedPage.data.limit);
    response.json({
      replies: replies.map(item => mapReply(item, request.auth.userId)),
      hasMore,
      nextCursor: hasMore && replies.length ? makeCursor(replies[replies.length - 1]) : null
    });
  });

  router.post("/:groupId/discussions/:discussionId/replies", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const discussionId = invalidId(
      uuidSchema.safeParse(request.params.discussionId),
      "invalid_discussion",
      "The discussion ID is invalid."
    );
    const parsed = replyBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_reply", "The reply text is invalid.");
    }
    let group;
    let discussion;
    let reply;
    let notifyAuthor = false;
    await database.withTransaction(async session => {
      group = (await ensureActiveMember(groupId, request.auth.userId, session)).group;
      discussion = await GroupDiscussion.findOne({
        _id: discussionId,
        groupId,
        status: "published",
        deletedAt: null
      }).session(session).lean().exec();
      if (!discussion) {
        throw new AppError(404, "discussion_not_found", "This discussion is unavailable.");
      }
      const now = new Date();
      reply = {
        _id: randomUUID(),
        groupId,
        discussionId,
        authorUserId: request.auth.userId,
        authorDisplayName: request.auth.displayName,
        body: parsed.data.body,
        status: "published",
        createdAt: now,
        updatedAt: now,
        editedAt: null,
        deletedAt: null
      };
      await GroupReply.create([reply], { session });
      notifyAuthor = discussion.authorUserId !== request.auth.userId;
      if (notifyAuthor) {
        await Notification.create([notify({
          userId: discussion.authorUserId,
          type: "group_discussion_reply",
          title: "New group discussion reply",
          body: `${request.auth.displayName} replied to your discussion in ${group.name}.`,
          resourceType: "group_reply",
          resourceId: reply._id,
          createdAt: now
        })], { session });
      }
    });
    if (notifyAuthor) emitUser(request, discussion.authorUserId, "notifications:changed");
    emit(request, groupId, "groups:reply:new", {
      groupId,
      discussionId,
      reply: mapReply(reply, request.auth.userId)
    }, group.visibility);
    response.status(201).json({ reply: mapReply(reply, request.auth.userId) });
  });

  router.patch("/:groupId/replies/:replyId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const replyId = invalidId(
      uuidSchema.safeParse(request.params.replyId),
      "invalid_reply",
      "The reply ID is invalid."
    );
    const parsed = replyBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_reply", "The reply text is invalid.");
    }
    const { group } = await ensureActiveMember(groupId, request.auth.userId);
    const now = new Date();
    const updated = await GroupReply.findOneAndUpdate(
      {
        _id: replyId,
        groupId,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { body: parsed.data.body, updatedAt: now, editedAt: now } },
      { returnDocument: "after", runValidators: true }
    ).lean().exec();
    if (!updated) {
      throw new AppError(404, "reply_not_found", "This reply is unavailable.");
    }
    emit(request, groupId, "groups:changed", { groupId, replyId }, group.visibility);
    response.json({ reply: mapReply(updated, request.auth.userId) });
  });

  router.delete("/:groupId/replies/:replyId", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const replyId = invalidId(
      uuidSchema.safeParse(request.params.replyId),
      "invalid_reply",
      "The reply ID is invalid."
    );
    const { group } = await ensureActiveMember(groupId, request.auth.userId);
    const now = new Date();
    const removed = await GroupReply.findOneAndUpdate(
      {
        _id: replyId,
        groupId,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { status: "removed", deletedAt: now, updatedAt: now } },
      { returnDocument: "after" }
    ).lean().exec();
    if (!removed) {
      throw new AppError(404, "reply_not_found", "This reply is unavailable.");
    }
    emit(request, groupId, "groups:changed", { groupId, replyId }, group.visibility);
    response.status(204).end();
  });

  router.patch("/:groupId/replies/:replyId/moderation", async (request, response) => {
    const groupId = invalidId(
      uuidSchema.safeParse(request.params.groupId),
      "invalid_group",
      "The group ID is invalid."
    );
    const replyId = invalidId(
      uuidSchema.safeParse(request.params.replyId),
      "invalid_reply",
      "The reply ID is invalid."
    );
    const parsed = moderationActionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_moderation_action", "The moderation action is invalid.");
    }
    let group;
    let updated;
    const now = new Date();
    await database.withTransaction(async session => {
      const manager = await ensureManager(groupId, request.auth.userId, session);
      group = manager.group;
      const current = await GroupReply.findOne({ _id: replyId, groupId })
        .session(session).lean().exec();
      if (!current) {
        throw new AppError(404, "reply_not_found", "This reply is unavailable.");
      }
      if (
        (parsed.data.action === "hide" && current.status !== "published") ||
        (parsed.data.action === "remove" && current.status === "removed") ||
        (parsed.data.action === "restore" && current.status === "published")
      ) {
        throw new AppError(409, "invalid_moderation_transition", "This reply cannot be changed with that action.");
      }
      const status = parsed.data.action === "hide"
        ? "hidden"
        : parsed.data.action === "remove"
          ? "removed"
          : "published";
      updated = await GroupReply.findOneAndUpdate(
        { _id: replyId, groupId, status: current.status },
        {
          $set: {
            status,
            deletedAt: status === "removed" ? now : null,
            updatedAt: now
          }
        },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!updated) {
        throw new AppError(409, "reply_changed", "The reply changed. Refresh and try again.");
      }
      await addModerationAction(session, groupActionRecord(
        groupId,
        request.auth.userId,
        "reply",
        replyId,
        `reply_${parsed.data.action === "remove" ? "removed" : parsed.data.action === "restore" ? "restored" : "hidden"}`,
        parsed.data.reason,
        now
      ));
    });
    emit(request, groupId, "groups:changed", { groupId, replyId, status: updated.status }, group.visibility);
    response.json({ reply: mapReply(updated, request.auth.userId) });
  });

  return router;
}

module.exports = { createGroupsRouter };
