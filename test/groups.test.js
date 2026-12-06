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

const publicGroupInput = {
  name: "Mindful Reading",
  description: "A welcoming place to read and discuss books.",
  category: "Wellbeing",
  rules: "Be kind and respectful.",
  visibility: "public",
  joinPolicy: "open"
};
const privateGroupInput = {
  name: "Quiet Circle",
  description: "A private group for thoughtful conversations.",
  category: "Support",
  rules: "Keep discussions respectful.",
  visibility: "private",
  joinPolicy: "approval"
};

async function createGroup(login, input = publicGroupInput) {
  return login.agent.post("/api/groups")
    .set("X-CSRF-Token", login.csrfToken)
    .send(input);
}

function patch(login, path, body) {
  return login.agent.patch(path)
    .set("X-CSRF-Token", login.csrfToken)
    .send(body);
}

function post(login, path, body = {}) {
  return login.agent.post(path)
    .set("X-CSRF-Token", login.csrfToken)
    .send(body);
}

test("students and counsellors create groups; private groups stay out of discovery", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const student = await insertUser(context.database, {
    email: "groups-student@example.test",
    displayName: "Student Owner"
  });
  const counsellor = await insertUser(context.database, {
    email: "groups-counsellor@example.test",
    displayName: "Counsellor Owner",
    role: "counsellor"
  });
  const member = await insertUser(context.database, {
    email: "groups-member@example.test",
    displayName: "Group Member"
  });
  const studentLogin = await createSignedInAgent(context, student);
  const counsellorLogin = await createSignedInAgent(context, counsellor);
  const memberLogin = await createSignedInAgent(context, member);

  const publicCreated = await createGroup(studentLogin);
  const counsellorCreated = await createGroup(counsellorLogin, {
    ...publicGroupInput,
    name: "Counsellor Reading Club"
  });
  const privateCreated = await createGroup(studentLogin, privateGroupInput);
  assert.equal(publicCreated.status, 201);
  assert.equal(counsellorCreated.status, 201);
  assert.equal(privateCreated.status, 201);
  assert.equal(publicCreated.body.group.owner.displayName, student.displayName);
  assert.equal(counsellorCreated.body.group.owner.role, "counsellor");
  assert.equal(publicCreated.body.group.membership.role, "owner");

  const discovery = await memberLogin.agent.get("/api/groups");
  assert.equal(discovery.status, 200);
  assert.equal(discovery.body.groups.length, 2);
  assert.ok(discovery.body.groups.every(group => group.visibility === "public"));
  assert.equal(JSON.stringify(discovery.body).includes(student.email), false);

  const privateDetails = await memberLogin.agent.get(
    `/api/groups/${privateCreated.body.group.id}`
  );
  assert.equal(privateDetails.status, 404);
  const privateMembers = await memberLogin.agent.get(
    `/api/groups/${privateCreated.body.group.id}/members`
  );
  assert.equal(privateMembers.status, 404);

  const joinRequest = await post(
    memberLogin,
    `/api/groups/${privateCreated.body.group.id}/join`
  );
  assert.equal(joinRequest.status, 201);
  assert.equal(joinRequest.body.status, "pending");
  const duplicateRequest = await post(
    memberLogin,
    `/api/groups/${privateCreated.body.group.id}/join`
  );
  assert.equal(duplicateRequest.status, 409);

  const requests = await studentLogin.agent.get(
    `/api/groups/${privateCreated.body.group.id}/requests`
  );
  assert.equal(requests.status, 200);
  assert.equal(requests.body.requests.length, 1);
  assert.equal(requests.body.requests[0].requester.displayName, member.displayName);
  const approved = await patch(
    studentLogin,
    `/api/groups/${privateCreated.body.group.id}/requests/${joinRequest.body.requestId}`,
    { action: "approve" }
  );
  assert.equal(approved.status, 200);
  assert.equal(approved.body.request.status, "approved");

  const admittedDetails = await memberLogin.agent.get(
    `/api/groups/${privateCreated.body.group.id}`
  );
  assert.equal(admittedDetails.status, 200);
  assert.equal(admittedDetails.body.group.memberCount, 2);
  assert.equal(JSON.stringify(admittedDetails.body).includes(member.email), false);
  const firstMemberPage = await memberLogin.agent.get(
    `/api/groups/${privateCreated.body.group.id}/members?limit=1`
  );
  assert.equal(firstMemberPage.status, 200);
  assert.equal(firstMemberPage.body.members.length, 1);
  assert.equal(firstMemberPage.body.hasMore, true);
  const secondMemberPage = await memberLogin.agent.get(
    `/api/groups/${privateCreated.body.group.id}/members?limit=1&before=${encodeURIComponent(firstMemberPage.body.nextCursor)}`
  );
  assert.equal(secondMemberPage.status, 200);
  assert.equal(secondMemberPage.body.members.length, 1);
  assert.notEqual(firstMemberPage.body.members[0].id, secondMemberPage.body.members[0].id);
  assert.equal(JSON.stringify(firstMemberPage.body).includes(student.email), false);
  const notifications = await memberLogin.agent.get("/api/notifications");
  assert.ok(notifications.body.notifications.some(item => item.type === "group_membership"));
});

