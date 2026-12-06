const express = require("express");
const { z } = require("zod");
const { AppError } = require("../utils/errors");
const { findPeople, parseSearchParams } = require("../services/search");

const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(80)
}).strict();

function userResponse(user) {
  return {
    id: user._id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    counsellorVerified: user.counsellorVerified,
    emailVerified: Boolean(user.emailVerifiedAt),
    inviteCode: user.inviteCode
  };
}

function createUsersRouter({ database, requireEmailVerified }) {
  const router = express.Router();
  const { User } = database.models;

  router.get("/me", async (request, response) => {
    const user = await User.findOne({
      _id: request.auth.userId,
      disabledAt: null
    }).lean().exec();
    if (!user) {
      throw new AppError(404, "profile_not_found", "Your profile could not be found.");
    }
    response.json({ user: userResponse(user) });
  });

  router.patch("/me", async (request, response) => {
    const parsed = profileSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_request", "Enter a name between 2 and 80 characters.");
    }

    const displayName = parsed.data.displayName.trim();
    const result = await User.findOneAndUpdate(
      { _id: request.auth.userId, disabledAt: null },
      {
        $set: {
          displayName,
          displayNameLower: displayName.toLowerCase(),
          updatedAt: new Date()
        }
      },
      { returnDocument: "after", runValidators: true }
    ).lean().exec();
    if (!result) {
      throw new AppError(404, "profile_not_found", "Your profile could not be found.");
    }
    response.json({ user: userResponse(result) });
  });

  router.get("/search", requireEmailVerified, async (request, response) => {
    const search = parseSearchParams({
      q: request.query.name,
      page: request.query.page,
      limit: request.query.limit ?? 20
    }, { limit: 20 });
    const members = await findPeople(User, request.auth.userId, search);
    response.json({
      members: members.items,
      hasMore: members.hasMore,
      nextPage: members.hasMore ? search.page + 1 : null
    });
  });

  return router;
}

module.exports = { createUsersRouter };
