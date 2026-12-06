const test = require("node:test");
const { after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  createSignedInAgent,
  createTestContext,
  insertUser,
  stopTestMongo
} = require("./support");

after(stopTestMongo);

test("global and community search return paginated public people and published posts only", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const member = await insertUser(context.database, {
    email: "search-member@example.test",
    displayName: "Sam Member"
  });
  const matchOne = await insertUser(context.database, {
    email: "sam-one@example.test",
    displayName: "Sam One"
  });
  const matchTwo = await insertUser(context.database, {
    email: "sam-two@example.test",
    displayName: "Sam Two"
  });
  const { agent, csrfToken } = await createSignedInAgent(context, member);
  const now = new Date();
  const CommunityPost = context.database.models.CommunityPost;
  const [first, second, hidden, deleted] = [
    {
      body: "calm breathing helps students pause",
      status: "published",
      deletedAt: null
    },
    {
      body: "calm walks are a helpful routine",
      status: "published",
      deletedAt: null
    },
    {
      body: "calm hidden moderation content",
      status: "hidden",
      deletedAt: null
    },
    {
      body: "calm removed content",
      status: "removed",
      deletedAt: now
    }
  ].map((item, index) => ({
    _id: randomUUID(),
    authorUserId: index === 0 ? matchOne.id : matchTwo.id,
    authorDisplayName: index === 0 ? matchOne.displayName : matchTwo.displayName,
    ...item,
    createdAt: new Date(now.getTime() + 3 - index),
    updatedAt: new Date(now.getTime() + 3 - index)
  }));
  await CommunityPost.insertMany([first, second, hidden, deleted]);

  const global = await agent.get("/api/search?q=calm&limit=1");
  assert.equal(global.status, 200);
  assert.equal(global.body.results.communityPosts.length, 1);
  assert.equal(global.body.results.communityPosts[0].preview, first.body);
  assert.equal(global.body.pagination.communityPostsHasMore, true);
  assert.equal(global.body.pagination.peopleHasMore, false);
  assert.equal(global.body.results.people.some(person => "email" in person), false);

  const nextPage = await agent.get("/api/search?q=calm&limit=1&page=2");
  assert.equal(nextPage.status, 200);
  assert.equal(nextPage.body.results.communityPosts.length, 1);
  assert.equal(nextPage.body.results.communityPosts[0].preview, second.body);
  const beyondResults = await agent.get("/api/search?q=calm&limit=1&page=3");
  assert.equal(beyondResults.status, 200);
  assert.deepEqual(beyondResults.body.results.communityPosts, []);
  assert.equal(beyondResults.body.pagination.communityPostsHasMore, false);

  const community = await agent.get("/api/community/search?q=calm&limit=1");
  assert.equal(community.status, 200);
  assert.equal(community.body.posts.length, 1);
  assert.equal(community.body.members.length, 0);

  const people = await agent.get("/api/search?q=Sam&limit=1");
  assert.equal(people.status, 200);
  assert.equal(people.body.results.people.length, 1);
  assert.equal(people.body.results.people[0].displayName, "Sam One");
  assert.equal("email" in people.body.results.people[0], false);
  assert.equal(people.body.pagination.peopleHasMore, true);

  const memberDirectory = await agent.get("/api/users/search?name=Sam&limit=1");
  assert.equal(memberDirectory.status, 200);
  assert.equal(memberDirectory.body.members.length, 1);
  assert.equal(memberDirectory.body.hasMore, true);
  assert.equal(memberDirectory.body.nextPage, 2);
  const invalidDirectory = await agent.get("/api/users/search?name=%3F%3F");
  assert.equal(invalidDirectory.status, 400);

  const relatedCommunity = await agent.get("/api/community/search?q=Sam");
  assert.equal(relatedCommunity.status, 200);
  assert.equal(relatedCommunity.body.members.length, 2);

  const empty = await agent.get("/api/search?q=nomatch");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.results, { people: [], communityPosts: [] });
  const invalid = await agent.get("/api/search?q=%3F%3F");
  assert.equal(invalid.status, 400);
});

