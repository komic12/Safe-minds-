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

test("SafeSocial posts, comments, reactions and reports enforce access and moderation", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const author = await insertUser(context.database, {
    email: "community-author@example.test",
    displayName: "Post Author"
  });
  const member = await insertUser(context.database, {
    email: "community-member@example.test",
    displayName: "Community Member"
  });
  const admin = await insertUser(context.database, {
    email: "community-admin@example.test",
    displayName: "Community Admin",
    role: "admin"
  });
  const { agent: authorAgent, csrfToken: authorCsrf } =
    await createSignedInAgent(context, author);
  const { agent: memberAgent, csrfToken: memberCsrf } =
    await createSignedInAgent(context, member);
  const { agent: adminAgent, csrfToken: adminCsrf } =
    await createSignedInAgent(context, admin);

  const post = await authorAgent.post("/api/community/posts")
    .set("X-CSRF-Token", authorCsrf)
    .send({ body: "A small step I took today." });
  assert.equal(post.status, 201);
  assert.equal(post.body.post.author.displayName, author.displayName);

  const feed = await memberAgent.get("/api/community/posts");
  assert.equal(feed.status, 200);
  assert.equal(feed.body.posts[0].id, post.body.post.id);
  assert.equal(feed.body.posts[0].isAuthor, false);

  const otherEdit = await memberAgent.patch(`/api/community/posts/${post.body.post.id}`)
    .set("X-CSRF-Token", memberCsrf)
    .send({ body: "Changed by someone else." });
  assert.equal(otherEdit.status, 404);

  const reaction = await memberAgent.post(`/api/community/posts/${post.body.post.id}/reactions`)
    .set("X-CSRF-Token", memberCsrf)
    .send({ type: "proud" });
  assert.equal(reaction.status, 200);
  assert.equal(reaction.body.myReaction, "proud");
  const reactionNotification = await authorAgent.get("/api/notifications");
  assert.equal(reactionNotification.body.notifications[0].type, "community_reaction");

  const comment = await memberAgent.post(`/api/community/posts/${post.body.post.id}/comments`)
    .set("X-CSRF-Token", memberCsrf)
    .send({ body: "Thanks for sharing." });
  assert.equal(comment.status, 201);
  assert.equal(comment.body.comment.parentCommentId, null);

  const reply = await authorAgent.post(`/api/community/posts/${post.body.post.id}/comments`)
    .set("X-CSRF-Token", authorCsrf)
    .send({
      body: "I appreciate the encouragement.",
      parentCommentId: comment.body.comment.id
    });
  assert.equal(reply.status, 201);
  assert.equal(reply.body.comment.parentCommentId, comment.body.comment.id);

  const comments = await authorAgent.get(
    `/api/community/posts/${post.body.post.id}/comments`
  );
  assert.equal(comments.status, 200);
  assert.equal(comments.body.comments.length, 2);

  const report = await memberAgent.post("/api/community/reports")
    .set("X-CSRF-Token", memberCsrf)
    .send({
      targetType: "post",
      targetId: post.body.post.id,
      reason: "other",
      details: "Please review this post."
    });
  assert.equal(report.status, 201);
  const duplicateReport = await memberAgent.post("/api/community/reports")
    .set("X-CSRF-Token", memberCsrf)
    .send({
      targetType: "post",
      targetId: post.body.post.id,
      reason: "spam",
      details: ""
    });
  assert.equal(duplicateReport.status, 409);

  const nonAdminReview = await memberAgent.get("/api/admin/community/reports");
  assert.equal(nonAdminReview.status, 403);
  const reports = await adminAgent.get("/api/admin/community/reports?status=pending");
  assert.equal(reports.status, 200);
  assert.equal(reports.body.total, 1);
  assert.equal(reports.body.reports[0].targetPreview, "A small step I took today.");

  const moderation = await adminAgent.patch(
    `/api/admin/community/reports/${report.body.reportId}`
  ).set("X-CSRF-Token", adminCsrf).send({
    status: "under_review",
    contentAction: "hide",
    note: "Temporarily hidden during review."
  });
  assert.equal(moderation.status, 200);
  const hiddenPost = await memberAgent.get(`/api/community/posts/${post.body.post.id}`);
  assert.equal(hiddenPost.status, 404);

  const restore = await adminAgent.patch(
    `/api/admin/community/reports/${report.body.reportId}`
  ).set("X-CSRF-Token", adminCsrf).send({
    status: "resolved",
    contentAction: "restore",
    note: "Reviewed and restored."
  });
  assert.equal(restore.status, 200);
  assert.equal((await memberAgent.get("/api/community/posts")).body.posts.length, 1);
  const actions = await context.database.models.ModerationAction.find({
    reportId: report.body.reportId
  }).lean().exec();
  assert.equal(actions.length, 4);

  const edited = await authorAgent.patch(`/api/community/posts/${post.body.post.id}`)
    .set("X-CSRF-Token", authorCsrf)
    .send({ body: "Updated post text." });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.post.edited, true);
  const deletedByOther = await memberAgent.delete(`/api/community/posts/${post.body.post.id}`)
    .set("X-CSRF-Token", memberCsrf);
  assert.equal(deletedByOther.status, 404);
});

test("SafeSocial requires an authenticated, verified account and validates post input", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const member = await insertUser(context.database, {
    email: "verified-community@example.test"
  });
  const { agent, csrfToken } = await createSignedInAgent(context, member);
  await context.database.models.User.updateOne(
    { _id: member.id },
    { $set: { emailVerifiedAt: null } }
  ).exec();
  const blocked = await agent.get("/api/community/posts");
  assert.equal(blocked.status, 403);

  const unauthenticated = await context.request.get("/api/community/posts");
  assert.equal(unauthenticated.status, 401);

  await context.database.models.User.updateOne(
    { _id: member.id },
    { $set: { emailVerifiedAt: new Date() } }
  ).exec();
  const invalid = await agent.post("/api/community/posts")
    .set("X-CSRF-Token", csrfToken)
    .send({ body: "  " });
  assert.equal(invalid.status, 400);
});
