const mongoose = require("mongoose");

const { Schema } = mongoose;

function createModels(connection) {
  const userSchema = new Schema({
    _id: { type: String, required: true },
    email: { type: String, required: true, maxlength: 254 },
    emailLower: { type: String, required: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    passwordResetRequired: { type: Boolean, required: true, default: false },
    displayName: { type: String, required: true, minlength: 2, maxlength: 80 },
    displayNameLower: { type: String, required: true, maxlength: 80 },
    inviteCode: { type: String, required: true, minlength: 10, maxlength: 10 },
    role: {
      type: String,
      required: true,
      enum: ["student", "counsellor", "admin"],
      default: "student"
    },
    counsellorVerified: { type: Boolean, required: true, default: false },
    emailVerifiedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    disabledAt: { type: Date, default: null },
    authVersion: { type: Number, required: true, default: 0, min: 0 }
  }, {
    collection: "users",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  userSchema.index({ emailLower: 1 }, { unique: true, name: "users_email_lower_unique" });
  userSchema.index({ inviteCode: 1 }, { unique: true, name: "users_invite_code_unique" });
  userSchema.index({ displayNameLower: 1 }, { name: "users_display_name_prefix" });
  userSchema.index({ role: 1, createdAt: -1 }, { name: "users_role_created" });
  userSchema.pre("validate", function validateCounsellorRole() {
    if ((this.role === "counsellor") !== this.counsellorVerified) {
      this.invalidate("counsellorVerified", "Counsellor verification must match the counsellor role.");
    }
  });

  const sessionSchema = new Schema({
    _id: { type: String, required: true },
    userId: { type: String, ref: "User", required: true },
    refreshTokenHash: { type: String, required: true, unique: true },
    csrfTokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, required: true, default: Date.now },
    revokedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "authSessions",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  sessionSchema.index({ userId: 1, expiresAt: 1 }, { name: "auth_sessions_user_active" });
  sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "auth_sessions_expiry" });

  const actionTokenSchema = new Schema({
    _id: { type: String, required: true },
    userId: { type: String, ref: "User", required: true },
    purpose: { type: String, required: true, enum: ["verify_email", "reset_password"] },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "authActionTokens",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  actionTokenSchema.index({ userId: 1, purpose: 1, expiresAt: 1 }, {
    name: "auth_action_tokens_user_purpose"
  });
  actionTokenSchema.index({ expiresAt: 1 }, {
    expireAfterSeconds: 0,
    name: "auth_action_tokens_expiry"
  });

  const invitationSchema = new Schema({
    _id: { type: String, required: true },
    fromUserId: { type: String, ref: "User", required: true },
    toUserId: { type: String, ref: "User", required: true },
    fromDisplayName: { type: String, required: true, maxlength: 80 },
    fromCounsellorVerified: { type: Boolean, required: true, default: false },
    relationship: { type: String, required: true, enum: ["friend", "counsellor"] },
    status: { type: String, required: true, enum: ["pending", "accepted", "declined"], default: "pending" },
    createdAt: { type: Date, required: true, default: Date.now },
    acceptedAt: { type: Date, default: null }
  }, {
    collection: "chatInvitations",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  invitationSchema.index({ toUserId: 1, status: 1, createdAt: -1 }, {
    name: "chat_invitations_incoming"
  });
  invitationSchema.index({ fromUserId: 1, status: 1, createdAt: -1 }, {
    name: "chat_invitations_outgoing"
  });
  invitationSchema.index({ fromUserId: 1, toUserId: 1 }, {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "chat_invitations_one_pending_pair"
  });

  const conversationSchema = new Schema({
    _id: { type: String, required: true },
    invitationId: { type: String, ref: "ChatInvitation", required: true, unique: true },
    relationship: { type: String, required: true, enum: ["friend", "counsellor"] },
    createdAt: { type: Date, required: true, default: Date.now },
    lastMessageAt: { type: Date, default: null }
  }, {
    collection: "conversations",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });

  const participantSchema = new Schema({
    _id: { type: String, required: true },
    conversationId: { type: String, ref: "Conversation", required: true },
    userId: { type: String, ref: "User", required: true },
    displayNameSnapshot: { type: String, required: true, maxlength: 80 },
    counsellorVerifiedSnapshot: { type: Boolean, required: true, default: false },
    joinedAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "conversationParticipants",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  participantSchema.index({ conversationId: 1, userId: 1 }, {
    unique: true,
    name: "conversation_participants_pair_unique"
  });
  participantSchema.index({ userId: 1, joinedAt: -1 }, {
    name: "conversation_participants_user"
  });

  const messageSchema = new Schema({
    _id: { type: String, required: true },
    conversationId: { type: String, ref: "Conversation", required: true },
    senderUserId: { type: String, ref: "User", required: true },
    senderNameSnapshot: { type: String, required: true, maxlength: 80 },
    messageText: { type: String, required: true, minlength: 1, maxlength: 2000 },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "chatMessages",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  messageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 }, {
    name: "chat_messages_conversation_created"
  });

  const roleAuditSchema = new Schema({
    _id: { type: String, required: true },
    actorUserId: { type: String, ref: "User", required: true },
    targetUserId: { type: String, ref: "User", required: true },
    previousRole: { type: String, required: true, enum: ["student", "counsellor", "admin"] },
    newRole: { type: String, required: true, enum: ["student", "counsellor", "admin"] },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "adminRoleAudit",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  roleAuditSchema.index({ targetUserId: 1, createdAt: -1 }, {
    name: "admin_role_audit_target_created"
  });

  const notificationSchema = new Schema({
    _id: { type: String, required: true },
    userId: { type: String, ref: "User", required: true },
    type: {
      type: String,
      required: true,
      enum: [
        "chat_invitation",
        "invitation_accepted",
        "invitation_declined",
        "chat_message",
        "role_changed",
        "community_comment",
        "community_reaction",
        "skill_exchange_proposal",
        "skill_exchange_response",
        "group_invitation",
        "group_join_request",
        "group_membership",
        "group_discussion_reply"
      ]
    },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 240 },
    resourceType: {
      type: String,
      required: true,
      enum: [
        "invitation",
        "conversation",
        "account",
        "community_post",
        "community_comment",
        "skill_exchange_proposal",
        "group",
        "group_invitation",
        "group_join_request",
        "group_discussion",
        "group_reply"
      ]
    },
    resourceId: { type: String, required: true },
    createdAt: { type: Date, required: true, default: Date.now },
    readAt: { type: Date, default: null }
  }, {
    collection: "notifications",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  notificationSchema.index({ userId: 1, createdAt: -1 }, {
    name: "notifications_user_created"
  });
  notificationSchema.index({ createdAt: 1 }, {
    expireAfterSeconds: 180 * 24 * 60 * 60,
    name: "notifications_retention"
  });

  const communityPostSchema = new Schema({
    _id: { type: String, required: true },
    authorUserId: { type: String, ref: "User", required: true },
    authorDisplayName: { type: String, required: true, maxlength: 80 },
    body: { type: String, required: true, minlength: 1, maxlength: 3000 },
    status: {
      type: String,
      required: true,
      enum: ["published", "hidden", "removed"],
      default: "published"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null }
  }, {
    collection: "communityPosts",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  communityPostSchema.index({ status: 1, deletedAt: 1, createdAt: -1, _id: -1 }, {
    name: "community_posts_feed"
  });
  communityPostSchema.index({ authorUserId: 1, createdAt: -1 }, {
    name: "community_posts_author"
  });
  communityPostSchema.index({ body: "text" }, {
    name: "community_posts_body_search"
  });

  const communityCommentSchema = new Schema({
    _id: { type: String, required: true },
    postId: { type: String, ref: "CommunityPost", required: true },
    parentCommentId: { type: String, ref: "CommunityComment", default: null },
    authorUserId: { type: String, ref: "User", required: true },
    authorDisplayName: { type: String, required: true, maxlength: 80 },
    body: { type: String, required: true, minlength: 1, maxlength: 1200 },
    status: {
      type: String,
      required: true,
      enum: ["published", "hidden", "removed"],
      default: "published"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    deletedAt: { type: Date, default: null }
  }, {
    collection: "communityComments",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  communityCommentSchema.index({ postId: 1, status: 1, createdAt: 1, _id: 1 }, {
    name: "community_comments_post"
  });
  communityCommentSchema.index({ parentCommentId: 1, createdAt: 1 }, {
    name: "community_comments_replies"
  });

  const communityReactionSchema = new Schema({
    _id: { type: String, required: true },
    postId: { type: String, ref: "CommunityPost", required: true },
    userId: { type: String, ref: "User", required: true },
    type: {
      type: String,
      required: true,
      enum: ["proud", "congratulations", "keep_going", "inspiring", "well_done"]
    },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "communityReactions",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  communityReactionSchema.index({ postId: 1, userId: 1 }, {
    unique: true,
    name: "community_reactions_post_user_unique"
  });
  communityReactionSchema.index({ postId: 1, type: 1 }, {
    name: "community_reactions_post_type"
  });

  const communityReportSchema = new Schema({
    _id: { type: String, required: true },
    reporterUserId: { type: String, ref: "User", required: true },
    targetType: { type: String, required: true, enum: ["post", "comment"] },
    targetId: { type: String, required: true },
    reason: {
      type: String,
      required: true,
      enum: ["harassment", "spam", "misinformation", "unsafe_content", "other"]
    },
    details: { type: String, default: "", maxlength: 1000 },
    status: {
      type: String,
      required: true,
      enum: ["pending", "under_review", "resolved", "rejected"],
      default: "pending"
    },
    resolutionNote: { type: String, default: "", maxlength: 1000 },
    reviewedByUserId: { type: String, ref: "User", default: null },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    resolvedAt: { type: Date, default: null }
  }, {
    collection: "communityReports",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  communityReportSchema.index({ targetType: 1, targetId: 1, reporterUserId: 1 }, {
    unique: true,
    name: "community_reports_reporter_target_unique"
  });
  communityReportSchema.index({ status: 1, createdAt: 1 }, {
    name: "community_reports_moderation_queue"
  });

  const moderationActionSchema = new Schema({
    _id: { type: String, required: true },
    reportId: { type: String, ref: "CommunityReport", required: true },
    actorUserId: { type: String, ref: "User", required: true },
    targetType: { type: String, required: true, enum: ["post", "comment"] },
    targetId: { type: String, required: true },
    action: {
      type: String,
      required: true,
      enum: ["under_review", "resolved", "rejected", "hidden", "removed", "restored"]
    },
    note: { type: String, default: "", maxlength: 1000 },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "moderationActions",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  moderationActionSchema.index({ reportId: 1, createdAt: 1 }, {
    name: "moderation_actions_report"
  });

  const skillListingSchema = new Schema({
    _id: { type: String, required: true },
    ownerUserId: { type: String, ref: "User", required: true },
    title: { type: String, required: true, minlength: 3, maxlength: 100 },
    description: { type: String, required: true, minlength: 1, maxlength: 2000 },
    category: { type: String, required: true, minlength: 2, maxlength: 80 },
    categoryKey: { type: String, required: true, maxlength: 80 },
    experienceLevel: {
      type: String,
      required: true,
      enum: ["beginner", "intermediate", "advanced", "expert"]
    },
    exchangeMethod: {
      type: String,
      required: true,
      enum: ["teaching", "skill_swap", "both"]
    },
    canTeach: { type: String, required: true, minlength: 1, maxlength: 1000 },
    wantsToLearn: { type: String, required: true, minlength: 1, maxlength: 1000 },
    status: {
      type: String,
      required: true,
      enum: ["active", "inactive"],
      default: "active"
    },
    moderationStatus: {
      type: String,
      required: true,
      enum: ["pending", "approved", "rejected", "suspended"],
      default: "pending"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    deletedAt: { type: Date, default: null }
  }, {
    collection: "skillListings",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  skillListingSchema.index({
    status: 1,
    moderationStatus: 1,
    deletedAt: 1,
    createdAt: -1,
    _id: -1
  }, { name: "skill_listings_public_feed" });
  skillListingSchema.index({
    status: 1,
    moderationStatus: 1,
    deletedAt: 1,
    categoryKey: 1,
    createdAt: -1,
    _id: -1
  }, { name: "skill_listings_public_category" });
  skillListingSchema.index({
    ownerUserId: 1,
    deletedAt: 1,
    createdAt: -1
  }, { name: "skill_listings_owner_created" });
  skillListingSchema.index({
    title: "text",
    description: "text",
    category: "text",
    canTeach: "text",
    wantsToLearn: "text"
  }, { name: "skill_listings_text_search" });

  const skillExchangeProposalSchema = new Schema({
    _id: { type: String, required: true },
    listingId: { type: String, ref: "SkillListing", required: true },
    proposerUserId: { type: String, ref: "User", required: true },
    recipientUserId: { type: String, ref: "User", required: true },
    proposalType: {
      type: String,
      required: true,
      enum: ["teaching", "skill_swap"]
    },
    message: { type: String, required: true, minlength: 1, maxlength: 1000 },
    offeredSkill: { type: String, default: null, maxlength: 500 },
    status: {
      type: String,
      required: true,
      enum: ["pending", "accepted", "declined", "withdrawn", "cancelled"],
      default: "pending"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "skillExchangeProposals",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  skillExchangeProposalSchema.index(
    { listingId: 1, proposerUserId: 1 },
    {
      unique: true,
      partialFilterExpression: { status: "pending" },
      name: "skill_proposals_one_pending_per_listing_proposer"
    }
  );
  skillExchangeProposalSchema.index({
    recipientUserId: 1,
    status: 1,
    createdAt: -1
  }, { name: "skill_proposals_recipient_status_created" });
  skillExchangeProposalSchema.index({
    proposerUserId: 1,
    status: 1,
    createdAt: -1
  }, { name: "skill_proposals_proposer_status_created" });

  const skillModerationActionSchema = new Schema({
    _id: { type: String, required: true },
    listingId: { type: String, ref: "SkillListing", required: true },
    adminUserId: { type: String, ref: "User", required: true },
    action: {
      type: String,
      required: true,
      enum: ["approved", "rejected", "suspended", "restored"]
    },
    reason: { type: String, required: true, minlength: 1, maxlength: 1000 },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "skillModerationActions",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  skillModerationActionSchema.index({
    listingId: 1,
    createdAt: -1
  }, { name: "skill_moderation_actions_listing_created" });
  skillModerationActionSchema.index({
    adminUserId: 1,
    createdAt: -1
  }, { name: "skill_moderation_actions_admin_created" });

  const groupSchema = new Schema({
    _id: { type: String, required: true },
    ownerUserId: { type: String, ref: "User", required: true },
    name: { type: String, required: true, minlength: 3, maxlength: 80 },
    nameNormalized: { type: String, required: true, maxlength: 80 },
    description: { type: String, required: true, minlength: 1, maxlength: 1500 },
    category: { type: String, required: true, minlength: 2, maxlength: 60 },
    categoryKey: { type: String, required: true, maxlength: 60 },
    rules: { type: String, default: "", maxlength: 2000 },
    visibility: {
      type: String,
      required: true,
      enum: ["public", "private"]
    },
    joinPolicy: {
      type: String,
      required: true,
      enum: ["open", "approval"]
    },
    status: {
      type: String,
      required: true,
      enum: ["active", "archived"],
      default: "active"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    archivedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null }
  }, {
    collection: "groups",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupSchema.index({
    visibility: 1,
    status: 1,
    deletedAt: 1,
    categoryKey: 1,
    createdAt: -1,
    _id: -1
  }, { name: "groups_discovery" });
  groupSchema.index({ ownerUserId: 1, deletedAt: 1, createdAt: -1 }, {
    name: "groups_owner_created"
  });
  groupSchema.index({ nameNormalized: 1, status: 1, deletedAt: 1 }, {
    name: "groups_name_prefix"
  });
  groupSchema.index({ name: "text", description: "text", category: "text" }, {
    name: "groups_text_search"
  });

  const groupMembershipSchema = new Schema({
    _id: { type: String, required: true },
    groupId: { type: String, ref: "Group", required: true },
    userId: { type: String, ref: "User", required: true },
    role: {
      type: String,
      required: true,
      enum: ["member", "moderator"],
      default: "member"
    },
    status: {
      type: String,
      required: true,
      enum: ["active", "left", "banned"],
      default: "active"
    },
    joinedAt: { type: Date, required: true, default: Date.now },
    leftAt: { type: Date, default: null },
    bannedAt: { type: Date, default: null },
    bannedByUserId: { type: String, ref: "User", default: null },
    banReason: { type: String, default: "", maxlength: 1000 }
  }, {
    collection: "groupMemberships",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupMembershipSchema.index({ groupId: 1, userId: 1 }, {
    unique: true,
    name: "group_memberships_group_user_unique"
  });
  groupMembershipSchema.index({ groupId: 1, status: 1, role: 1, joinedAt: 1 }, {
    name: "group_memberships_group_active"
  });
  groupMembershipSchema.index({ userId: 1, status: 1, joinedAt: -1 }, {
    name: "group_memberships_user_active"
  });

  const groupInvitationSchema = new Schema({
    _id: { type: String, required: true },
    groupId: { type: String, ref: "Group", required: true },
    inviterUserId: { type: String, ref: "User", required: true },
    inviteeUserId: { type: String, ref: "User", required: true },
    status: {
      type: String,
      required: true,
      enum: ["pending", "accepted", "declined", "revoked"],
      default: "pending"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    respondedAt: { type: Date, default: null }
  }, {
    collection: "groupInvitations",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupInvitationSchema.index({ groupId: 1, inviteeUserId: 1 }, {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "group_invitations_one_pending"
  });
  groupInvitationSchema.index({ inviteeUserId: 1, status: 1, createdAt: -1 }, {
    name: "group_invitations_incoming"
  });
  groupInvitationSchema.index({ inviterUserId: 1, status: 1, createdAt: -1 }, {
    name: "group_invitations_outgoing"
  });

  const groupJoinRequestSchema = new Schema({
    _id: { type: String, required: true },
    groupId: { type: String, ref: "Group", required: true },
    requesterUserId: { type: String, ref: "User", required: true },
    status: {
      type: String,
      required: true,
      enum: ["pending", "approved", "rejected", "cancelled"],
      default: "pending"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    reviewedByUserId: { type: String, ref: "User", default: null },
    reviewedAt: { type: Date, default: null }
  }, {
    collection: "groupJoinRequests",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupJoinRequestSchema.index({ groupId: 1, requesterUserId: 1 }, {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "group_join_requests_one_pending"
  });
  groupJoinRequestSchema.index({ groupId: 1, status: 1, createdAt: 1 }, {
    name: "group_join_requests_group_status"
  });
  groupJoinRequestSchema.index({ requesterUserId: 1, status: 1, createdAt: -1 }, {
    name: "group_join_requests_user_status"
  });

  const groupDiscussionSchema = new Schema({
    _id: { type: String, required: true },
    groupId: { type: String, ref: "Group", required: true },
    authorUserId: { type: String, ref: "User", required: true },
    authorDisplayName: { type: String, required: true, maxlength: 80 },
    body: { type: String, required: true, minlength: 1, maxlength: 4000 },
    status: {
      type: String,
      required: true,
      enum: ["published", "hidden", "removed"],
      default: "published"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null }
  }, {
    collection: "groupDiscussions",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupDiscussionSchema.index({
    groupId: 1,
    status: 1,
    deletedAt: 1,
    createdAt: -1,
    _id: -1
  }, { name: "group_discussions_feed" });
  groupDiscussionSchema.index({ authorUserId: 1, createdAt: -1 }, {
    name: "group_discussions_author"
  });

  const groupReplySchema = new Schema({
    _id: { type: String, required: true },
    groupId: { type: String, ref: "Group", required: true },
    discussionId: { type: String, ref: "GroupDiscussion", required: true },
    authorUserId: { type: String, ref: "User", required: true },
    authorDisplayName: { type: String, required: true, maxlength: 80 },
    body: { type: String, required: true, minlength: 1, maxlength: 2000 },
    status: {
      type: String,
      required: true,
      enum: ["published", "hidden", "removed"],
      default: "published"
    },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null }
  }, {
    collection: "groupReplies",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupReplySchema.index({
    groupId: 1,
    discussionId: 1,
    status: 1,
    deletedAt: 1,
    createdAt: 1,
    _id: 1
  }, { name: "group_replies_discussion" });
  groupReplySchema.index({ authorUserId: 1, createdAt: -1 }, {
    name: "group_replies_author"
  });

  const groupModerationActionSchema = new Schema({
    _id: { type: String, required: true },
    groupId: { type: String, ref: "Group", required: true },
    actorUserId: { type: String, ref: "User", required: true },
    targetType: {
      type: String,
      required: true,
      enum: ["group", "member", "discussion", "reply"]
    },
    targetId: { type: String, required: true },
    action: {
      type: String,
      required: true,
      enum: [
        "group_archived",
        "group_restored",
        "member_removed",
        "member_banned",
        "member_unbanned",
        "moderator_promoted",
        "moderator_demoted",
        "ownership_transferred",
        "discussion_hidden",
        "discussion_removed",
        "discussion_restored",
        "reply_hidden",
        "reply_removed",
        "reply_restored"
      ]
    },
    reason: { type: String, default: "", maxlength: 1000 },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "groupModerationActions",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  groupModerationActionSchema.index({ groupId: 1, createdAt: -1 }, {
    name: "group_moderation_actions_group"
  });
  groupModerationActionSchema.index({ targetType: 1, targetId: 1, createdAt: -1 }, {
    name: "group_moderation_actions_target"
  });

  const gameMatchSchema = new Schema({
    _id: { type: String, required: true },
    gameType: { type: String, required: true, enum: ["checkers", "chess"] },
    redUserId: { type: String, ref: "User", required: true },
    blackUserId: { type: String, ref: "User", required: true },
    board: {
      type: [{
        type: String,
        enum: ["", "r", "R", "b", "B", "p", "n", "q", "k", "P", "N", "Q", "K"]
      }],
      required: true,
      validate: {
        validator: board => board.length === 64,
        message: "A game board must contain exactly 64 squares."
      }
    },
    currentTurn: { type: String, enum: ["r", "b"], required: true },
    forcedPiece: new Schema({
      row: { type: Number, min: 0, max: 7 },
      col: { type: Number, min: 0, max: 7 }
    }, { _id: false }),
    fen: { type: String, default: null, maxlength: 120 },
    pgn: { type: String, default: "", maxlength: 10000 },
    drawOfferByUserId: { type: String, ref: "User", default: null },
    status: {
      type: String,
      enum: ["active", "completed", "draw", "resigned"],
      required: true
    },
    winnerUserId: { type: String, ref: "User", default: null },
    resultReason: {
      type: String,
      enum: [
        null,
        "no_pieces",
        "no_legal_moves",
        "threefold_repetition",
        "fivefold_repetition",
        "no_progress",
        "checkmate",
        "stalemate",
        "insufficient_material",
        "fifty_move_rule",
        "seventyfive_move_rule",
        "agreement",
        "resignation"
      ],
      default: null
    },
    noProgressPlyCount: { type: Number, required: true, min: 0, default: 0 },
    moveCount: { type: Number, required: true, min: 0, default: 0 },
    initialPositionKey: { type: String, required: true, maxlength: 140 },
    version: { type: Number, required: true, min: 0, default: 0 },
    createdAt: { type: Date, required: true, default: Date.now },
    startedAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true, default: Date.now },
    completedAt: { type: Date, default: null }
  }, {
    collection: "gameMatches",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  gameMatchSchema.index({ gameType: 1, status: 1, createdAt: -1 }, {
    name: "game_matches_type_status_created"
  });
  gameMatchSchema.index({ redUserId: 1, status: 1, createdAt: -1 }, {
    name: "game_matches_red_player"
  });
  gameMatchSchema.index({ blackUserId: 1, status: 1, createdAt: -1 }, {
    name: "game_matches_black_player"
  });

  const gameChallengeSchema = new Schema({
    _id: { type: String, required: true },
    gameType: { type: String, required: true, enum: ["checkers", "chess"] },
    challengerUserId: { type: String, ref: "User", required: true },
    challengedUserId: { type: String, ref: "User", required: true },
    pairKey: { type: String, required: true, maxlength: 73 },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "cancelled", "expired"],
      required: true
    },
    matchId: { type: String, ref: "GameMatch", default: null },
    rematchOf: { type: String, ref: "GameMatch", default: null },
    createdAt: { type: Date, required: true, default: Date.now },
    respondedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }
  }, {
    collection: "gameChallenges",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  gameChallengeSchema.index({ gameType: 1, pairKey: 1, status: 1 }, {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "game_challenges_pending_pair_unique"
  });
  gameChallengeSchema.index({ challengedUserId: 1, status: 1, createdAt: -1 }, {
    name: "game_challenges_recipient"
  });
  gameChallengeSchema.index({ challengerUserId: 1, status: 1, createdAt: -1 }, {
    name: "game_challenges_sender"
  });
  gameChallengeSchema.index({ expiresAt: 1, status: 1 }, {
    name: "game_challenges_expiration"
  });

  const gameQueueEntrySchema = new Schema({
    _id: { type: String, required: true },
    gameType: { type: String, required: true, enum: ["checkers", "chess"] },
    userId: { type: String, ref: "User", required: true },
    status: { type: String, enum: ["waiting", "matched", "cancelled"], required: true },
    matchId: { type: String, ref: "GameMatch", default: null },
    createdAt: { type: Date, required: true, default: Date.now },
    updatedAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "gameQueueEntries",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  gameQueueEntrySchema.index({ userId: 1, status: 1 }, {
    unique: true,
    partialFilterExpression: { status: "waiting" },
    name: "game_queue_one_waiting_entry_per_user"
  });
  gameQueueEntrySchema.index({ gameType: 1, status: 1, createdAt: 1, _id: 1 }, {
    name: "game_queue_waiting_fifo"
  });

  const gameMoveSchema = new Schema({
    _id: { type: String, required: true },
    matchId: { type: String, ref: "GameMatch", required: true },
    ply: { type: Number, required: true, min: 1 },
    userId: { type: String, ref: "User", required: true },
    color: { type: String, enum: ["r", "b"], required: true },
    from: {
      row: { type: Number, required: true, min: 0, max: 7 },
      col: { type: Number, required: true, min: 0, max: 7 }
    },
    to: {
      row: { type: Number, required: true, min: 0, max: 7 },
      col: { type: Number, required: true, min: 0, max: 7 }
    },
    captured: new Schema({
      row: { type: Number, min: 0, max: 7 },
      col: { type: Number, min: 0, max: 7 }
    }, { _id: false }),
    promoted: { type: Boolean, required: true, default: false },
    san: { type: String, default: "", maxlength: 24 },
    uci: { type: String, default: "", maxlength: 8 },
    promotion: { type: String, enum: [null, "q", "r", "b", "n"], default: null },
    fenAfter: { type: String, default: null, maxlength: 120 },
    positionKey: { type: String, default: "", maxlength: 140 },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "gameMoves",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  gameMoveSchema.index({ matchId: 1, ply: 1 }, {
    unique: true,
    name: "game_moves_match_ply_unique"
  });
  gameMoveSchema.index({ matchId: 1, createdAt: -1 }, {
    name: "game_moves_match_created"
  });
  gameMoveSchema.index({ matchId: 1, positionKey: 1 }, {
    name: "game_moves_position_repetition"
  });

  const activeGamePlayerSchema = new Schema({
    _id: { type: String, ref: "User", required: true },
    gameType: { type: String, required: true, enum: ["checkers", "chess"] },
    matchId: { type: String, ref: "GameMatch", required: true },
    createdAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "activeGamePlayers",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  activeGamePlayerSchema.index({ matchId: 1 }, {
    name: "active_game_players_match"
  });

  const gamePlayerStatsSchema = new Schema({
    _id: { type: String, required: true },
    userId: { type: String, ref: "User", required: true },
    gameType: { type: String, required: true, enum: ["checkers", "chess"] },
    gamesPlayed: { type: Number, required: true, min: 0, default: 0 },
    wins: { type: Number, required: true, min: 0, default: 0 },
    losses: { type: Number, required: true, min: 0, default: 0 },
    draws: { type: Number, required: true, min: 0, default: 0 },
    updatedAt: { type: Date, required: true, default: Date.now }
  }, {
    collection: "gamePlayerStats",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });
  gamePlayerStatsSchema.index({ gameType: 1, wins: -1, gamesPlayed: -1, userId: 1 }, {
    name: "game_player_stats_leaderboard"
  });
  gamePlayerStatsSchema.index({ gameType: 1, userId: 1 }, {
    unique: true,
    name: "game_player_stats_user_unique"
  });

  const bootstrapSchema = new Schema({
    _id: { type: String, enum: ["singleton"], required: true },
    userId: { type: String, ref: "User", required: true, unique: true },
    status: { type: String, enum: ["complete"], required: true },
    createdAt: { type: Date, required: true },
    completedAt: { type: Date, required: true },
    roleRevision: { type: Number, required: true, default: 0, min: 0 }
  }, {
    collection: "systemRoleBootstrap",
    strict: "throw",
    versionKey: false,
    autoIndex: false
  });

  return {
    User: connection.model("User", userSchema),
    AuthSession: connection.model("AuthSession", sessionSchema),
    AuthActionToken: connection.model("AuthActionToken", actionTokenSchema),
    ChatInvitation: connection.model("ChatInvitation", invitationSchema),
    Conversation: connection.model("Conversation", conversationSchema),
    ConversationParticipant: connection.model("ConversationParticipant", participantSchema),
    ChatMessage: connection.model("ChatMessage", messageSchema),
    AdminRoleAudit: connection.model("AdminRoleAudit", roleAuditSchema),
    Notification: connection.model("Notification", notificationSchema),
    CommunityPost: connection.model("CommunityPost", communityPostSchema),
    CommunityComment: connection.model("CommunityComment", communityCommentSchema),
    CommunityReaction: connection.model("CommunityReaction", communityReactionSchema),
    CommunityReport: connection.model("CommunityReport", communityReportSchema),
    ModerationAction: connection.model("ModerationAction", moderationActionSchema),
    SkillListing: connection.model("SkillListing", skillListingSchema),
    SkillExchangeProposal: connection.model(
      "SkillExchangeProposal",
      skillExchangeProposalSchema
    ),
    SkillModerationAction: connection.model(
      "SkillModerationAction",
      skillModerationActionSchema
    ),
    Group: connection.model("Group", groupSchema),
    GroupMembership: connection.model("GroupMembership", groupMembershipSchema),
    GroupInvitation: connection.model("GroupInvitation", groupInvitationSchema),
    GroupJoinRequest: connection.model("GroupJoinRequest", groupJoinRequestSchema),
    GroupDiscussion: connection.model("GroupDiscussion", groupDiscussionSchema),
    GroupReply: connection.model("GroupReply", groupReplySchema),
    GroupModerationAction: connection.model(
      "GroupModerationAction",
      groupModerationActionSchema
    ),
    GameMatch: connection.model("GameMatch", gameMatchSchema),
    GameChallenge: connection.model("GameChallenge", gameChallengeSchema),
    GameQueueEntry: connection.model("GameQueueEntry", gameQueueEntrySchema),
    GameMove: connection.model("GameMove", gameMoveSchema),
    ActiveGamePlayer: connection.model("ActiveGamePlayer", activeGamePlayerSchema),
    GamePlayerStats: connection.model("GamePlayerStats", gamePlayerStatsSchema),
    SystemRoleBootstrap: connection.model("SystemRoleBootstrap", bootstrapSchema)
  };
}

module.exports = { createModels };
