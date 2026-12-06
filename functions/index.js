
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { getAuth } = require("firebase-admin/auth");

const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

initializeApp();

const database = getFirestore();
const messaging = getMessaging();
const auth = getAuth();

const REGION = "africa-south1";
const FIRST_ADMIN_EMAIL = "komic102@gmail.com";

const ALLOWED_ROLES = ["student", "counsellor", "admin"];

// ==========================================
// CHAT MESSAGE NOTIFICATIONS
// ==========================================

exports.notifyChatMessage = onDocumentCreated(
  {
    document: "chatRooms/{roomId}/messages/{messageId}",
    region: REGION,
  },
  async (event) => {
    if (process.env.FUNCTIONS_EMULATOR === "true") {
      logger.info("Skipping Firebase Cloud Messaging in the Functions emulator.");
      return;
    }

    const message = event.data?.data();
    const senderUid = message?.senderUid;

    if (
      typeof senderUid !== "string" ||
      typeof message?.text !== "string"
    ) {
      logger.warn("Malformed chat message notification skipped.");
      return;
    }

    const roomSnapshot = await database
      .collection("chatRooms")
      .doc(event.params.roomId)
      .get();

    if (!roomSnapshot.exists) {
      logger.warn("Chat room no longer exists.");
      return;
    }

    const participants = roomSnapshot.get("participants");

    if (!Array.isArray(participants) || participants.length !== 2) {
      logger.warn("Invalid chat room participants.");
      return;
    }

    const recipientUid = participants.find((uid) => uid !== senderUid);

    if (typeof recipientUid !== "string") return;

    const tokenSnapshot = await database
      .collection("users")
      .doc(recipientUid)
      .collection("chatPushTokens")
      .get();

    const tokenDocuments = tokenSnapshot.docs.filter(
      (document) => typeof document.get("token") === "string"
    );

    const tokens = tokenDocuments.map((document) =>
      document.get("token")
    );

    if (tokens.length === 0) return;

    const names = roomSnapshot.get("participantNames") || {};

    const senderName =
      typeof names[senderUid] === "string" && names[senderUid].trim()
        ? names[senderUid].trim().slice(0, 80)
        : "Someone";

    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: `New message from ${senderName}`,
        body: "Open Safer Minds to read your new message.",
      },
      data: {
        roomId: event.params.roomId,
        messageId: event.params.messageId,
      },
      android: {
        priority: "high",
        notification: {
          channelId: "chat_messages_v1",
        },
      },
    });

    const staleTokens = [];

    response.responses.forEach((result, index) => {
      if (
        !result.success &&
        (
          result.error?.code ===
            "messaging/registration-token-not-registered" ||
          result.error?.code ===
            "messaging/invalid-registration-token"
        )
      ) {
        staleTokens.push(tokenDocuments[index].ref);
      }
    });

    if (staleTokens.length > 0) {
      const batch = database.batch();

      staleTokens.forEach((reference) => batch.delete(reference));

      await batch.commit();
    }
  }
);

// ==========================================
// STUDENT ROLE INITIALIZATION
// ==========================================

exports.ensureStudentRole = onCall(
  { region: REGION },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Please sign in first."
      );
    }

    const uid = request.auth.uid;

    const profile = await database
      .collection("users")
      .doc(uid)
      .get();

    if (!profile.exists) {
      throw new HttpsError(
        "failed-precondition",
        "Your Safer Minds profile was not found."
      );
    }

    const account = await auth.getUser(uid);
    if (account.emailVerified !== true) {
      throw new HttpsError(
        "permission-denied",
        "Verify your email address before receiving a Safer Minds role."
      );
    }
    const claims = account.customClaims || {};
    const currentRole = claims.role;

    if (
      currentRole === "admin" ||
      currentRole === "counsellor"
    ) {
      return { success: true, role: currentRole };
    }

    if (
      currentRole &&
      currentRole !== "student"
    ) {
      throw new HttpsError(
        "permission-denied",
        "Invalid account role."
      );
    }

    if (profile.get("counsellorVerified") === true) {
      throw new HttpsError(
        "failed-precondition",
        "Your counsellor account requires administrator role assignment."
      );
    }

    if (currentRole !== "student") {
      await auth.setCustomUserClaims(uid, {
        ...claims,
        role: "student",
      });
    }

    return {
      success: true,
      role: "student",
    };
  }
);

// ==========================================
// ADMINISTRATOR ROLE MANAGEMENT
// ==========================================

