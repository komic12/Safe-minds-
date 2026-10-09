package com.saferminds.app.data.monitoring

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.content.SharedPreferences
import com.saferminds.app.service.MessageNotificationListenerService
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.LocalDate

data class MessageMonitoringState(
    val notificationAccessGranted: Boolean = false,
    val flaggedMessagesToday: Int = 0,
    val promptLevel: Int = 0,
    val acknowledgedPromptLevel: Int = 0,
    val urgentSignalSeenToday: Boolean = false
) {
    val hasPendingPrompt: Boolean
        get() = promptLevel > acknowledgedPromptLevel
}

object MessageMonitoringStore {
    private const val PREFERENCES_NAME = "message_monitoring"
    private const val KEY_DAY = "day"
    private const val KEY_COUNT = "flagged_count"
    private const val KEY_PROMPT_LEVEL = "prompt_level"
    private const val KEY_ACKNOWLEDGED_LEVEL = "acknowledged_level"
    private const val KEY_URGENT_SEEN = "urgent_seen"
    private const val KEY_PROCESSED_KEYS = "processed_notification_keys"

    private lateinit var preferences: SharedPreferences
    private val mutableState = MutableStateFlow(MessageMonitoringState())
    val state: StateFlow<MessageMonitoringState> = mutableState.asStateFlow()

    @Synchronized
    fun initialize(context: Context) {
        if (!::preferences.isInitialized) {
            preferences = context.applicationContext.getSharedPreferences(
                PREFERENCES_NAME,
                Context.MODE_PRIVATE
            )
        }
        refreshDay()
        publish(notificationAccessGranted = mutableState.value.notificationAccessGranted)
    }

    @Synchronized
    fun refreshNotificationAccess(context: Context) {
        initialize(context)
        val enabledComponents = Settings.Secure.getString(
            context.contentResolver,
            "enabled_notification_listeners"
        ).orEmpty()
        val component = ComponentName(context, MessageNotificationListenerService::class.java)
        val enabled = enabledComponents.split(':').any { flattened ->
            ComponentName.unflattenFromString(flattened) == component
        }
        publish(notificationAccessGranted = enabled)
    }

    @Synchronized
    fun recordFlaggedMessage(dedupeKey: String, urgent: Boolean): Int? {
        ensureInitialized()
        refreshDay()
        val seenKeys = preferences.getStringSet(KEY_PROCESSED_KEYS, emptySet()).orEmpty().toMutableSet()
        if (!seenKeys.add(dedupeKey)) return null

        val count = preferences.getInt(KEY_COUNT, 0) + 1
        val urgentSeen = preferences.getBoolean(KEY_URGENT_SEEN, false) || urgent
        val previousPrompt = preferences.getInt(KEY_PROMPT_LEVEL, 0)
        val nextPrompt = when {
            urgentSeen -> 3
            count >= 6 -> 2
            count >= 3 -> 1
            else -> 0
        }
        if (seenKeys.size > 500) {
            seenKeys.remove(seenKeys.first())
        }
        preferences.edit()
            .putInt(KEY_COUNT, count)
            .putBoolean(KEY_URGENT_SEEN, urgentSeen)
            .putStringSet(KEY_PROCESSED_KEYS, seenKeys)
            .putInt(KEY_PROMPT_LEVEL, maxOf(previousPrompt, nextPrompt))
            .apply()

        publish(notificationAccessGranted = mutableState.value.notificationAccessGranted)
        return nextPrompt.takeIf { it > previousPrompt }
    }

    @Synchronized
    fun acknowledgeCurrentPrompt() {
        ensureInitialized()
        refreshDay()
        val level = preferences.getInt(KEY_PROMPT_LEVEL, 0)
        preferences.edit().putInt(KEY_ACKNOWLEDGED_LEVEL, level).apply()
        publish(notificationAccessGranted = mutableState.value.notificationAccessGranted)
    }

    private fun ensureInitialized() {
        check(::preferences.isInitialized) {
            "MessageMonitoringStore must be initialized by the application first."
        }
    }

    private fun refreshDay() {
        ensureInitialized()
        val today = LocalDate.now().toString()
        if (preferences.getString(KEY_DAY, null) != today) {
            preferences.edit()
                .clear()
                .putString(KEY_DAY, today)
                .apply()
        }
    }

    private fun publish(notificationAccessGranted: Boolean) {
        mutableState.value = MessageMonitoringState(
            notificationAccessGranted = notificationAccessGranted,
            flaggedMessagesToday = preferences.getInt(KEY_COUNT, 0),
            promptLevel = preferences.getInt(KEY_PROMPT_LEVEL, 0),
            acknowledgedPromptLevel = preferences.getInt(KEY_ACKNOWLEDGED_LEVEL, 0),
            urgentSignalSeenToday = preferences.getBoolean(KEY_URGENT_SEEN, false)
        )
    }
}
