const { z } = require("zod");
const { AppError } = require("../utils/errors");

const searchParamsSchema = z.object({
  q: z.string().trim().min(2).max(100),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(20).default(5)
}).strict();

function parseSearchParams(query, defaults = {}) {
  const parsed = searchParamsSchema.safeParse({
    q: query.q,
    page: query.page ?? 1,
    limit: query.limit ?? defaults.limit ?? 5
  });
  if (!parsed.success) {
    throw new AppError(400, "invalid_search", "Search text must be 2 to 100 characters.");
  }

  const words = parsed.data.q.match(/[\p{L}\p{N}]+/gu) || [];
  if (!words.length) {
    throw new AppError(400, "invalid_search", "Enter at least one word to search.");
  }

  return {
    ...parsed.data,
    namePrefix: parsed.data.q.toLowerCase(),
    textQuery: words.slice(0, 8).join(" ")
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findPeople(User, userId, search) {
  const found = await User.find({
    _id: { $ne: userId },
    disabledAt: null,
    emailVerifiedAt: { $ne: null },
    displayNameLower: { $regex: `^${escapeRegex(search.namePrefix)}` }
  })
    .select("displayName role counsellorVerified displayNameLower")
    .sort({ displayNameLower: 1, _id: 1 })
    .skip((search.page - 1) * search.limit)
    .limit(search.limit + 1)
    .lean()
    .exec();
  const hasMore = found.length > search.limit;
  return {
    items: found.slice(0, search.limit).map(user => ({
      id: user._id,
      displayName: user.displayName,
      role: user.role,
      counsellorVerified: user.counsellorVerified
    })),
    hasMore
  };
}

async function findCommunityPosts(CommunityPost, search) {
  const found = await CommunityPost.find({
    $text: { $search: search.textQuery },
    status: "published",
    deletedAt: null
  })
    .select("authorUserId authorDisplayName body createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .skip((search.page - 1) * search.limit)
    .limit(search.limit + 1)
    .lean()
    .exec();
  const hasMore = found.length > search.limit;
  return {
    items: found.slice(0, search.limit).map(post => ({
      id: post._id,
      author: { id: post.authorUserId, displayName: post.authorDisplayName },
      preview: post.body.slice(0, 240),
      createdAt: post.createdAt
    })),
    hasMore
  };
}

module.exports = {
  escapeRegex,
  findCommunityPosts,
  findPeople,
  parseSearchParams
};
