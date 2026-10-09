package com.saferminds.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.saferminds.app.MainActivity
import com.saferminds.app.data.monitoring.MessageMonitoringStore
import com.saferminds.app.data.monitoring.MessageSignalDetector
import java.security.MessageDigest

class MessageNotificationListenerService : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        MessageMonitoringStore.refreshNotificationAccess(this)
    }

    override fun onListenerDisconnected() {
        MessageMonitoringStore.refreshNotificationAccess(this)
        super.onListenerDisconnected()
        try {
            requestRebind(android.content.ComponentName(this, MessageNotificationListenerService::class.java))
        } catch (error: RuntimeException) {
            Log.w(TAG, "Android could not immediately reconnect the background notification listener.", error)
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (sbn.packageName == packageName) return
        val notification = sbn.notification ?: return
        if (notification.flags and Notification.FLAG_ONGOING_EVENT != 0) return
        if (notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return

        val extras = notification.extras ?: return
        val messagingBundles = extras.getParcelableArray(Notification.EXTRA_MESSAGES)
            ?.mapNotNull { it as? Bundle }
            .orEmpty()
        val isMessagingStyle = messagingBundles.isNotEmpty()
        if (notification.category != Notification.CATEGORY_MESSAGE && !isMessagingStyle) return

        if (isMessagingStyle) {
            messagingBundles.forEach { message ->
                val text = message.getCharSequence("text")?.toString().orEmpty()
                val timestamp = message.getLong("time", sbn.postTime)
                processMessage(sbn, text, timestamp)
            }
        } else {
            val text = buildList {
                extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.let(::add)
                extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.let(::add)
                extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
                    ?.map(CharSequence::toString)
                    ?.let(::addAll)
            }.distinct().joinToString(" ")
            processMessage(sbn, text, sbn.postTime)
        }
    }

    private fun processMessage(sbn: StatusBarNotification, text: String, timestamp: Long) {
        val signal = MessageSignalDetector.detect(text)
        if (!signal.isFlagged) return

        val digest = MessageDigest.getInstance("SHA-256")
            .digest("${sbn.key}:$timestamp".toByteArray())
            .joinToString("") { byte -> "%02x".format(byte) }
        val newPromptLevel = MessageMonitoringStore.recordFlaggedMessage(
            dedupeKey = digest,
            urgent = signal.isUrgent
        ) ?: return
        showCheckInNotification(newPromptLevel)
    }

    private fun showCheckInNotification(promptLevel: Int) {
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return
        createNotificationChannel()

        val pendingIntent = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val body = when (promptLevel) {
            3 -> "If you may be unsafe, contact someone you trust or local emergency support now."
            2 -> "Several message alerts were flagged today. A wellbeing check-in and support options are available."
            else -> "A wellbeing check-in is ready. Open Safer Minds to reflect on how you are doing."
        }

        try {
            NotificationManagerCompat.from(this).notify(
                NOTIFICATION_ID,
                NotificationCompat.Builder(this, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle("Safer Minds check-in")
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .build()
            )
        } catch (error: SecurityException) {
            Log.w(TAG, "Notification permission is not available; the in-app check-in remains available.", error)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ID,
                "Wellbeing check-ins",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Optional prompts to complete a private wellbeing check-in."
            }
        )
    }

    companion object {
        private const val TAG = "SaferMindsMonitor"
        private const val CHANNEL_ID = "wellbeing_check_ins"
        private const val NOTIFICATION_ID = 3015
    }
}
