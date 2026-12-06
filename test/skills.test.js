const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");

after(stopTestMongo);

function listingInput(overrides = {}) {
  return {
    title: "Beginner guitar lessons",
    description: "Learn basic chords and practice routines.",
    category: "Music",
    experienceLevel: "intermediate",
    exchangeMethod: "both",
    canTeach: "Basic guitar chords and rhythm.",
    wantsToLearn: "Music theory and songwriting.",
    ...overrides
  };
}

async function approveListing(agent, csrfToken, listingId, action = "approve") {
  return agent.patch(`/api/admin/skills/${listingId}/moderation`)
    .set("X-CSRF-Token", csrfToken)
    .send({ action, reason: "Reviewed for the test." });
}

test("students and counsellors can create and browse moderated listings", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const student = await insertUser(context.database, {
    email: "skill-student@example.test",
    displayName: "Skill Student"
  });
  const counsellor = await insertUser(context.database, {
    email: "skill-counsellor@example.test",
    displayName: "Skill Counsellor",
    role: "counsellor"
  });
  const admin = await insertUser(context.database, {
    email: "skill-admin@example.test",
    displayName: "Skill Admin",
    role: "admin"
  });
  const unverified = await insertUser(context.database, {
    email: "skill-unverified@example.test"
  });
  const { agent: studentAgent, csrfToken: studentCsrf } =
    await createSignedInAgent(context, student);
  const { agent: counsellorAgent, csrfToken: counsellorCsrf } =
    await createSignedInAgent(context, counsellor);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);
  const { agent: unverifiedAgent, csrfToken: unverifiedCsrf } =
    await createSignedInAgent(context, unverified);
  await context.database.models.User.updateOne(
    { _id: unverified.id },
    { $set: { emailVerifiedAt: null } }
  ).exec();

  const studentListing = await studentAgent.post("/api/skills")
    .set("X-CSRF-Token", studentCsrf)
    .send(listingInput());
  assert.equal(studentListing.status, 201);
  assert.equal(studentListing.body.listing.moderationStatus, "pending");
  assert.equal(studentListing.body.listing.provider.id, student.id);
  assert.equal("email" in studentListing.body.listing.provider, false);
  assert.equal("inviteCode" in studentListing.body.listing.provider, false);

  const counsellorListing = await counsellorAgent.post("/api/skills")
    .set("X-CSRF-Token", counsellorCsrf)
    .send(listingInput({
      title: "Skill swapping: watercolor for guitar",
      exchangeMethod: "skill_swap"
    }));
  assert.equal(counsellorListing.status, 201);
  assert.equal(counsellorListing.body.listing.provider.role, "counsellor");
  const counsellorEdit = await counsellorAgent.patch(
    `/api/skills/${counsellorListing.body.listing.id}`
  ).set("X-CSRF-Token", counsellorCsrf).send({
    description: "Updated skill swap listing."
  });
  assert.equal(counsellorEdit.status, 200);
  assert.equal(counsellorEdit.body.listing.description, "Updated skill swap listing.");

  const massAssignment = await studentAgent.post("/api/skills")
    .set("X-CSRF-Token", studentCsrf)
    .send(listingInput({ ownerUserId: counsellor.id, moderationStatus: "approved" }));
  assert.equal(massAssignment.status, 400);

  const invalidEnum = await studentAgent.post("/api/skills")
    .set("X-CSRF-Token", studentCsrf)
    .send(listingInput({ experienceLevel: "guru" }));
  assert.equal(invalidEnum.status, 400);

  const unverifiedResponse = await unverifiedAgent.post("/api/skills")
    .set("X-CSRF-Token", unverifiedCsrf)
    .send(listingInput());
  assert.equal(unverifiedResponse.status, 403);

  const pendingBrowse = await studentAgent.get("/api/skills");
  assert.equal(pendingBrowse.status, 200);
  assert.deepEqual(pendingBrowse.body.listings, []);
  assert.equal((await studentAgent.get("/api/skills/not-a-uuid")).status, 400);

  assert.equal(
    (await approveListing(adminAgent, adminCsrf, studentListing.body.listing.id)).status,
    200
  );
  assert.equal(
    (await approveListing(adminAgent, adminCsrf, counsellorListing.body.listing.id)).status,
    200
  );

  for (const agent of [studentAgent, counsellorAgent]) {
    const browse = await agent.get("/api/skills?q=guitar&category=music&limit=1");
    assert.equal(browse.status, 200);
    assert.equal(browse.body.listings.length, 1);
    assert.equal(browse.body.listings[0].title, "Beginner guitar lessons");
    assert.equal(browse.body.listings[0].provider.email, undefined);
    assert.equal(browse.body.hasMore, true);
    assert.equal(browse.body.nextPage, 2);
  }

  const details = await counsellorAgent.get(
    `/api/skills/${studentListing.body.listing.id}`
  );
  assert.equal(details.status, 200);
  assert.equal(details.body.listing.provider.displayName, student.displayName);
  assert.equal(details.body.listing.provider.email, undefined);

  const mine = await studentAgent.get("/api/skills/mine");
  assert.equal(mine.status, 200);
  assert.equal(mine.body.listings[0].moderationStatus, "approved");
});

