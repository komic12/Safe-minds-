const express = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

const uuidSchema = z.string().uuid();
const experienceLevels = ["beginner", "intermediate", "advanced", "expert"];
const exchangeMethods = ["teaching", "skill_swap", "both"];

const listingFields = {
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(1).max(2000),
  category: z.string().trim().min(2).max(80),
  experienceLevel: z.enum(experienceLevels),
  exchangeMethod: z.enum(exchangeMethods),
  canTeach: z.string().trim().min(1).max(1000),
  wantsToLearn: z.string().trim().min(1).max(1000)
};

const createListingSchema = z.object(listingFields).strict();
const updateListingSchema = z.object({
  ...Object.fromEntries(
    Object.entries(listingFields).map(([key, schema]) => [key, schema.optional()])
  ),
  status: z.enum(["active", "inactive"]).optional()
}).strict().refine(value => Object.keys(value).length > 0);

const browseSchema = z.object({
  q: z.string().trim().min(2).max(80).optional(),
  category: z.string().trim().min(2).max(80).optional(),
  experienceLevel: z.enum(experienceLevels).optional(),
  exchangeMethod: z.enum(exchangeMethods).optional(),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
}).strict();

const proposalSchema = z.object({
  proposalType: z.enum(["teaching", "skill_swap"]),
  message: z.string().trim().min(1).max(1000),
  offeredSkill: z.string().trim().min(2).max(500).optional()
}).strict().superRefine((proposal, context) => {
  if (proposal.proposalType === "skill_swap" && !proposal.offeredSkill) {
    context.addIssue({
      code: "custom",
      path: ["offeredSkill"],
      message: "Describe the skill you can offer for a swap."
    });
  }
  if (proposal.proposalType === "teaching" && proposal.offeredSkill !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["offeredSkill"],
      message: "An offered skill is only used for skill swaps."
    });
  }
});

const proposalListSchema = z.object({
  status: z.enum(["pending", "accepted", "declined", "withdrawn", "cancelled"]).optional(),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
}).strict();

const proposalActionSchema = z.object({
  action: z.enum(["accept", "decline", "withdraw"])
}).strict();

function providerResponse(user) {
  return {
    id: user._id,
    displayName: user.displayName,
    role: user.role,
    counsellorVerified: Boolean(user.counsellorVerified)
  };
}

function listingResponse(listing, owner, includeOwnerState = false) {
  const result = {
    id: listing._id,
    title: listing.title,
    description: listing.description,
    category: listing.category,
    experienceLevel: listing.experienceLevel,
    exchangeMethod: listing.exchangeMethod,
    canTeach: listing.canTeach,
    wantsToLearn: listing.wantsToLearn,
    status: listing.status,
    createdAt: listing.createdAt,
    updatedAt: listing.updatedAt,
    provider: providerResponse(owner)
  };
  if (includeOwnerState) result.moderationStatus = listing.moderationStatus;
  return result;
}

function listingIdFrom(request) {
  const parsed = uuidSchema.safeParse(request.params.listingId);
  if (!parsed.success) {
    throw new AppError(400, "invalid_listing", "The skill listing ID is invalid.");
  }
  return parsed.data;
}

function proposalIdFrom(request) {
  const parsed = uuidSchema.safeParse(request.params.proposalId);
  if (!parsed.success) {
    throw new AppError(400, "invalid_proposal", "The proposal ID is invalid.");
  }
  return parsed.data;
}

async function findEligibleOwners(User, userIds) {
  if (!userIds.length) return new Map();
  const users = await User.find({
    _id: { $in: userIds },
    disabledAt: null,
    emailVerifiedAt: { $ne: null },
    role: { $in: ["student", "counsellor"] }
  }).select("_id displayName role counsellorVerified").lean().exec();
  return new Map(users.map(user => [user._id, user]));
}