test("group validation, discovery filters, ownership, archive, and soft deletion are enforced", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "groups-management-owner@example.test",
    displayName: "Management Owner"
  });
  const other = await insertUser(context.database, {
    email: "groups-management-other@example.test",
    displayName: "Management Other"
  });
  const admin = await insertUser(context.database, {
    email: "groups-management-admin@example.test",
    displayName: "Management Admin",
    role: "admin"
  });
  const ownerLogin = await createSignedInAgent(context, owner);
  const otherLogin = await createSignedInAgent(context, other);
  const adminLogin = await createSignedInAgent(context, admin);

  assert.equal((await context.request.get("/api/groups")).status, 401);
  assert.equal((await createGroup(adminLogin)).status, 403);
  assert.equal((await createGroup(ownerLogin, {
    ...publicGroupInput,
    visibility: "private",
    joinPolicy: "open"
  })).status, 400);
  assert.equal((await createGroup(ownerLogin, {
    ...publicGroupInput,
    clientOwnerId: other.id
  })).status, 400);

  const created = await createGroup(ownerLogin);
  const groupId = created.body.group.id;
  const filtered = await otherLogin.agent.get(
    "/api/groups?q=Mindful&category=Wellbeing"
  );
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.groups.length, 1);
  const otherEdit = await patch(otherLogin, `/api/groups/${groupId}`, {
    description: "Not the owner."
  });
  assert.equal(otherEdit.status, 404);
  const otherDelete = await otherLogin.agent.delete(`/api/groups/${groupId}`)
    .set("X-CSRF-Token", otherLogin.csrfToken);
  assert.equal(otherDelete.status, 404);

  const edited = await patch(ownerLogin, `/api/groups/${groupId}`, {
    description: "Updated community details.",
    rules: "Respect every member."
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.group.description, "Updated community details.");
  const archived = await patch(ownerLogin, `/api/groups/${groupId}`, {
    status: "archived",
    reason: "The owner is taking a break."
  });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.group.status, "archived");
  assert.equal((await post(otherLogin, `/api/groups/${groupId}/join`)).status, 404);
  const restored = await patch(ownerLogin, `/api/groups/${groupId}`, {
    status: "active"
  });
  assert.equal(restored.body.group.status, "active");
  const deleted = await ownerLogin.agent.delete(`/api/groups/${groupId}`)
    .set("X-CSRF-Token", ownerLogin.csrfToken);
  assert.equal(deleted.status, 204);
  assert.equal((await otherLogin.agent.get(`/api/groups/${groupId}`)).status, 404);
});