test("exchange-method filters include both-compatible listings and preserve other filters", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "method-filter-owner@example.test"
  });
  const admin = await insertUser(context.database, {
    email: "method-filter-admin@example.test",
    role: "admin"
  });
  const { agent: ownerAgent, csrfToken: ownerCsrf } =
    await createSignedInAgent(context, owner);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);

  const listingIds = new Map();
  for (const exchangeMethod of ["teaching", "skill_swap", "both"]) {
    const response = await ownerAgent.post("/api/skills")
      .set("X-CSRF-Token", ownerCsrf)
      .send(listingInput({
        title: `Guitar lessons ${exchangeMethod}`,
        category: "Music",
        experienceLevel: "intermediate",
        exchangeMethod
      }));
    assert.equal(response.status, 201);
    listingIds.set(exchangeMethod, response.body.listing.id);
    const approved = await approveListing(
      adminAgent,
      adminCsrf,
      response.body.listing.id
    );
    assert.equal(approved.status, 200);
  }

  async function browse(query = "") {
    const response = await ownerAgent.get(`/api/skills${query}`);
    assert.equal(response.status, 200);
    return response.body;
  }

  const teaching = await browse("?exchangeMethod=teaching");
  assert.deepEqual(
    teaching.listings.map(listing => listing.id).sort(),
    [listingIds.get("teaching"), listingIds.get("both")].sort()
  );

  const skillSwap = await browse("?exchangeMethod=skill_swap");
  assert.deepEqual(
    skillSwap.listings.map(listing => listing.id).sort(),
    [listingIds.get("skill_swap"), listingIds.get("both")].sort()
  );

  const bothOnly = await browse("?exchangeMethod=both");
  assert.deepEqual(
    bothOnly.listings.map(listing => listing.id),
    [listingIds.get("both")]
  );

  const unfiltered = await browse();
  assert.deepEqual(
    unfiltered.listings.map(listing => listing.id).sort(),
    [...listingIds.values()].sort()
  );

  const combined = await browse(
    "?q=guitar&category=music&experienceLevel=intermediate&exchangeMethod=teaching"
  );
  assert.deepEqual(
    combined.listings.map(listing => listing.id).sort(),
    [listingIds.get("teaching"), listingIds.get("both")].sort()
  );

  const firstPage = await browse(
    "?category=music&experienceLevel=intermediate&exchangeMethod=teaching&limit=1&page=1"
  );
  const secondPage = await browse(
    "?category=music&experienceLevel=intermediate&exchangeMethod=teaching&limit=1&page=2"
  );
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.nextPage, 2);
  assert.equal(secondPage.hasMore, false);
  assert.deepEqual(
    [firstPage.listings[0].id, secondPage.listings[0].id].sort(),
    [listingIds.get("teaching"), listingIds.get("both")].sort()
  );
});

