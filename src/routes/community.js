const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");
const { findCommunityPosts, findPeople, parseSearchParams } = require("../services/search");

const postBodySchema = z.object({
  body: z.string().trim().min(1).max(3000)
}).strict();
const commentBodySchema = z.object({
  body: z.string().trim().min(1).max(1200),
  parentCommentId: z.string().uuid().nullable().optional()
}).strict();
const reactionSchema = z.object({
  type: z.enum(["proud", "congratulations", "keep_going", "inspiring", "well_done"])
}).strict();
const reportSchema = z.object({
  targetType: z.enum(["post", "comment"]),
  targetId: z.string().uuid(),
  reason: z.enum(["harassment", "spam", "misinformation", "unsafe_content", "other"]),
  details: z.string().trim().max(1000).default("")
}).strict();
const pageSizeSchema = z.coerce.number().int().min(1).max(50).default(20);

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

function makeCursor(record) {
  return Buffer.from(JSON.stringify({
    createdAt: new Date(record.createdAt).toISOString(),
    id: record._id
  })).toString("base64url");
}

function createCommunityRouter({ database }) {
  const router = express.Router();
  const {
    CommunityPost,
    CommunityComment,
    CommunityReaction,
    CommunityReport,
    Notification,
    User
  } = database.models;

  router.get("/search", async (request, response) => {
    const search = parseSearchParams(request.query, { limit: 10 });
    const [communityPosts, people] = await Promise.all([
      findCommunityPosts(CommunityPost, search),
      findPeople(User, request.auth.userId, search)
    ]);
    response.json({
      query: search.q,
      posts: communityPosts.items,
      members: people.items,
      pagination: {
        page: search.page,
        limit: search.limit,
        postsHasMore: communityPosts.hasMore,
        membersHasMore: people.hasMore,
        hasMore: communityPosts.hasMore || people.hasMore
      }
    });
  });

  async function findPublishedPost(postId, session) {
    let query = CommunityPost.findOne({
      _id: postId,
      status: "published",
      deletedAt: null
    });
    if (session) query = query.session(session);
    return query.lean().exec();
  }

  async function mapPosts(posts, userId) {
    if (!posts.length) return [];
    const postIds = posts.map(post => post._id);
    const [reactionCounts, commentCounts, ownReactions] = await Promise.all([
      CommunityReaction.aggregate([
        { $match: { postId: { $in: postIds } } },
        { $group: { _id: { postId: "$postId", type: "$type" }, count: { $sum: 1 } } }
      ]).exec(),
      CommunityComment.aggregate([
        {
          $match: {
            postId: { $in: postIds },
            status: "published",
            deletedAt: null
          }
        },
        { $group: { _id: "$postId", count: { $sum: 1 } } }
      ]).exec(),
      CommunityReaction.find({ postId: { $in: postIds }, userId })
        .select("postId type")
        .lean()
        .exec()
    ]);

    const reactionsByPost = new Map();
    for (const reaction of reactionCounts) {
      const byType = reactionsByPost.get(reaction._id.postId) || {};
      byType[reaction._id.type] = reaction.count;
      reactionsByPost.set(reaction._id.postId, byType);
    }
    const commentsByPost = new Map(commentCounts.map(item => [item._id, item.count]));
    const ownReactionByPost = new Map(ownReactions.map(item => [item.postId, item.type]));

    return posts.map(post => ({
      id: post._id,
      author: { id: post.authorUserId, displayName: post.authorDisplayName },
      body: post.body,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      edited: Boolean(post.editedAt),
      isAuthor: post.authorUserId === userId,
      reactions: reactionsByPost.get(post._id) || {},
      myReaction: ownReactionByPost.get(post._id) || null,
      commentCount: commentsByPost.get(post._id) || 0
    }));
  }

  router.get("/posts", async (request, response) => {
    const parsedLimit = pageSizeSchema.safeParse(request.query.limit ?? 20);
    const cursor = request.query.before === undefined
      ? null
      : parseCursor(request.query.before);
    if (!parsedLimit.success || (request.query.before !== undefined && !cursor)) {
      throw new AppError(400, "invalid_page", "The feed page request is invalid.");
    }

    const filter = { status: "published", deletedAt: null };
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$or = [
        { createdAt: { $lt: cursorDate } },
        { createdAt: cursorDate, _id: { $lt: cursor.id } }
      ];
    }
    const found = await CommunityPost.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(parsedLimit.data + 1)
      .lean()
      .exec();
    const hasMore = found.length > parsedLimit.data;
    const page = found.slice(0, parsedLimit.data);
    response.json({
      posts: await mapPosts(page, request.auth.userId),
      hasMore,
      nextCursor: hasMore && page.length ? makeCursor(page[page.length - 1]) : null
    });
  });

  router.get("/posts/:postId", async (request, response) => {
    const postId = z.string().uuid().safeParse(request.params.postId);
    if (!postId.success) {
      throw new AppError(400, "invalid_post", "The post ID is invalid.");
    }
    const post = await findPublishedPost(postId.data);
    if (!post) {
      throw new AppError(404, "post_not_found", "This post is unavailable.");
    }
    response.json({ post: (await mapPosts([post], request.auth.userId))[0] });
  });

  router.post("/posts", async (request, response) => {
    const parsed = postBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_post", "Posts must contain 1 to 3000 characters.");
    }
    const now = new Date();
    const post = await CommunityPost.create({
      _id: randomUUID(),
      authorUserId: request.auth.userId,
      authorDisplayName: request.auth.displayName,
      body: parsed.data.body,
      status: "published",
      createdAt: now,
      updatedAt: now,
      editedAt: null,
      deletedAt: null
    });
    const io = request.app.get("io");
    if (io) io.to("community:feed").emit("community:changed");
    response.status(201).json({
      post: (await mapPosts([post.toObject()], request.auth.userId))[0]
    });
  });

  router.patch("/posts/:postId", async (request, response) => {
    const postId = z.string().uuid().safeParse(request.params.postId);
    const parsed = postBodySchema.safeParse(request.body);
    if (!postId.success || !parsed.success) {
      throw new AppError(400, "invalid_post", "The post ID or text is invalid.");
    }
    const now = new Date();
    const updated = await CommunityPost.findOneAndUpdate(
      {
        _id: postId.data,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { body: parsed.data.body, updatedAt: now, editedAt: now } },
      { returnDocument: "after", runValidators: true }
    ).lean().exec();
    if (!updated) {
      throw new AppError(404, "post_not_found", "This post is unavailable.");
    }
    const io = request.app.get("io");
    if (io) io.to("community:feed").emit("community:changed");
    response.json({ post: (await mapPosts([updated], request.auth.userId))[0] });
  });

  router.delete("/posts/:postId", async (request, response) => {
    const postId = z.string().uuid().safeParse(request.params.postId);
    if (!postId.success) {
      throw new AppError(400, "invalid_post", "The post ID is invalid.");
    }
    const now = new Date();
    const removed = await CommunityPost.findOneAndUpdate(
      {
        _id: postId.data,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { status: "removed", deletedAt: now, updatedAt: now } },
      { returnDocument: "after" }
    ).lean().exec();
    if (!removed) {
      throw new AppError(404, "post_not_found", "This post is unavailable.");
    }
    const io = request.app.get("io");
    if (io) io.to("community:feed").emit("community:changed");
    response.status(204).end();
  });

  router.get("/posts/:postId/comments", async (request, response) => {
    const postId = z.string().uuid().safeParse(request.params.postId);
    const parsedLimit = pageSizeSchema.safeParse(request.query.limit ?? 30);
    const cursor = request.query.after === undefined
      ? null
      : parseCursor(request.query.after);
    if (
      !postId.success ||
      !parsedLimit.success ||
      (request.query.after !== undefined && !cursor)
    ) {
      throw new AppError(400, "invalid_page", "The comments request is invalid.");
    }
    if (!(await findPublishedPost(postId.data))) {
      throw new AppError(404, "post_not_found", "This post is unavailable.");
    }
    const filter = { postId: postId.data, status: "published", deletedAt: null };
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      filter.$or = [
        { createdAt: { $gt: cursorDate } },
        { createdAt: cursorDate, _id: { $gt: cursor.id } }
      ];
    }
    const found = await CommunityComment.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .limit(parsedLimit.data + 1)
      .lean()
      .exec();
    const hasMore = found.length > parsedLimit.data;
    const page = found.slice(0, parsedLimit.data);
    response.json({
      comments: page.map(comment => ({
        id: comment._id,
        postId: comment.postId,
        parentCommentId: comment.parentCommentId,
        author: { id: comment.authorUserId, displayName: comment.authorDisplayName },
        body: comment.body,
        createdAt: comment.createdAt,
        isAuthor: comment.authorUserId === request.auth.userId
      })),
      hasMore,
      nextCursor: hasMore && page.length ? makeCursor(page[page.length - 1]) : null
    });
  });

  router.post("/posts/:postId/comments", async (request, response) => {
    const postId = z.string().uuid().safeParse(request.params.postId);
    const parsed = commentBodySchema.safeParse(request.body);
    if (!postId.success || !parsed.success) {
      throw new AppError(400, "invalid_comment", "The post or comment text is invalid.");
    }

    let comment;
    let notifiedUserIds = [];
    await database.withTransaction(async session => {
      const post = await findPublishedPost(postId.data, session);
      if (!post) {
        throw new AppError(404, "post_not_found", "This post is unavailable.");
      }
      const recipientIds = new Set([post.authorUserId]);
      if (parsed.data.parentCommentId) {
        const parent = await CommunityComment.findOne({
          _id: parsed.data.parentCommentId,
          postId: postId.data,
          parentCommentId: null,
          status: "published",
          deletedAt: null
        }).session(session).lean().exec();
        if (!parent) {
          throw new AppError(404, "comment_not_found", "The comment being replied to is unavailable.");
        }
        recipientIds.add(parent.authorUserId);
      }

      const now = new Date();
      comment = {
        _id: randomUUID(),
        postId: postId.data,
        parentCommentId: parsed.data.parentCommentId || null,
        authorUserId: request.auth.userId,
        authorDisplayName: request.auth.displayName,
        body: parsed.data.body,
        status: "published",
        createdAt: now,
        updatedAt: now,
        deletedAt: null
      };
      await CommunityComment.create([comment], { session });
      const notifications = [...recipientIds]
        .filter(userId => userId !== request.auth.userId)
        .map(userId => ({
          _id: randomUUID(),
          userId,
          type: "community_comment",
          title: "New community comment",
          body: `${request.auth.displayName} commented on a post you follow.`,
          resourceType: "community_post",
          resourceId: postId.data,
          createdAt: now,
          readAt: null
        }));
      if (notifications.length) {
        await Notification.create(notifications, { session, ordered: true });
        notifiedUserIds = notifications.map(notification => notification.userId);
      }
    });

    const io = request.app.get("io");
    if (io) {
      io.to("community:feed").emit("community:changed");
      for (const userId of notifiedUserIds) {
        io.to(`user:${userId}`).emit("notifications:changed");
      }
    }
    response.status(201).json({
      comment: {
        id: comment._id,
        postId: comment.postId,
        parentCommentId: comment.parentCommentId,
        author: { id: comment.authorUserId, displayName: comment.authorDisplayName },
        body: comment.body,
        createdAt: comment.createdAt,
        isAuthor: true
      }
    });
  });

  router.delete("/comments/:commentId", async (request, response) => {
    const commentId = z.string().uuid().safeParse(request.params.commentId);
    if (!commentId.success) {
      throw new AppError(400, "invalid_comment", "The comment ID is invalid.");
    }
    const now = new Date();
    const removed = await CommunityComment.findOneAndUpdate(
      {
        _id: commentId.data,
        authorUserId: request.auth.userId,
        status: "published",
        deletedAt: null
      },
      { $set: { status: "removed", deletedAt: now, updatedAt: now } },
      { returnDocument: "after" }
    ).lean().exec();
    if (!removed) {
      throw new AppError(404, "comment_not_found", "This comment is unavailable.");
    }
    const io = request.app.get("io");
    if (io) io.to("community:feed").emit("community:changed");
    response.status(204).end();
  });

  router.post("/posts/:postId/reactions", async (request, response) => {
    const postId = z.string().uuid().safeParse(request.params.postId);
    const parsed = reactionSchema.safeParse(request.body);
    if (!postId.success || !parsed.success) {
      throw new AppError(400, "invalid_reaction", "Choose a valid reaction.");
    }

    let myReaction;
    let notifyAuthor = false;
    let notifyUserId = null;
    const now = new Date();
    await database.withTransaction(async session => {
      const post = await findPublishedPost(postId.data, session);
      if (!post) {
        throw new AppError(404, "post_not_found", "This post is unavailable.");
      }
      const existing = await CommunityReaction.findOne({
        postId: postId.data,
        userId: request.auth.userId
      }).session(session).lean().exec();
      if (existing?.type === parsed.data.type) {
        await CommunityReaction.deleteOne({ _id: existing._id }, { session }).exec();
        myReaction = null;
      } else if (existing) {
        await CommunityReaction.updateOne(
          { _id: existing._id },
          { $set: { type: parsed.data.type, createdAt: now } },
          { session, runValidators: true }
        ).exec();
        myReaction = parsed.data.type;
      } else {
        await CommunityReaction.create([{
          _id: randomUUID(),
          postId: postId.data,
          userId: request.auth.userId,
          type: parsed.data.type,
          createdAt: now
        }], { session });
        myReaction = parsed.data.type;
        notifyAuthor = post.authorUserId !== request.auth.userId;
        if (notifyAuthor) {
          notifyUserId = post.authorUserId;
          await Notification.create([{
            _id: randomUUID(),
            userId: post.authorUserId,
            type: "community_reaction",
            title: "Someone appreciated your post",
            body: `${request.auth.displayName} reacted to your post.`,
            resourceType: "community_post",
            resourceId: postId.data,
            createdAt: now,
            readAt: null
          }], { session });
        }
      }
    });

    const io = request.app.get("io");
    if (io) {
      io.to("community:feed").emit("community:changed");
      if (notifyAuthor && notifyUserId) {
        io.to(`user:${notifyUserId}`).emit("notifications:changed");
      }
    }
    response.json({ myReaction });
  });

  router.post("/reports", async (request, response) => {
    const parsed = reportSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_report", "Provide a valid report reason and target.");
    }
    if (parsed.data.targetType === "post") {
      if (!(await findPublishedPost(parsed.data.targetId))) {
        throw new AppError(404, "content_not_found", "This content is unavailable.");
      }
    } else {
      const comment = await CommunityComment.findOne({
        _id: parsed.data.targetId,
        status: "published",
        deletedAt: null
      }).select("_id postId").lean().exec();
      if (!comment || !(await findPublishedPost(comment.postId))) {
        throw new AppError(404, "content_not_found", "This content is unavailable.");
      }
    }

    try {
      const report = await CommunityReport.create({
        _id: randomUUID(),
        reporterUserId: request.auth.userId,
        ...parsed.data,
        status: "pending",
        resolutionNote: "",
        reviewedByUserId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        resolvedAt: null
      });
      response.status(201).json({ reportId: report._id, status: report.status });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, "duplicate_report", "You have already reported this content.");
      }
      throw error;
    }
  });

  return router;
}

module.exports = { createCommunityRouter };
