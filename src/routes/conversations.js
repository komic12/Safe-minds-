const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

const messageSchema = z.object({
  text: z.string().trim().min(1).max(2000)
}).strict();
const pageSizeSchema = z.coerce.number().int().min(1).max(100).default(50);

function parseCursor(value) {
  if (typeof value !== "string" || value.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const result = z.object({
      createdAt: z.string().datetime(),
      id: z.string().uuid()
    }).safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function makeCursor(message) {
  return Buffer.from(JSON.stringify({
    createdAt: new Date(message.createdAt).toISOString(),
    id: message._id
  })).toString("base64url");
}

function publicMessage(message) {
  return {
    id: message._id,
    conversationId: message.conversationId,
    senderUserId: message.senderUserId,
    senderName: message.senderNameSnapshot,
    text: message.messageText,
    createdAt: message.createdAt
  };
}

function createConversationsRouter({ database }) {
  const router = express.Router();
  const {
    Conversation,
    ConversationParticipant,
    ChatMessage,
    Notification
  } = database.models;

  router.get("/", async (request, response) => {
    const mine = await ConversationParticipant.find(
      { userId: request.auth.userId }
    ).select("conversationId").lean().exec();
    const conversationIds = mine.map(participant => participant.conversationId);
    const records = conversationIds.length
      ? await Conversation.find({ _id: { $in: conversationIds } }).lean().exec()
      : [];
    const counterparts = conversationIds.length
      ? await ConversationParticipant.find({
        conversationId: { $in: conversationIds },
        userId: { $ne: request.auth.userId }
      }).lean().exec()
      : [];
    const counterpartByConversation = new Map(
      counterparts.map(participant => [participant.conversationId, participant])
    );

    records.sort((left, right) => {
      const leftTime = (left.lastMessageAt || left.createdAt).getTime();
      const rightTime = (right.lastMessageAt || right.createdAt).getTime();
      return rightTime - leftTime;
    });
    response.json({
      conversations: records.slice(0, 100).flatMap(conversation => {
        const other = counterpartByConversation.get(conversation._id);
        if (!other) return [];
        return [{
          id: conversation._id,
          relationship: conversation.relationship,
          createdAt: conversation.createdAt,
          lastMessageAt: conversation.lastMessageAt,
          otherUser: {
            id: other.userId,
            displayName: other.displayNameSnapshot,
            counsellorVerified: other.counsellorVerifiedSnapshot
          }
        }];
      })
    });
  });

  router.get("/:conversationId/messages", async (request, response) => {
    const conversationId = z.string().uuid().safeParse(request.params.conversationId);
    if (!conversationId.success) {
      throw new AppError(400, "invalid_conversation", "The conversation ID is invalid.");
    }

    const parsedLimit = pageSizeSchema.safeParse(request.query.limit ?? 50);
    if (!parsedLimit.success) {
      throw new AppError(400, "invalid_page_size", "Message page size must be from 1 to 100.");
    }
    const cursor = request.query.before === undefined
      ? null
      : parseCursor(request.query.before);
    if (request.query.before !== undefined && !cursor) {
      throw new AppError(400, "invalid_cursor", "The message history cursor is invalid.");
    }

    const membership = await ConversationParticipant.findOne({
      conversationId: conversationId.data,
      userId: request.auth.userId
    }).select("_id").lean().exec();
    if (!membership) {
      throw new AppError(404, "conversation_not_found", "This conversation is unavailable.");
    }

    const filter = { conversationId: conversationId.data };
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$or = [
        { createdAt: { $lt: cursorDate } },
        { createdAt: cursorDate, _id: { $lt: cursor.id } }
      ];
    }
    const found = await ChatMessage.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(parsedLimit.data + 1)
      .lean()
      .exec();
    const hasMore = found.length > parsedLimit.data;
    const newestFirst = found.slice(0, parsedLimit.data);
    const nextCursor = hasMore && newestFirst.length
      ? makeCursor(newestFirst[newestFirst.length - 1])
      : null;
    response.json({
      messages: newestFirst.reverse().map(publicMessage),
      hasMore,
      nextCursor
    });
  });

  router.post("/:conversationId/messages", async (request, response) => {
    const conversationId = z.string().uuid().safeParse(request.params.conversationId);
    if (!conversationId.success) {
      throw new AppError(400, "invalid_conversation", "The conversation ID is invalid.");
    }
    const input = messageSchema.safeParse(request.body);
    if (!input.success) {
      throw new AppError(400, "invalid_message", "Messages must contain 1 to 2000 characters.");
    }

    const now = new Date();
    const message = {
      _id: randomUUID(),
      conversationId: conversationId.data,
      senderUserId: request.auth.userId,
      senderNameSnapshot: request.auth.displayName,
      messageText: input.data.text,
      createdAt: now
    };
    let recipientUserIds = [];
    await database.withTransaction(async session => {
      const membership = await ConversationParticipant.findOne({
        conversationId: conversationId.data,
        userId: request.auth.userId
      }).select("_id").session(session).lean().exec();
      if (!membership) {
        throw new AppError(404, "conversation_not_found", "This conversation is unavailable.");
      }

      const recipients = await ConversationParticipant.find({
        conversationId: conversationId.data,
        userId: { $ne: request.auth.userId }
      }).select("userId").session(session).lean().exec();
      recipientUserIds = recipients.map(participant => participant.userId);
      await ChatMessage.create([message], { session });
      if (recipientUserIds.length) {
        await Notification.create(recipientUserIds.map(userId => ({
          _id: randomUUID(),
          userId,
          type: "chat_message",
          title: "New chat message",
          body: "You received a new message.",
          resourceType: "conversation",
          resourceId: conversationId.data,
          createdAt: now,
          readAt: null
        })), { session, ordered: true });
      }
      await Conversation.updateOne(
        { _id: conversationId.data },
        { $max: { lastMessageAt: now } },
        { session }
      ).exec();
    });

    const io = request.app.get("io");
    const result = publicMessage(message);
    if (io) {
      io.to(`conversation:${conversationId.data}`).emit("message:new", result);
      io.to(`user:${request.auth.userId}`).emit("conversations:changed");
      for (const userId of recipientUserIds) {
        io.to(`user:${userId}`).emit("notifications:changed");
        io.to(`user:${userId}`).emit("conversations:changed");
      }
    }
    response.status(201).json({ message: result });
  });

  return router;
}

module.exports = { createConversationsRouter };