test("conversation search is scoped to the signed-in member's conversations", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "conversation-search-owner@example.test",
    displayName: "Conversation Owner"
  });
  const counterpart = await insertUser(context.database, {
    email: "conversation-search-counterpart@example.test",
    displayName: "Beta Member"
  });
  const secondCounterpart = await insertUser(context.database, {
    email: "conversation-search-second@example.test",
    displayName: "Beta Another"
  });
  const outsider = await insertUser(context.database, {
    email: "conversation-search-outsider@example.test",
    displayName: "Outside Member"
  });
  const { agent: ownerAgent } = await createSignedInAgent(context, owner);
  const { agent: outsiderAgent } = await createSignedInAgent(context, outsider);
  const conversationId = randomUUID();
  const now = new Date();
  await context.database.models.Conversation.create({
    _id: conversationId,
    invitationId: randomUUID(),
    relationship: "friend",
    createdAt: now,
    lastMessageAt: now
  });
  await context.database.models.ConversationParticipant.insertMany([
    {
      _id: randomUUID(),
      conversationId,
      userId: owner.id,
      displayNameSnapshot: owner.displayName,
      counsellorVerifiedSnapshot: false,
      joinedAt: now
    },
    {
      _id: randomUUID(),
      conversationId,
      userId: counterpart.id,
      displayNameSnapshot: counterpart.displayName,
      counsellorVerifiedSnapshot: false,
      joinedAt: now
    }
  ]);
  const secondConversationId = randomUUID();
  await context.database.models.Conversation.create({
    _id: secondConversationId,
    invitationId: randomUUID(),
    relationship: "friend",
    createdAt: new Date(now.getTime() - 1000),
    lastMessageAt: new Date(now.getTime() - 1000)
  });
  await context.database.models.ConversationParticipant.insertMany([
    {
      _id: randomUUID(),
      conversationId: secondConversationId,
      userId: owner.id,
      displayNameSnapshot: owner.displayName,
      counsellorVerifiedSnapshot: false,
      joinedAt: now
    },
    {
      _id: randomUUID(),
      conversationId: secondConversationId,
      userId: secondCounterpart.id,
      displayNameSnapshot: secondCounterpart.displayName,
      counsellorVerifiedSnapshot: false,
      joinedAt: now
    }
  ]);
  await context.database.models.ChatMessage.create({
    _id: randomUUID(),
    conversationId,
    senderUserId: counterpart.id,
    senderNameSnapshot: counterpart.displayName,
    messageText: "private global search sentinel",
    createdAt: now
  });

  const found = await ownerAgent.get("/api/conversations/search?q=Beta&limit=1");
  assert.equal(found.status, 200);
  assert.equal(found.body.conversations.length, 1);
  assert.equal(found.body.conversations[0].id, conversationId);
  assert.equal(found.body.conversations[0].lastMessage.text, "private global search sentinel");
  assert.equal(found.body.hasMore, true);
  const nextConversationPage = await ownerAgent.get(
    "/api/conversations/search?q=Beta&limit=1&page=2"
  );
  assert.equal(nextConversationPage.body.conversations.length, 1);
  assert.equal(nextConversationPage.body.hasMore, false);

  const deniedByMembership = await outsiderAgent.get("/api/conversations/search?q=Beta");
  assert.equal(deniedByMembership.status, 200);
  assert.deepEqual(deniedByMembership.body.conversations, []);

  const privateContent = await ownerAgent.get("/api/search?q=private%20global");
  assert.equal(privateContent.status, 200);
  assert.deepEqual(privateContent.body.results, { people: [], communityPosts: [] });

  const invalid = await ownerAgent.get("/api/conversations/search?q=x");
  assert.equal(invalid.status, 400);
  const unauthenticatedCommunity = await context.request.get("/api/community/search?q=calm");
  assert.equal(unauthenticatedCommunity.status, 401);
  const unauthenticated = await context.request.get("/api/search?q=calm");
  assert.equal(unauthenticated.status, 401);
});

test("global search requires verified email", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const member = await insertUser(context.database, {
    email: "unverified-search@example.test"
  });
  const { agent } = await createSignedInAgent(context, member);
  await context.database.models.User.updateOne(
    { _id: member.id },
    { $set: { emailVerifiedAt: null } }
  ).exec();

  const response = await agent.get("/api/search?q=wellbeing");
  assert.equal(response.status, 403);
  const privateConversationSearch = await agent.get("/api/conversations/search?q=wellbeing");
  assert.equal(privateConversationSearch.status, 403);
});

test("search endpoints are rate limited", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const member = await insertUser(context.database, {
    email: "search-rate-limit@example.test"
  });
  const { agent } = await createSignedInAgent(context, member);
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await agent.get("/api/search?q=wellbeing");
    assert.equal(response.status, 200);
  }
  const rateLimited = await agent.get("/api/search?q=wellbeing");
  assert.equal(rateLimited.status, 429);
});