function createSkillsRouter({ database }) {
  const router = express.Router();
  const { SkillListing, SkillExchangeProposal, User, Notification } = database.models;

  router.get("/mine", async (request, response) => {
    const parsed = z.object({
      page: z.coerce.number().int().min(1).max(100).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(20)
    }).strict().safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_pagination", "The listing page is invalid.");
    }

    const { page, limit } = parsed.data;
    const records = await SkillListing.find({
      ownerUserId: request.auth.userId,
      deletedAt: null
    })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .lean()
      .exec();
    const hasMore = records.length > limit;
    const owner = {
      _id: request.auth.userId,
      displayName: request.auth.displayName,
      role: request.auth.role,
      counsellorVerified: request.auth.counsellorVerified
    };
    response.json({
      listings: records.slice(0, limit).map(listing =>
        listingResponse(listing, owner, true)
      ),
      hasMore,
      nextPage: hasMore ? page + 1 : null
    });
  });

  router.get("/", async (request, response) => {
    const parsed = browseSchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_search", "The skill search filters are invalid.");
    }

    const { q, category, experienceLevel, exchangeMethod, page, limit } = parsed.data;
    const filter = {
      status: "active",
      moderationStatus: "approved",
      deletedAt: null
    };
    if (category) filter.categoryKey = category.toLowerCase();
    if (experienceLevel) filter.experienceLevel = experienceLevel;
    if (exchangeMethod === "teaching" || exchangeMethod === "skill_swap") {
      filter.exchangeMethod = { $in: [exchangeMethod, "both"] };
    } else if (exchangeMethod) {
      filter.exchangeMethod = exchangeMethod;
    }
    if (q) filter.$text = { $search: q };

    let query = SkillListing.find(filter);
    if (q) {
      query = query
        .select({ score: { $meta: "textScore" } })
        .sort({ score: { $meta: "textScore" }, createdAt: -1, _id: -1 });
    } else {
      query = query.sort({ createdAt: -1, _id: -1 });
    }
    const records = await query
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .lean()
      .exec();
    const hasMore = records.length > limit;
    const selected = records.slice(0, limit);
    const ownerById = await findEligibleOwners(
      User,
      [...new Set(selected.map(listing => listing.ownerUserId))]
    );
    const listings = selected.flatMap(listing => {
      const owner = ownerById.get(listing.ownerUserId);
      return owner ? [listingResponse(listing, owner)] : [];
    });

    response.json({
      listings,
      hasMore,
      nextPage: hasMore ? page + 1 : null
    });
  });

  router.get("/:listingId", async (request, response) => {
    const listingId = listingIdFrom(request);
    const listing = await SkillListing.findOne({
      _id: listingId,
      status: "active",
      moderationStatus: "approved",
      deletedAt: null
    }).lean().exec();
    if (!listing) {
      throw new AppError(404, "listing_not_found", "This skill listing is unavailable.");
    }
    const ownerById = await findEligibleOwners(User, [listing.ownerUserId]);
    const owner = ownerById.get(listing.ownerUserId);
    if (!owner) {
      throw new AppError(404, "listing_not_found", "This skill listing is unavailable.");
    }
    response.json({ listing: listingResponse(listing, owner) });
  });

  router.post("/", async (request, response) => {
    const parsed = createListingSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "invalid_listing",
        "Check the required skill listing fields and try again."
      );
    }

    const now = new Date();
    const listing = {
      _id: randomUUID(),
      ownerUserId: request.auth.userId,
      ...parsed.data,
      categoryKey: parsed.data.category.toLowerCase(),
      status: "active",
      moderationStatus: "pending",
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    };
    await SkillListing.create(listing);
    response.status(201).json({
      listing: listingResponse(listing, {
        _id: request.auth.userId,
        displayName: request.auth.displayName,
        role: request.auth.role,
        counsellorVerified: request.auth.counsellorVerified
      }, true)
    });
  });

  router.patch("/:listingId", async (request, response) => {
    const listingId = listingIdFrom(request);
    const parsed = updateListingSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_listing", "The skill listing update is invalid.");
    }

    const now = new Date();
    const update = { updatedAt: now };
    let contentChanged = false;
    for (const [key, value] of Object.entries(parsed.data)) {
      update[key] = value;
      if (key !== "status") contentChanged = true;
    }
    if (parsed.data.category !== undefined) {
      update.categoryKey = parsed.data.category.toLowerCase();
    }
    if (contentChanged) update.moderationStatus = "pending";

    let listing;
    await database.withTransaction(async session => {
      listing = await SkillListing.findOneAndUpdate(
        {
          _id: listingId,
          ownerUserId: request.auth.userId,
          deletedAt: null
        },
        { $set: update },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!listing) {
        throw new AppError(404, "listing_not_found", "This skill listing is unavailable.");
      }
      if (contentChanged || parsed.data.status === "inactive") {
        await SkillExchangeProposal.updateMany(
          { listingId, status: "pending" },
          { $set: { status: "cancelled", updatedAt: now } },
          { session, runValidators: true }
        ).exec();
      }
    });

    response.json({
      listing: listingResponse(listing, {
        _id: request.auth.userId,
        displayName: request.auth.displayName,
        role: request.auth.role,
        counsellorVerified: request.auth.counsellorVerified
      }, true)
    });
  });

  router.delete("/:listingId", async (request, response) => {
    const listingId = listingIdFrom(request);
    const now = new Date();
    await database.withTransaction(async session => {
      const deleted = await SkillListing.findOneAndUpdate(
        {
          _id: listingId,
          ownerUserId: request.auth.userId,
          deletedAt: null
        },
        { $set: { status: "inactive", deletedAt: now, updatedAt: now } },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!deleted) {
        throw new AppError(404, "listing_not_found", "This skill listing is unavailable.");
      }
      await SkillExchangeProposal.updateMany(
        { listingId, status: "pending" },
        { $set: { status: "cancelled", updatedAt: now } },
        { session, runValidators: true }
      ).exec();
    });
    response.status(204).end();
  });

  router.post("/:listingId/proposals", async (request, response) => {
    const listingId = listingIdFrom(request);
    const parsed = proposalSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_proposal", "The skill exchange proposal is invalid.");
    }

    let proposal;
    let recipient;
    const now = new Date();
    try {
      await database.withTransaction(async session => {
        const listing = await SkillListing.findOne({
          _id: listingId,
          status: "active",
          moderationStatus: "approved",
          deletedAt: null
        }).session(session).lean().exec();
        if (!listing) {
          throw new AppError(404, "listing_not_found", "This skill listing is unavailable.");
        }
        if (listing.ownerUserId === request.auth.userId) {
          throw new AppError(400, "own_listing", "You cannot propose to your own listing.");
        }
        const methodAllowed = listing.exchangeMethod === "both" ||
          listing.exchangeMethod === parsed.data.proposalType;
        if (!methodAllowed) {
          throw new AppError(
            409,
            "proposal_method_unavailable",
            "This listing does not accept that exchange method."
          );
        }
        recipient = await User.findOne({
          _id: listing.ownerUserId,
          disabledAt: null,
          emailVerifiedAt: { $ne: null },
          role: { $in: ["student", "counsellor"] }
        }).select("_id").session(session).lean().exec();
        if (!recipient) {
          throw new AppError(404, "listing_not_found", "This skill listing is unavailable.");
        }

        proposal = {
          _id: randomUUID(),
          listingId,
          proposerUserId: request.auth.userId,
          recipientUserId: recipient._id,
          proposalType: parsed.data.proposalType,
          message: parsed.data.message,
          offeredSkill: parsed.data.offeredSkill || null,
          status: "pending",
          createdAt: now,
          updatedAt: now
        };
        await SkillExchangeProposal.create([proposal], { session });
        await Notification.create([{
          _id: randomUUID(),
          userId: recipient._id,
          type: "skill_exchange_proposal",
          title: "New skill exchange proposal",
          body: `${request.auth.displayName} sent you a skill exchange proposal.`,
          resourceType: "skill_exchange_proposal",
          resourceId: proposal._id,
          createdAt: now,
          readAt: null
        }], { session });
      });
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(
          409,
          "proposal_pending",
          "You already have a pending proposal for this listing."
        );
      }
      throw error;
    }

    const io = request.app.get("io");
    if (io) io.to(`user:${recipient._id}`).emit("notifications:changed");
    response.status(201).json({
      proposal: {
        id: proposal._id,
        listingId: proposal.listingId,
        proposalType: proposal.proposalType,
        status: proposal.status,
        createdAt: proposal.createdAt
      }
    });
  });

  return router;
}