test("proposal types must match the listing exchange method", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "method-owner@example.test"
  });
  const proposer = await insertUser(context.database, {
    email: "method-proposer@example.test"
  });
  const admin = await insertUser(context.database, {
    email: "method-admin@example.test",
    role: "admin"
  });
  const { agent: ownerAgent, csrfToken: ownerCsrf } =
    await createSignedInAgent(context, owner);
  const { agent: proposerAgent, csrfToken: proposerCsrf } =
    await createSignedInAgent(context, proposer);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);

  const teachingListing = await ownerAgent.post("/api/skills")
    .set("X-CSRF-Token", ownerCsrf)
    .send(listingInput({ exchangeMethod: "teaching" }));
  const swapListing = await ownerAgent.post("/api/skills")
    .set("X-CSRF-Token", ownerCsrf)
    .send(listingInput({
      title: "Skill swap for guitar",
      exchangeMethod: "skill_swap"
    }));
  await approveListing(adminAgent, adminCsrf, teachingListing.body.listing.id);
  await approveListing(adminAgent, adminCsrf, swapListing.body.listing.id);

  const incompatibleSwap = await proposerAgent.post(
    `/api/skills/${teachingListing.body.listing.id}/proposals`
  ).set("X-CSRF-Token", proposerCsrf).send({
    proposalType: "skill_swap",
    message: "I would like to swap.",
    offeredSkill: "Photography"
  });
  assert.equal(incompatibleSwap.status, 409);

  const incompatibleTeaching = await proposerAgent.post(
    `/api/skills/${swapListing.body.listing.id}/proposals`
  ).set("X-CSRF-Token", proposerCsrf).send({
    proposalType: "teaching",
    message: "I would like to learn."
  });
  assert.equal(incompatibleTeaching.status, 409);

  const teaching = await proposerAgent.post(
    `/api/skills/${teachingListing.body.listing.id}/proposals`
  ).set("X-CSRF-Token", proposerCsrf).send({
    proposalType: "teaching",
    message: "I would like to learn."
  });
  assert.equal(teaching.status, 201);

  const swap = await proposerAgent.post(
    `/api/skills/${swapListing.body.listing.id}/proposals`
  ).set("X-CSRF-Token", proposerCsrf).send({
    proposalType: "skill_swap",
    message: "I can offer a trade.",
    offeredSkill: "Photography"
  });
  assert.equal(swap.status, 201);
});