test("private invitations enforce recipient and manager permissions; bans block re-entry", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "private-owner@example.test",
    displayName: "Private Owner"
  });
  const moderator = await insertUser(context.database, {
    email: "private-moderator@example.test",
    displayName: "Private Moderator",
    role: "counsellor"
  });
  const member = await insertUser(context.database, {
    email: "private-member@example.test",
    displayName: "Private Member"
  });
  const otherModerator = await insertUser(context.database, {
    email: "private-other-moderator@example.test",
    displayName: "Other Moderator"
  });
  const ownerLogin = await createSignedInAgent(context, owner);
  const moderatorLogin = await createSignedInAgent(context, moderator);
  const memberLogin = await createSignedInAgent(context, member);
  const otherModeratorLogin = await createSignedInAgent(context, otherModerator);
  const groupResponse = await createGroup(ownerLogin, privateGroupInput);
  const groupId = groupResponse.body.group.id;

  const invitation = await post(
    ownerLogin,
    `/api/groups/${groupId}/invitations`,
    { userId: moderator.id }
  );
  assert.equal(invitation.status, 201);
  const duplicateInvitation = await post(
    ownerLogin,
    `/api/groups/${groupId}/invitations`,
    { userId: moderator.id }
  );
  assert.equal(duplicateInvitation.status, 409);
  const moderatorAccepted = await patch(
    moderatorLogin,
    `/api/groups/invitations/${invitation.body.invitation.id}`,
    { action: "accept" }
  );
  assert.equal(moderatorAccepted.status, 200);
  const moderatorNotifications = await moderatorLogin.agent.get("/api/notifications");
  assert.ok(moderatorNotifications.body.notifications.some(item => item.type === "group_invitation"));

  const memberInvitation = await post(
    ownerLogin,
    `/api/groups/${groupId}/invitations`,
    { userId: member.id }
  );
  assert.equal(memberInvitation.status, 201);
  const wrongRecipient = await patch(
    moderatorLogin,
    `/api/groups/invitations/${memberInvitation.body.invitation.id}`,
    { action: "accept" }
  );
  assert.equal(wrongRecipient.status, 403);
  const memberAccepted = await patch(
    memberLogin,
    `/api/groups/invitations/${memberInvitation.body.invitation.id}`,
    { action: "accept" }
  );
  assert.equal(memberAccepted.status, 200);

  const promotedModerator = await patch(
    ownerLogin,
    `/api/groups/${groupId}/members/${moderator.id}`,
    { action: "promote" }
  );
  assert.equal(promotedModerator.status, 200);
  const inviteAnother = await post(
    ownerLogin,
    `/api/groups/${groupId}/invitations`,
    { userId: otherModerator.id }
  );
  assert.equal(inviteAnother.status, 201);
  const anotherAccepted = await patch(
    otherModeratorLogin,
    `/api/groups/invitations/${inviteAnother.body.invitation.id}`,
    { action: "accept" }
  );
  assert.equal(anotherAccepted.status, 200);
  assert.equal((await patch(
    ownerLogin,
    `/api/groups/${groupId}/members/${otherModerator.id}`,
    { action: "promote" }
  )).status, 200);

  const moderatorCannotRemoveModerator = await patch(
    moderatorLogin,
    `/api/groups/${groupId}/members/${otherModerator.id}`,
    { action: "remove" }
  );
  assert.equal(moderatorCannotRemoveModerator.status, 403);
  const ownerCannotLeave = await post(ownerLogin, `/api/groups/${groupId}/leave`);
  assert.equal(ownerCannotLeave.status, 409);
  const memberCannotSeeBannedMembers = await memberLogin.agent.get(
    `/api/groups/${groupId}/members?status=banned`
  );
  assert.equal(memberCannotSeeBannedMembers.status, 403);

  const banned = await patch(
    moderatorLogin,
    `/api/groups/${groupId}/members/${member.id}`,
    { action: "ban", reason: "Repeatedly broke the group rules." }
  );
  assert.equal(banned.status, 200);
  const bannedMembers = await ownerLogin.agent.get(
    `/api/groups/${groupId}/members?status=banned`
  );
  assert.equal(bannedMembers.status, 200);
  assert.equal(bannedMembers.body.members.length, 1);
  assert.equal(bannedMembers.body.members[0].id, member.id);
  assert.equal(bannedMembers.body.members[0].status, "banned");
  assert.equal(bannedMembers.body.members[0].banReason, "Repeatedly broke the group rules.");
  assert.equal(JSON.stringify(bannedMembers.body).includes(member.email), false);
  const bannedJoin = await post(memberLogin, `/api/groups/${groupId}/join`);
  assert.equal(bannedJoin.status, 403);
  const bannedDetails = await memberLogin.agent.get(`/api/groups/${groupId}`);
  assert.equal(bannedDetails.status, 404);
  const unbanned = await patch(
    ownerLogin,
    `/api/groups/${groupId}/members/${member.id}`,
    { action: "unban" }
  );
  assert.equal(unbanned.status, 200);
  const requestAfterUnban = await post(memberLogin, `/api/groups/${groupId}/join`);
  assert.equal(requestAfterUnban.status, 201);

  const transferred = await post(ownerLogin, `/api/groups/${groupId}/transfer-owner`, {
    userId: moderator.id
  });
  assert.equal(transferred.status, 200);
  assert.equal(transferred.body.ownerUserId, moderator.id);
  const formerOwnerEdit = await patch(ownerLogin, `/api/groups/${groupId}`, {
    description: "No longer owned."
  });
  assert.equal(formerOwnerEdit.status, 404);
});

