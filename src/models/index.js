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
        "community_reaction"
      ]
    },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 240 },
    resourceType: {
      type: String,
      required: true,
      enum: ["invitation", "conversation", "account", "community_post", "community_comment"]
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
    SystemRoleBootstrap: connection.model("SystemRoleBootstrap", bootstrapSchema)
  };
}

module.exports = { createModels };
