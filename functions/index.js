const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { logger } = require("firebase-functions");

initializeApp();

const database = getFirestore();
const messaging = getMessaging();

exports.notifyChatMessage = onDocumentCreated(
  {
    document: "chatRooms/{roomId}/messages/{messageId}",
    region: "africa-south1",
  },
  async (event) => {
    const message = event.data?.data();
    const senderUid = message?.senderUid;
    if (typeof senderUid !== "string" || typeof message?.text !== "string") {
      logger.warn("Skipping a chat notification for a malformed message.", {
        roomId: event.params.roomId,
        messageId: event.params.messageId,
      });
      return;
    }

    const roomSnapshot = await database
      .collection("chatRooms")
      .doc(event.params.roomId)
      .get();
    if (!roomSnapshot.exists) {
      logger.warn("Skipping a chat notification because the room no longer exists.", {
        roomId: event.params.roomId,
      });
      return;
    }

    const participants = roomSnapshot.get("participants");
    if (!Array.isArray(participants) || participants.length !== 2) {
      logger.warn("Skipping a chat notification for a room with invalid participants.", {
        roomId: event.params.roomId,
      });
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
      (document) => typeof document.get("token") === "string",
    );
    const tokens = tokenDocuments.map((document) => document.get("token"));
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
        (result.error?.code === "messaging/registration-token-not-registered" ||
          result.error?.code === "messaging/invalid-registration-token")
      ) {
        staleTokens.push(tokenDocuments[index].ref);
      }
    });
    if (staleTokens.length > 0) {
      const batch = database.batch();
      staleTokens.forEach((reference) => batch.delete(reference));
      await batch.commit();
    }
  },
);
