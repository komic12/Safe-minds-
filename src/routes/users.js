const express = require("express");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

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

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createUsersRouter({ database }) {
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

  router.get("/search", async (request, response) => {
    const rawName = typeof request.query.name === "string"
      ? request.query.name.trim().toLowerCase()
      : "";
    if (
      rawName.length < 2 ||
      rawName.length > 80 ||
      /[\\%_]/.test(rawName)
    ) {
      throw new AppError(
        400,
        "invalid_search",
        "Search text must be 2 to 80 characters and cannot contain wildcard characters."
      );
    }

    const members = await User.find({
      _id: { $ne: request.auth.userId },
      disabledAt: null,
      displayNameLower: { $regex: `^${escapeRegex(rawName)}` }
    }).select("displayName role counsellorVerified displayNameLower")
      .sort({ displayNameLower: 1 })
      .limit(20)
      .lean()
      .exec();
    response.json({
      members: members.map(user => ({
        id: user._id,
        displayName: user.displayName,
        role: user.role,
        counsellorVerified: user.counsellorVerified
      }))
    });
  });

  return router;
}

module.exports = { createUsersRouter };