test("public discussions and replies enforce membership, ownership, moderation, and notification rules", async t => {
  const context = await createTestContext();
  t.after(() => context.close());
  const owner = await insertUser(context.database, {
    email: "discussion-owner@example.test",
    displayName: "Discussion Owner"
  });
  const member = await insertUser(context.database, {
    email: "discussion-member@example.test",
    displayName: "Discussion Member",
    role: "counsellor"
  });
  const outsider = await insertUser(context.database, {
    email: "discussion-outsider@example.test",
    displayName: "Discussion Outsider"
  });
  const ownerLogin = await createSignedInAgent(context, owner);
  const memberLogin = await createSignedInAgent(context, member);
  const outsiderLogin = await createSignedInAgent(context, outsider);
  const groupResponse = await createGroup(ownerLogin);
  const groupId = groupResponse.body.group.id;
  assert.equal((await post(memberLogin, `/api/groups/${groupId}/join`)).status, 200);
  assert.equal((await patch(
    ownerLogin,
    `/api/groups/${groupId}/members/${member.id}`,
    { action: "promote" }
  )).status, 200);

  const discussion = await post(
    ownerLogin,
    `/api/groups/${groupId}/discussions`,
    { body: "What helps you feel connected?" }
  );
  assert.equal(discussion.status, 201);
  const publicRead = await outsiderLogin.agent.get(`/api/groups/${groupId}/discussions`);
  assert.equal(publicRead.status, 200);
  assert.equal(publicRead.body.discussions[0].id, discussion.body.discussion.id);

  const outsiderPost = await post(
    outsiderLogin,
    `/api/groups/${groupId}/discussions`,
    { body: "I am not a member." }
  );
  assert.equal(outsiderPost.status, 403);
  const massAssignment = await post(
    memberLogin,
    `/api/groups/${groupId}/discussions`,
    { body: "Valid text", authorUserId: owner.id }
  );
  assert.equal(massAssignment.status, 400);

  const reply = await post(
    memberLogin,
    `/api/groups/${groupId}/discussions/${discussion.body.discussion.id}/replies`,
    { body: "I like making time for friends." }
  );
  assert.equal(reply.status, 201);
  const replyEdit = await patch(
    memberLogin,
    `/api/groups/${groupId}/replies/${reply.body.reply.id}`,
    { body: "I like making time for friends and neighbours." }
  );
  assert.equal(replyEdit.status, 200);
  const outsiderReplyEdit = await patch(
    outsiderLogin,
    `/api/groups/${groupId}/replies/${reply.body.reply.id}`,
    { body: "Changed by an outsider." }
  );
  assert.equal(outsiderReplyEdit.status, 403);
  const ownerNotifications = await ownerLogin.agent.get("/api/notifications");
  assert.ok(ownerNotifications.body.notifications.some(item => item.type === "group_discussion_reply"));

  const otherEdit = await patch(
    outsiderLogin,
    `/api/groups/${groupId}/discussions/${discussion.body.discussion.id}`,
    { body: "Changed by an outsider." }
  );
  assert.equal(otherEdit.status, 403);
  const memberDiscussion = await post(
    memberLogin,
    `/api/groups/${groupId}/discussions`,
    { body: "A member-created discussion." }
  );
  assert.equal(memberDiscussion.status, 201);
  const memberDiscussionEdit = await patch(
    memberLogin,
    `/api/groups/${groupId}/discussions/${memberDiscussion.body.discussion.id}`,
    { body: "An edited member discussion." }
  );
  assert.equal(memberDiscussionEdit.status, 200);
  const memberDiscussionDelete = await memberLogin.agent.delete(
    `/api/groups/${groupId}/discussions/${memberDiscussion.body.discussion.id}`
  ).set("X-CSRF-Token", memberLogin.csrfToken);
  assert.equal(memberDiscussionDelete.status, 204);
  const ownerEdit = await patch(
    ownerLogin,
    `/api/groups/${groupId}/discussions/${discussion.body.discussion.id}`,
    { body: "An updated discussion prompt." }
  );
  assert.equal(ownerEdit.status, 200);
  assert.equal(ownerEdit.body.discussion.edited, true);

  const hidden = await patch(
    memberLogin,
    `/api/groups/${groupId}/discussions/${discussion.body.discussion.id}/moderation`,
    { action: "hide", reason: "Temporarily hidden for review." }
  );
  assert.equal(hidden.status, 200);
  const publicAfterHide = await outsiderLogin.agent.get(`/api/groups/${groupId}/discussions`);
  assert.equal(publicAfterHide.body.discussions.length, 0);
  const repeatedHide = await patch(
    memberLogin,
    `/api/groups/${groupId}/discussions/${discussion.body.discussion.id}/moderation`,
    { action: "hide", reason: "Still hidden." }
  );
  assert.equal(repeatedHide.status, 409);
  const restored = await patch(
    ownerLogin,
    `/api/groups/${groupId}/discussions/${discussion.body.discussion.id}/moderation`,
    { action: "restore", reason: "Reviewed and restored." }
  );
  assert.equal(restored.status, 200);
  assert.equal((await outsiderLogin.agent.get(`/api/groups/${groupId}/discussions`))
    .body.discussions.length, 1);
});