test("listing owners can edit, deactivate, and delete only their own listings", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "skill-owner@example.test"
  });
  const other = await insertUser(context.database, {
    email: "skill-other@example.test"
  });
  const { agent: ownerAgent, csrfToken: ownerCsrf } =
    await createSignedInAgent(context, owner);
  const { agent: otherAgent, csrfToken: otherCsrf } =
    await createSignedInAgent(context, other);

  const created = await ownerAgent.post("/api/skills")
    .set("X-CSRF-Token", ownerCsrf)
    .send(listingInput());
  const listingId = created.body.listing.id;
  assert.equal(created.status, 201);

  const otherEdit = await otherAgent.patch(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", otherCsrf)
    .send({ title: "Unauthorized edit" });
  assert.equal(otherEdit.status, 404);
  const otherDelete = await otherAgent.delete(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", otherCsrf);
  assert.equal(otherDelete.status, 404);

  const edited = await ownerAgent.patch(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", ownerCsrf)
    .send({ title: "Updated guitar lessons" });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.listing.title, "Updated guitar lessons");

  const emptyUpdate = await ownerAgent.patch(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", ownerCsrf)
    .send({});
  assert.equal(emptyUpdate.status, 400);

  const deactivated = await ownerAgent.patch(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", ownerCsrf)
    .send({ status: "inactive" });
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.body.listing.status, "inactive");
  assert.equal(
    (await otherAgent.get(`/api/skills/${listingId}`)).status,
    404
  );

  const deleted = await ownerAgent.delete(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", ownerCsrf);
  assert.equal(deleted.status, 204);
  const mine = await ownerAgent.get("/api/skills/mine");
  assert.deepEqual(mine.body.listings, []);
  const record = await context.database.models.SkillListing.findById(listingId)
    .lean()
    .exec();
  assert.ok(record.deletedAt);
});

test("proposals enforce listing methods, participant permissions, uniqueness, and notifications", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "proposal-owner@example.test",
    displayName: "Listing Owner",
    role: "counsellor"
  });
  const proposer = await insertUser(context.database, {
    email: "proposal-student@example.test",
    displayName: "Proposal Student"
  });
  const outsider = await insertUser(context.database, {
    email: "proposal-outsider@example.test"
  });
  const admin = await insertUser(context.database, {
    email: "proposal-admin@example.test",
    role: "admin"
  });
  const { agent: ownerAgent, csrfToken: ownerCsrf } =
    await createSignedInAgent(context, owner);
  const { agent: proposerAgent, csrfToken: proposerCsrf } =
    await createSignedInAgent(context, proposer);
  const { agent: outsiderAgent, csrfToken: outsiderCsrf } =
    await createSignedInAgent(context, outsider);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);

  const created = await ownerAgent.post("/api/skills")
    .set("X-CSRF-Token", ownerCsrf)
    .send(listingInput({ exchangeMethod: "both" }));
  const listingId = created.body.listing.id;
  await approveListing(adminAgent, adminCsrf, listingId);

  const emissions = [];
  context.app.set("io", {
    to(room) {
      return {
        emit(event, ...args) {
          emissions.push({ room, event, args });
        }
      };
    }
  });

  const swap = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({
      proposalType: "skill_swap",
      message: "I can teach you basic drawing.",
      offeredSkill: "Basic drawing"
    });
  assert.equal(swap.status, 201);
  const proposalId = swap.body.proposal.id;
  assert.equal(swap.body.proposal.status, "pending");
  assert.equal(
    emissions.some(emission =>
      emission.room === `user:${owner.id}` &&
      emission.event === "notifications:changed" &&
      emission.args.length === 0
    ),
    true
  );

  const duplicate = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({
      proposalType: "skill_swap",
      message: "Another offer.",
      offeredSkill: "Cooking"
    });
  assert.equal(duplicate.status, 409);

  const ownProposal = await ownerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", ownerCsrf)
    .send({ proposalType: "teaching", message: "I own this listing." });
  assert.equal(ownProposal.status, 400);

  const proposalMassAssignment = await proposerAgent.post(
    `/api/skills/${listingId}/proposals`
  ).set("X-CSRF-Token", proposerCsrf).send({
    proposalType: "teaching",
    message: "I want to learn.",
    recipientUserId: outsider.id,
    status: "accepted"
  });
  assert.equal(proposalMassAssignment.status, 400);

  const missingOfferedSkill = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({ proposalType: "skill_swap", message: "I want to swap." });
  assert.equal(missingOfferedSkill.status, 400);
  const extraneousOfferedSkill = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({
      proposalType: "teaching",
      message: "I want to learn.",
      offeredSkill: "Not applicable"
    });
  assert.equal(extraneousOfferedSkill.status, 400);

  const ownerNotifications = await ownerAgent.get("/api/notifications");
  assert.equal(
    ownerNotifications.body.notifications.some(
      notification =>
        notification.type === "skill_exchange_proposal" &&
        notification.resourceId === proposalId
    ),
    true
  );
  const outsiderNotifications = await outsiderAgent.get("/api/notifications");
  assert.equal(
    outsiderNotifications.body.notifications.some(
      notification => notification.resourceId === proposalId
    ),
    false
  );

  const ownerProposals = await ownerAgent.get("/api/skill-exchange/proposals");
  const proposerProposals = await proposerAgent.get("/api/skill-exchange/proposals");
  const outsiderProposals = await outsiderAgent.get("/api/skill-exchange/proposals");
  assert.equal(ownerProposals.body.proposals.length, 1);
  assert.equal(proposerProposals.body.proposals.length, 1);
  assert.deepEqual(outsiderProposals.body.proposals, []);
  assert.equal(ownerProposals.body.proposals[0].proposer.email, undefined);

  const proposerAccept = await proposerAgent.patch(
    `/api/skill-exchange/proposals/${proposalId}`
  ).set("X-CSRF-Token", proposerCsrf).send({ action: "accept" });
  assert.equal(proposerAccept.status, 403);
  const proposerDecline = await proposerAgent.patch(
    `/api/skill-exchange/proposals/${proposalId}`
  ).set("X-CSRF-Token", proposerCsrf).send({ action: "decline" });
  assert.equal(proposerDecline.status, 403);
  const outsiderAccept = await outsiderAgent.patch(
    `/api/skill-exchange/proposals/${proposalId}`
  ).set("X-CSRF-Token", outsiderCsrf).send({ action: "accept" });
  assert.equal(outsiderAccept.status, 404);
  const recipientWithdraw = await ownerAgent.patch(
    `/api/skill-exchange/proposals/${proposalId}`
  ).set("X-CSRF-Token", ownerCsrf).send({ action: "withdraw" });
  assert.equal(recipientWithdraw.status, 403);

  const withdrawn = await proposerAgent.patch(
    `/api/skill-exchange/proposals/${proposalId}`
  ).set("X-CSRF-Token", proposerCsrf).send({ action: "withdraw" });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.body.proposal.status, "withdrawn");

  const secondProposal = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({ proposalType: "teaching", message: "I would like to learn." });
  assert.equal(secondProposal.status, 201);
  const accepted = await ownerAgent.patch(
    `/api/skill-exchange/proposals/${secondProposal.body.proposal.id}`
  ).set("X-CSRF-Token", ownerCsrf).send({ action: "accept" });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.proposal.status, "accepted");

  const proposerNotifications = await proposerAgent.get("/api/notifications");
  assert.equal(
    proposerNotifications.body.notifications.some(
      notification =>
        notification.type === "skill_exchange_response" &&
        notification.resourceId === secondProposal.body.proposal.id
    ),
    true
  );

  const declinedProposal = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({ proposalType: "teaching", message: "I would like to try again." });
  assert.equal(declinedProposal.status, 201);
  const declined = await ownerAgent.patch(
    `/api/skill-exchange/proposals/${declinedProposal.body.proposal.id}`
  ).set("X-CSRF-Token", ownerCsrf).send({ action: "decline" });
  assert.equal(declined.status, 200);
  assert.equal(declined.body.proposal.status, "declined");
  const updatedProposerNotifications = await proposerAgent.get("/api/notifications");
  assert.equal(
    updatedProposerNotifications.body.notifications.some(
      notification =>
        notification.type === "skill_exchange_response" &&
        notification.resourceId === declinedProposal.body.proposal.id
    ),
    true
  );
  assert.equal(
    emissions.some(emission =>
      emission.room === `user:${proposer.id}` &&
      emission.event === "notifications:changed"
    ),
    true
  );
});

