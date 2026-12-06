const express = require("express");
const { findCommunityPosts, findPeople, parseSearchParams } = require("../services/search");

function createSearchRouter({ database }) {
  const router = express.Router();
  const { User, CommunityPost } = database.models;

  router.get("/", async (request, response) => {
    const search = parseSearchParams(request.query);
    const [people, communityPosts] = await Promise.all([
      findPeople(User, request.auth.userId, search),
      findCommunityPosts(CommunityPost, search)
    ]);

    response.json({
      query: search.q,
      results: {
        people: people.items,
        communityPosts: communityPosts.items
      },
      pagination: {
        page: search.page,
        limit: search.limit,
        peopleHasMore: people.hasMore,
        communityPostsHasMore: communityPosts.hasMore,
        hasMore: people.hasMore || communityPosts.hasMore
      }
    });
  });

  return router;
}

module.exports = { createSearchRouter };
