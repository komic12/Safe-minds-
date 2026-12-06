const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

const createInvitationSchema = z.object({
  targetUserId: z.string().uuid(),
  relationship: z.enum(["friend", "counsellor"]).default("friend")
}).strict();

function emitUserUpdate(request, userId, event, data = {}) {
  const io = request.app.get("io");
  if (io) io.to(`user:${userId}`).emit(event, data);
}

function createInvitationsRouter({ database }) {
  const router = express.Router();
  const {
    User,
    ChatInvitation,
    Conversation,
    ConversationParticipant,
    Notification
  } = database.models;

  router.get("/", async (request, response) => {
    const records = await ChatInvitation.find({
      $or: [
        { fromUserId: request.auth.userId },
        { toUserId: request.auth.userId }
      ]
    }).sort({ createdAt: -1 }).limit(100).lean().exec();
    const invitationIds = records.map(invitation => invitation._id);
    const relatedConversations = invitationIds.length
      ? await Conversation.find({ invitationId: { $in: invitationIds } })
        .select("_id invitationId")
        .lean()
        .exec()
      : [];
    const conversationByInvitation = new Map(
      relatedConversations.map(conversation => [conversation.invitationId, conversation._id])
    );

    response.json({
      invitations: records.map(invitation => ({
        id: invitation._id,
        fromUid: invitation.fromUserId,
        fromName: invitation.fromDisplayName,
        fromCounsellorVerified: invitation.fromCounsellorVerified,
        toUid: invitation.toUserId,
        relationship: invitation.relationship,
        status: invitation.status,
        createdAt: invitation.createdAt,
        acceptedAt: invitation.acceptedAt,
        conversationId: conversationByInvitation.get(invitation._id) || null
      }))
    });
  });

  router.post("/", async (request, response) => {
    const parsed = createInvitationSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_request", "Select a valid member to invite.");
    }
    if (parsed.data.targetUserId === request.auth.userId) {
      throw new AppError(400, "invalid_target", "You cannot invite yourself.");
    }

    const target = await User.findOne({
      _id: parsed.data.targetUserId,
      disabledAt: null
    }).select("_id").lean().exec();
    if (!target) {
      throw new AppError(404, "member_not_found", "That member could not be found.");
    }

    const now = new Date();
    const invitation = {
      _id: randomUUID(),
      fromUserId: request.auth.userId,
      toUserId: parsed.data.targetUserId,
      fromDisplayName: request.auth.displayName,
      fromCounsellorVerified: request.auth.counsellorVerified,
      relationship: parsed.data.relationship,
      status: "pending",
      createdAt: now,
      acceptedAt: null
    };
    try {
      await database.withTransaction(async session => {
        await ChatInvitation.create([invitation], { session });
        await Notification.create([{
          _id: randomUUID(),
          userId: invitation.toUserId,
          type: "chat_invitation",
          title: "New chat invitation",
          body: `${invitation.fromDisplayName} invited you to chat.`,
          resourceType: "invitation",
          resourceId: invitation._id,
          createdAt: now,
          readAt: null
        }], { session });
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "invitation_pending", "A pending invitation already exists.");
      }
      throw error;
    }

    emitUserUpdate(request, parsed.data.targetUserId, "invitations:changed");
    emitUserUpdate(request, parsed.data.targetUserId, "notifications:changed");
    response.status(201).json({
      invitation: {
        id: invitation._id,
        fromUid: invitation.fromUserId,
        toUid: invitation.toUserId,
        relationship: invitation.relationship,
        status: invitation.status,
        createdAt: invitation.createdAt
      }
    });
  });

  router.post("/:invitationId/accept", async (request, response) => {
    const parsedId = z.string().uuid().safeParse(request.params.invitationId);
    if (!parsedId.success) {
      throw new AppError(400, "invalid_invitation", "The invitation ID is invalid.");
    }

    let invitation;
    let conversationId;
    try {
      await database.withTransaction(async session => {
        invitation = await ChatInvitation.findOne({
          _id: parsedId.data,
          toUserId: request.auth.userId,
          status: "pending"
        }).session(session).lean().exec();
        if (!invitation) {
          const exists = await ChatInvitation.findOne({ _id: parsedId.data })
            .select("_id toUserId status")
            .session(session)
            .lean()
            .exec();
          if (!exists) {
            throw new AppError(404, "invitation_not_found", "This invitation no longer exists.");
          }
          if (exists.toUserId !== request.auth.userId) {
            throw new AppError(403, "forbidden", "This invitation is for another account.");
          }
          throw new AppError(409, "invitation_not_pending", "This invitation is no longer pending.");
        }

        const recipient = await User.findOne({
          _id: request.auth.userId,
          disabledAt: null
        }).select("displayName counsellorVerified")
          .session(session)
          .lean()
          .exec();
        if (!recipient) {
          throw new AppError(404, "profile_not_found", "Your profile could not be found.");
        }

        conversationId = randomUUID();
        const now = new Date();
        await Conversation.create([{
          _id: conversationId,
          invitationId: invitation._id,
          relationship: invitation.relationship,
          createdAt: now,
          lastMessageAt: null
        }], { session });
        await ConversationParticipant.create([
          {
            _id: `${conversationId}:${invitation.fromUserId}`,
            conversationId,
            userId: invitation.fromUserId,
            displayNameSnapshot: invitation.fromDisplayName,
            counsellorVerifiedSnapshot: invitation.fromCounsellorVerified,
            joinedAt: now
          },
          {
            _id: `${conversationId}:${request.auth.userId}`,
            conversationId,
            userId: request.auth.userId,
            displayNameSnapshot: recipient.displayName,
            counsellorVerifiedSnapshot: recipient.counsellorVerified,
            joinedAt: now
          }
        ], { session, ordered: true });
        const accepted = await ChatInvitation.updateOne(
          {
            _id: invitation._id,
            toUserId: request.auth.userId,
            status: "pending"
          },
          { $set: { status: "accepted", acceptedAt: now } },
          { session }
        ).exec();
        if (accepted.modifiedCount !== 1) {
          throw new AppError(409, "invitation_not_pending", "This invitation is no longer pending.");
        }
        await Notification.create([{
          _id: randomUUID(),
          userId: invitation.fromUserId,
          type: "invitation_accepted",
          title: "Invitation accepted",
          body: `${recipient.displayName} accepted your chat invitation.`,
          resourceType: "conversation",
          resourceId: conversationId,
          createdAt: now,
          readAt: null
        }], { session });
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "invitation_not_pending", "This invitation is no longer pending.");
      }
      throw error;
    }

    emitUserUpdate(request, invitation.fromUserId, "invitations:changed");
    emitUserUpdate(request, invitation.toUserId, "invitations:changed");
    emitUserUpdate(request, invitation.fromUserId, "conversations:changed", { conversationId });
    emitUserUpdate(request, invitation.toUserId, "conversations:changed", { conversationId });
    emitUserUpdate(request, invitation.fromUserId, "notifications:changed");
    response.json({ accepted: true, conversationId });
  });

  router.post("/:invitationId/decline", async (request, response) => {
    const parsedId = z.string().uuid().safeParse(request.params.invitationId);
    if (!parsedId.success) {
      throw new AppError(400, "invalid_invitation", "The invitation ID is invalid.");
    }

    let declined;
    await database.withTransaction(async session => {
      declined = await ChatInvitation.findOneAndUpdate(
        {
          _id: parsedId.data,
          toUserId: request.auth.userId,
          status: "pending"
        },
        { $set: { status: "declined" } },
        { returnDocument: "after", runValidators: true, session }
      ).lean().exec();
      if (declined) {
        await Notification.create([{
          _id: randomUUID(),
          userId: declined.fromUserId,
          type: "invitation_declined",
          title: "Invitation declined",
          body: `${request.auth.displayName} declined your chat invitation.`,
          resourceType: "invitation",
          resourceId: declined._id,
          createdAt: new Date(),
          readAt: null
        }], { session });
      }
    });
    if (!declined) {
      throw new AppError(404, "invitation_not_found", "This invitation is unavailable.");
    }

    emitUserUpdate(request, declined.fromUserId, "invitations:changed");
    emitUserUpdate(request, request.auth.userId, "invitations:changed");
    emitUserUpdate(request, declined.fromUserId, "notifications:changed");
    response.json({ declined: true });
  });

  return router;
}

module.exports = { createInvitationsRouter };