exports.setUserRole = onCall(
  { region: REGION },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Please sign in first."
      );
    }

    const caller = await auth.getUser(request.auth.uid);

    if (caller.customClaims?.role !== "admin") {
      throw new HttpsError(
        "permission-denied",
        "Only an administrator can assign account roles."
      );
    }

    const { targetUid, role } = request.data || {};

    if (
      typeof targetUid !== "string" ||
      targetUid.trim().length === 0 ||
      !ALLOWED_ROLES.includes(role)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Provide a valid user ID and role."
      );
    }

    const target = await auth.getUser(targetUid);

    if (
      (role === "admin" || role === "counsellor") &&
      target.emailVerified !== true
    ) {
      throw new HttpsError(
        "failed-precondition",
        "The target account must verify its email before receiving a privileged role."
      );
    }

    const profileRef = database
      .collection("users")
      .doc(targetUid);

    const profile = await profileRef.get();

    if (!profile.exists) {
      throw new HttpsError(
        "not-found",
        "The target user's Safer Minds profile was not found."
      );
    }

    const existingClaims = target.customClaims || {};

    const verified = role === "counsellor";

    const batch = database.batch();

    batch.update(profileRef, {
      counsellorVerified: verified,
    });

    const memberRef = database
      .collection("memberDirectory")
      .doc(targetUid);

    const member = await memberRef.get();

    if (member.exists) {
      batch.update(memberRef, {
        counsellorVerified: verified,
      });
    }

    const inviteCode = profile.get("inviteCode");

    if (
      typeof inviteCode === "string" &&
      inviteCode.length > 0
    ) {
      const inviteRef = database
        .collection("inviteDirectory")
        .doc(inviteCode);

      const invite = await inviteRef.get();

      if (invite.exists) {
        batch.update(inviteRef, {
          counsellorVerified: verified,
        });
      }
    }

    // Set the trusted Authentication role first.
    await auth.setCustomUserClaims(targetUid, {
      ...existingClaims,
      role,
    });

    try {
      // Synchronize the Firestore directory records.
      await batch.commit();
    } catch (error) {
      logger.error(
        "Firestore role synchronization failed. Attempting claim rollback.",
        {
          targetUid,
          role,
          error: error.message,
        }
      );

      try {
        await auth.setCustomUserClaims(
          targetUid,
          existingClaims
        );
      } catch (rollbackError) {
        logger.error(
          "IMPORTANT: Role claim rollback also failed.",
          {
            targetUid,
            error: rollbackError.message,
          }
        );
      }

      throw new HttpsError(
        "internal",
        "Role assignment could not be completed. Please check the account before retrying."
      );
    }

    return {
      success: true,
      uid: targetUid,
      role,
    };
  }
);

// ==========================================
// ONE-TIME FIRST ADMINISTRATOR SETUP
// ==========================================

exports.bootstrapFirstAdmin = onCall(
  { region: REGION },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Please sign in first."
      );
    }

    const uid = request.auth.uid;

    const user = await auth.getUser(uid);

    if (
      user.email?.toLowerCase() !== FIRST_ADMIN_EMAIL ||
      user.emailVerified !== true
    ) {
      throw new HttpsError(
        "permission-denied",
        "The designated administrator must sign in with a verified email."
      );
    }

    const profileRef = database
      .collection("users")
      .doc(uid);

    const profile = await profileRef.get();

    if (!profile.exists) {
      throw new HttpsError(
        "failed-precondition",
        "Your Safer Minds profile does not exist."
      );
    }

    if (
      profile.get("uid") !== uid ||
      profile.get("email")?.toLowerCase() !== FIRST_ADMIN_EMAIL
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Your account profile does not match the designated administrator."
      );
    }

    const bootstrapRef = database
      .collection("system")
      .doc("roleBootstrap");

    // Atomically reserve the first administrator appointment.
    await database.runTransaction(async (transaction) => {
      const bootstrap = await transaction.get(bootstrapRef);

      if (
        bootstrap.exists &&
        bootstrap.get("uid") !== uid
      ) {
        throw new HttpsError(
          "already-exists",
          "The first administrator has already been appointed."
        );
      }

      if (!bootstrap.exists) {
        transaction.set(bootstrapRef, {
          uid,
          email: FIRST_ADMIN_EMAIL,
          status: "provisioning",
          createdAt: new Date(),
        });
      }
    });

    // Preserve unrelated custom claims.
    const existingClaims = user.customClaims || {};

    await auth.setCustomUserClaims(uid, {
      ...existingClaims,
      role: "admin",
    });

    // Complete the appointment after the claim is set.
    await bootstrapRef.update({
      status: "complete",
      completedAt: new Date(),
    });

    return {
      success: true,
      role: "admin",
      message: "First administrator successfully appointed.",
    };
  }
);