function createSkillExchangeProposalsRouter({ database }) {
  const router = express.Router();
  const { SkillListing, SkillExchangeProposal, User, Notification } = database.models;

  router.get("/", async (request, response) => {
    const parsed = proposalListSchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(400, "invalid_pagination", "The proposal filters are invalid.");
    }

    const { status, page, limit } = parsed.data;
    const filter = {
      $or: [
        { proposerUserId: request.auth.userId },
        { recipientUserId: request.auth.userId }
      ]
    };
    if (status) filter.status = status;
    const records = await SkillExchangeProposal.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .lean()
      .exec();
    const hasMore = records.length > limit;
    const selected = records.slice(0, limit);
    const [users, listings] = await Promise.all([
      User.find({
        _id: {
          $in: [...new Set(selected.flatMap(proposal => [
            proposal.proposerUserId,
            proposal.recipientUserId
          ]))]
        },
        disabledAt: null
      }).select("_id displayName role counsellorVerified").lean().exec(),
      SkillListing.find({
        _id: { $in: [...new Set(selected.map(proposal => proposal.listingId))] }
      }).select("_id title").lean().exec()
    ]);
    const usersById = new Map(users.map(user => [user._id, user]));
    const listingsById = new Map(listings.map(listing => [listing._id, listing]));

    response.json({
      proposals: selected.map(proposal => ({
        id: proposal._id,
        listing: listingsById.has(proposal.listingId)
          ? {
            id: proposal.listingId,
            title: listingsById.get(proposal.listingId).title
          }
          : null,
        proposer: usersById.has(proposal.proposerUserId)
          ? providerResponse(usersById.get(proposal.proposerUserId))
          : null,
        recipient: usersById.has(proposal.recipientUserId)
          ? providerResponse(usersById.get(proposal.recipientUserId))
          : null,
        proposalType: proposal.proposalType,
        message: proposal.message,
        offeredSkill: proposal.offeredSkill,
        status: proposal.status,
        isProposer: proposal.proposerUserId === request.auth.userId,
        isRecipient: proposal.recipientUserId === request.auth.userId,
        createdAt: proposal.createdAt,
        updatedAt: proposal.updatedAt
      })),
      hasMore,
      nextPage: hasMore ? page + 1 : null
    });
  });

  router.patch("/:proposalId", async (request, response) => {
    const proposalId = proposalIdFrom(request);
    const parsed = proposalActionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(400, "invalid_proposal_action", "The proposal action is invalid.");
    }

    let updatedProposal;
    let notifyUserId = null;
    let notificationType = null;
    let notificationTitle = null;
    let notificationBody = null;
    const now = new Date();

    await database.withTransaction(async session => {
      const proposal = await SkillExchangeProposal.findById(proposalId)
        .session(session)
        .lean()
        .exec();
      if (!proposal) {
        throw new AppError(404, "proposal_not_found", "This proposal is unavailable.");
      }

      const action = parsed.data.action;
      const isProposer = proposal.proposerUserId === request.auth.userId;
      const isRecipient = proposal.recipientUserId === request.auth.userId;
      if (!isProposer && !isRecipient) {
        throw new AppError(404, "proposal_not_found", "This proposal is unavailable.");
      }
      if ((action === "accept" || action === "decline") && !isRecipient) {
        throw new AppError(403, "forbidden", "Only the proposal recipient can respond.");
      }
      if (action === "withdraw" && !isProposer) {
        throw new AppError(403, "forbidden", "Only the proposer can withdraw this proposal.");
      }
      if (proposal.status !== "pending") {
        throw new AppError(409, "proposal_not_pending", "This proposal is no longer pending.");
      }

      const nextStatus = {
        accept: "accepted",
        decline: "declined",
        withdraw: "withdrawn"
      }[action];
      const ownerField = action === "withdraw" ? "proposerUserId" : "recipientUserId";
      updatedProposal = await SkillExchangeProposal.findOneAndUpdate(
        {
          _id: proposalId,
          [ownerField]: request.auth.userId,
          status: "pending"
        },
        { $set: { status: nextStatus, updatedAt: now } },
        { session, returnDocument: "after", runValidators: true }
      ).lean().exec();
      if (!updatedProposal) {
        throw new AppError(409, "proposal_not_pending", "This proposal is no longer pending.");
      }

      if (action === "accept" || action === "decline") {
        notifyUserId = proposal.proposerUserId;
        notificationType = "skill_exchange_response";
        notificationTitle = action === "accept"
          ? "Skill exchange proposal accepted"
          : "Skill exchange proposal declined";
        notificationBody = action === "accept"
          ? "Your skill exchange proposal was accepted."
          : "Your skill exchange proposal was declined.";
        await Notification.create([{
          _id: randomUUID(),
          userId: notifyUserId,
          type: notificationType,
          title: notificationTitle,
          body: notificationBody,
          resourceType: "skill_exchange_proposal",
          resourceId: proposal._id,
          createdAt: now,
          readAt: null
        }], { session });
      }
    });

    const io = request.app.get("io");
    if (io && notifyUserId) io.to(`user:${notifyUserId}`).emit("notifications:changed");
    response.json({
      proposal: {
        id: updatedProposal._id,
        status: updatedProposal.status,
        updatedAt: updatedProposal.updatedAt
      }
    });
  });

  return router;
}

module.exports = {
  createSkillsRouter,
  createSkillExchangeProposalsRouter
};
