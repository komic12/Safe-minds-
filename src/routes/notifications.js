const express = require("express");
const { z } = require("zod");
const { AppError } = require("../utils/errors");

function createNotificationsRouter({ database }) {
  const router = express.Router();
  const { Notification } = database.models;

  router.get("/", async (request, response) => {
    const filter = { userId: request.auth.userId };
    const [notifications, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .limit(100)
        .lean()
        .exec(),
      Notification.countDocuments({ ...filter, readAt: null }).exec()
    ]);

    response.json({
      notifications: notifications.map(notification => ({
        id: notification._id,
        type: notification.type,
        title: notification.title,
        body: notification.body,
        resourceType: notification.resourceType,
        resourceId: notification.resourceId,
        createdAt: notification.createdAt,
        readAt: notification.readAt
      })),
      unreadCount
    });
  });

  router.patch("/read-all", async (request, response) => {
    const result = await Notification.updateMany(
      { userId: request.auth.userId, readAt: null },
      { $set: { readAt: new Date() } },
      { runValidators: true }
    ).exec();
    response.json({ updated: result.modifiedCount });
  });

  router.patch("/:notificationId/read", async (request, response) => {
    const notificationId = z.string().uuid().safeParse(request.params.notificationId);
    if (!notificationId.success) {
      throw new AppError(400, "invalid_notification", "The notification ID is invalid.");
    }

    const updated = await Notification.findOneAndUpdate(
      { _id: notificationId.data, userId: request.auth.userId },
      { $set: { readAt: new Date() } },
      { returnDocument: "after", runValidators: true }
    ).lean().exec();
    if (!updated) {
      throw new AppError(404, "notification_not_found", "This notification is unavailable.");
    }
    response.json({ read: true });
  });

  return router;
}

module.exports = { createNotificationsRouter };
