const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");
const { escapeRegex } = require("../services/search");

const messageSchema = z.object({
  text: z.string().trim().min(1).max(2000)
}).strict();
const pageSizeSchema = z.coerce.number().int().min(1).max(100).default(50);
const conversationSearchSchema = z.object({
  q: z.string().trim().min(2).max(80),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
}).strict();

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

async function latestMessagesByConversation(ChatMessage, conversationIds) {
  if (!conversationIds.length) return new Map();
  const latest = await ChatMessage.aggregate([
    { $match: { conversationId: { $in: conversationIds } } },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: "$conversationId",
        text: { $first: "$messageText" },
        createdAt: { $first: "$createdAt" }
      }
    }
  ]).exec();
  return new Map(latest.map(message => [
    message._id,
    { text: message.text, createdAt: message.createdAt }
  ]));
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

function createConversationsRouter({ database, requireEmailVerified }) {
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
    const conversations = records.slice(0, 100).flatMap(conversation => {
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
      });
    const latestMessages = await latestMessagesByConversation(
      ChatMessage,
      conversations.map(conversation => conversation.id)
    );
    response.json({
      conversations: conversations.map(conversation => ({
        ...conversation,
        lastMessage: latestMessages.get(conversation.id) || null
      }))
    });
  });

  router.get("/search", requireEmailVerified, async (request, response) => {
    const parsed = conversationSearchSchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_search", "Conversation search text must be 2 to 80 characters.");
    }
    const offset = (parsed.data.page - 1) * parsed.data.limit;
    const found = await ConversationParticipant.aggregate([
      { $match: { userId: request.auth.userId } },
      {
        $lookup: {
          from: ConversationParticipant.collection.name,
          let: { conversationId: "$conversationId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$conversationId", "$$conversationId"] },
                    { $ne: ["$userId", request.auth.userId] },
                    {
                      $regexMatch: {
                        input: "$displayNameSnapshot",
                        regex: `^${escapeRegex(parsed.data.q)}`,
                        options: "i"
                      }
                    }
                  ]
                }
              }
            },
            {
              $project: {
                userId: 1,
                displayNameSnapshot: 1,
                counsellorVerifiedSnapshot: 1
              }
            },
            { $limit: 1 }
          ],
          as: "counterpart"
        }
      },
      { $unwind: "$counterpart" },
      {
        $lookup: {
          from: Conversation.collection.name,
          localField: "conversationId",
          foreignField: "_id",
          as: "conversation"
        }
      },
      { $unwind: "$conversation" },
      {
        $sort: {
          "conversation.lastMessageAt": -1,
          "conversation.createdAt": -1,
          conversationId: 1
        }
      },
      { $skip: offset },
      { $limit: parsed.data.limit + 1 },
      {
        $project: {
          _id: 0,
          id: "$conversation._id",
          relationship: "$conversation.relationship",
          createdAt: "$conversation.createdAt",
          lastMessageAt: "$conversation.lastMessageAt",
          otherUser: {
            id: "$counterpart.userId",
            displayName: "$counterpart.displayNameSnapshot",
            counsellorVerified: "$counterpart.counsellorVerifiedSnapshot"
          }
        }
      }
    ]).exec();
    const hasMore = found.length > parsed.data.limit;
    const conversations = found.slice(0, parsed.data.limit);
    const latestMessages = await latestMessagesByConversation(
      ChatMessage,
      conversations.map(conversation => conversation.id)
    );
    response.json({
      conversations: conversations.map(conversation => ({
        ...conversation,
        lastMessage: latestMessages.get(conversation.id) || null
      })),
      hasMore,
      nextPage: hasMore ? parsed.data.page + 1 : null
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