test("inactive and moderated listings cannot receive proposals and pending proposals are cancelled", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "inactive-owner@example.test"
  });
  const proposer = await insertUser(context.database, {
    email: "inactive-proposer@example.test"
  });
  const admin = await insertUser(context.database, {
    email: "inactive-admin@example.test",
    role: "admin"
  });
  const { agent: ownerAgent, csrfToken: ownerCsrf } =
    await createSignedInAgent(context, owner);
  const { agent: proposerAgent, csrfToken: proposerCsrf } =
    await createSignedInAgent(context, proposer);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);

  const created = await ownerAgent.post("/api/skills")
    .set("X-CSRF-Token", ownerCsrf)
    .send(listingInput());
  const listingId = created.body.listing.id;
  await approveListing(adminAgent, adminCsrf, listingId);

  const proposal = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({ proposalType: "teaching", message: "I would like to learn." });
  assert.equal(proposal.status, 201);

  const deactivate = await ownerAgent.patch(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", ownerCsrf)
    .send({ status: "inactive" });
  assert.equal(deactivate.status, 200);
  const savedProposal = await context.database.models.SkillExchangeProposal
    .findById(proposal.body.proposal.id)
    .lean()
    .exec();
  assert.equal(savedProposal.status, "cancelled");
  const inactiveProposal = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({ proposalType: "teaching", message: "A second request." });
  assert.equal(inactiveProposal.status, 404);

  await ownerAgent.patch(`/api/skills/${listingId}`)
    .set("X-CSRF-Token", ownerCsrf)
    .send({ status: "active" });
  await approveListing(adminAgent, adminCsrf, listingId, "suspend");
  const suspendedProposal = await proposerAgent.post(`/api/skills/${listingId}/proposals`)
    .set("X-CSRF-Token", proposerCsrf)
    .send({ proposalType: "teaching", message: "A third request." });
  assert.equal(suspendedProposal.status, 404);
});

test("skill moderation is admin-only and audited", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "moderation-owner@example.test"
  });
  const student = await insertUser(context.database, {
    email: "moderation-student@example.test"
  });
  const admin = await insertUser(context.database, {
    email: "moderation-admin@example.test",
    role: "admin"
  });
  const { agent: ownerAgent, csrfToken: ownerCsrf } =
    await createSignedInAgent(context, owner);
  const { agent: studentAgent, csrfToken: studentCsrf } =
    await createSignedInAgent(context, student);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);

  const created = await ownerAgent.post("/api/skills")
    .set("X-CSRF-Token", ownerCsrf)
    .send(listingInput());
  const listingId = created.body.listing.id;

  assert.equal((await studentAgent.get("/api/admin/skills")).status, 403);
  const nonAdminModeration = await studentAgent.patch(
    `/api/admin/skills/${listingId}/moderation`
  ).set("X-CSRF-Token", studentCsrf).send({
    action: "approve",
    reason: "Not an administrator."
  });
  assert.equal(nonAdminModeration.status, 403);

  const queue = await adminAgent.get("/api/admin/skills?status=pending&limit=1");
  assert.equal(queue.status, 200);
  assert.equal(queue.body.total, 1);
  assert.equal(queue.body.listings[0].provider.displayName, owner.displayName);
  assert.equal(queue.body.listings[0].provider.email, undefined);

  const invalidModeration = await adminAgent.patch(
    `/api/admin/skills/${listingId}/moderation`
  ).set("X-CSRF-Token", adminCsrf).send({
    action: "approve",
    reason: "Reviewed.",
    adminUserId: owner.id
  });
  assert.equal(invalidModeration.status, 400);

  const approved = await approveListing(adminAgent, adminCsrf, listingId);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.listing.moderationStatus, "approved");
  const suspended = await approveListing(adminAgent, adminCsrf, listingId, "suspend");
  assert.equal(suspended.status, 200);
  assert.equal(suspended.body.listing.moderationStatus, "suspended");
  const restored = await approveListing(adminAgent, adminCsrf, listingId, "restore");
  assert.equal(restored.status, 200);
  assert.equal(restored.body.listing.moderationStatus, "approved");
  const rejected = await approveListing(adminAgent, adminCsrf, listingId, "reject");
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.listing.moderationStatus, "rejected");
  assert.equal(
    (await approveListing(adminAgent, adminCsrf, listingId, "restore")).status,
    409
  );

  const actions = await context.database.models.SkillModerationAction.find({
    listingId
  }).sort({ createdAt: 1 }).lean().exec();
  assert.deepEqual(
    actions.map(action => action.action),
    ["approved", "suspended", "restored", "rejected"]
  );
  assert.equal(actions[0].adminUserId, admin.id);
  assert.equal(actions[0].reason, "Reviewed for the test.");
});
