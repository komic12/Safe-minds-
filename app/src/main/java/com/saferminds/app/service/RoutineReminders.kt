package com.saferminds.app.service

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.saferminds.app.MainActivity
import com.saferminds.app.SaferMindsApplication
import com.saferminds.app.data.local.PlannedEventEntity
import com.saferminds.app.data.local.TimetableClassEntity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

object RoutinePreferences {
    private const val FILE = "routine_preferences"
    private const val KEY_GREETING_ENABLED = "morning_greeting_enabled"
    private const val KEY_GREETING_NAME = "morning_greeting_name"
    private const val KEY_GREETING_HOUR = "morning_greeting_hour"
    private const val KEY_GREETING_MINUTE = "morning_greeting_minute"
    private const val KEY_GREETING_AUTO_MUSIC = "morning_greeting_auto_music"
    private const val KEY_GREETED_DAY = "morning_greeted_day"
    private const val KEY_USE_DND_HINT = "use_dnd_rest_hint"
    private const val KEY_REMINDER_SOUND_URI = "reminder_sound_uri"
    private const val KEY_REMINDER_SOUND_NAME = "reminder_sound_name"

    fun preferences(context: Context) =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun greetingEnabled(context: Context) =
        preferences(context).getBoolean(KEY_GREETING_ENABLED, false)

    fun setGreeting(context: Context, enabled: Boolean, name: String) {
        preferences(context).edit()
            .putBoolean(KEY_GREETING_ENABLED, enabled)
            .putString(KEY_GREETING_NAME, name)
            .apply()
    }

    fun setGreetingTime(context: Context, hour: Int, minute: Int) {
        preferences(context).edit()
            .putInt(KEY_GREETING_HOUR, hour)
            .putInt(KEY_GREETING_MINUTE, minute)
            .apply()
    }

    fun setGreetingAutoMusic(context: Context, enabled: Boolean) {
        preferences(context).edit().putBoolean(KEY_GREETING_AUTO_MUSIC, enabled).apply()
    }

    fun greetingAutoMusic(context: Context) =
        preferences(context).getBoolean(KEY_GREETING_AUTO_MUSIC, false)

    fun greetingTime(context: Context): Pair<Int, Int> {
        val prefs = preferences(context)
        return prefs.getInt(KEY_GREETING_HOUR, 7) to prefs.getInt(KEY_GREETING_MINUTE, 0)
    }

    fun greetedToday(context: Context, dayKey: String): Boolean =
        preferences(context).getString(KEY_GREETED_DAY, null) == dayKey

    fun markGreeted(context: Context, dayKey: String) {
        preferences(context).edit().putString(KEY_GREETED_DAY, dayKey).apply()
    }

    fun greetingName(context: Context) =
        preferences(context).getString(KEY_GREETING_NAME, "").orEmpty()

    fun useDoNotDisturbHint(context: Context) =
        preferences(context).getBoolean(KEY_USE_DND_HINT, false)

    fun setDoNotDisturbHint(context: Context, enabled: Boolean) {
        preferences(context).edit().putBoolean(KEY_USE_DND_HINT, enabled).apply()
    }

    fun reminderSoundUri(context: Context): Uri? =
        preferences(context).getString(KEY_REMINDER_SOUND_URI, null)?.let(Uri::parse)

    fun reminderSoundName(context: Context): String? =
        preferences(context).getString(KEY_REMINDER_SOUND_NAME, null)

    fun setReminderSound(context: Context, uri: Uri, name: String) {
        preferences(context).edit()
            .putString(KEY_REMINDER_SOUND_URI, uri.toString())
            .putString(KEY_REMINDER_SOUND_NAME, name)
            .apply()
    }

    fun clearReminderSound(context: Context) {
        preferences(context).edit()
            .remove(KEY_REMINDER_SOUND_URI)
            .remove(KEY_REMINDER_SOUND_NAME)
            .apply()
    }

    fun reminderChannelId(context: Context): String {
        val soundUri = reminderSoundUri(context) ?: return RoutineAlarmReceiver.CHANNEL_ID
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(soundUri.toString().toByteArray())
            .joinToString("") { byte -> "%02x".format(byte) }
        return "${RoutineAlarmReceiver.CHANNEL_ID}_$digest"
    }
}

class RoutineAlarmScheduler(private val context: Context) {
    private val alarmManager = context.getSystemService(AlarmManager::class.java)

    fun canScheduleExactAlarms(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()

    fun schedule(event: PlannedEventEntity) {
        val pendingIntent = reminderPendingIntent(context, event.id, event.title)
        scheduleAlarm(
            event.startsAtEpochMillis,
            pendingIntent,
            event.id.toInt(),
            showAsAlarmClock = RoutinePreferences.reminderSoundUri(context) != null
        )
    }

    fun cancel(eventId: Long) {
        val intent = Intent(context, RoutineAlarmReceiver::class.java)
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            eventId.toInt(),
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        pendingIntent?.let(alarmManager::cancel)
        pendingIntent?.cancel()
    }

    fun scheduleClass(timetableClass: TimetableClassEntity) {
        val now = System.currentTimeMillis()
        val classStartsAt = nextClassStartTime(timetableClass, now)
        val reminderAt = maxOf(now + 1_000L, classStartsAt - CLASS_REMINDER_LEAD_MILLIS)
        val pendingIntent = classReminderPendingIntent(context, timetableClass.id, classStartsAt)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && alarmManager.canScheduleExactAlarms()) {
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, reminderAt, pendingIntent)
        } else {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, reminderAt, pendingIntent)
        }
    }

    fun scheduleMorningGreeting(hour: Int, minute: Int) {
        val now = System.currentTimeMillis()
        val triggerAt = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now) add(Calendar.DAY_OF_YEAR, 1)
        }.timeInMillis
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            MORNING_ALARM_REQUEST_CODE,
            Intent(context, MorningGreetingReceiver::class.java)
                .setAction(MorningGreetingReceiver.ACTION_MORNING_ALARM),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        scheduleAlarm(triggerAt, pendingIntent, MORNING_ALARM_REQUEST_CODE, showAsAlarmClock = true)
    }

    fun cancelMorningGreeting() {
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            MORNING_ALARM_REQUEST_CODE,
            Intent(context, MorningGreetingReceiver::class.java)
                .setAction(MorningGreetingReceiver.ACTION_MORNING_ALARM),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        pendingIntent?.let(alarmManager::cancel)
        pendingIntent?.cancel()
    }

    fun cancelClass(classId: Long) {
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            classId.toInt(),
            Intent(context, TimetableClassAlarmReceiver::class.java),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        pendingIntent?.let(alarmManager::cancel)
        pendingIntent?.cancel()
    }

    private fun scheduleAlarm(
        triggerAt: Long,
        operation: PendingIntent,
        requestCode: Int,
        showAsAlarmClock: Boolean
    ) {
        if (canScheduleExactAlarms()) {
            if (!showAsAlarmClock) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, operation)
                return
            }
            val showAlarm = PendingIntent.getActivity(
                context,
                requestCode,
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            alarmManager.setAlarmClock(
                AlarmManager.AlarmClockInfo(triggerAt, showAlarm),
                operation
            )
        } else {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, operation)
        }
    }

    private fun nextClassStartTime(timetableClass: TimetableClassEntity, now: Long): Long =
        Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.DAY_OF_WEEK, timetableClass.dayOfWeek)
            set(Calendar.HOUR_OF_DAY, timetableClass.startMinutes / 60)
            set(Calendar.MINUTE, timetableClass.startMinutes % 60)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now) {
                add(Calendar.DAY_OF_YEAR, 7)
            }
        }.timeInMillis

    companion object {
        const val CLASS_REMINDER_LEAD_MILLIS = 30 * 60 * 1000L
        private const val MORNING_ALARM_REQUEST_CODE = 52_002

        fun reminderPendingIntent(context: Context, eventId: Long, title: String): PendingIntent =
            PendingIntent.getBroadcast(
                context,
                eventId.toInt(),
                Intent(context, RoutineAlarmReceiver::class.java)
                    .putExtra(RoutineAlarmReceiver.EXTRA_EVENT_ID, eventId)
                    .putExtra(RoutineAlarmReceiver.EXTRA_TITLE, title),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

        fun classReminderPendingIntent(
            context: Context,
            classId: Long,
            classStartsAt: Long
        ): PendingIntent =
            PendingIntent.getBroadcast(
                context,
                classId.toInt(),
                Intent(context, TimetableClassAlarmReceiver::class.java)
                    .putExtra(TimetableClassAlarmReceiver.EXTRA_CLASS_ID, classId)
                    .putExtra(TimetableClassAlarmReceiver.EXTRA_CLASS_STARTS_AT, classStartsAt),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
    }
}

class RoutineAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "Your planned event"
        val eventId = intent.getLongExtra(EXTRA_EVENT_ID, 0L)
        val appContext = context.applicationContext
        ensureNotificationChannel(appContext)
        val channelId = RoutinePreferences.reminderChannelId(appContext)
        val openApp = PendingIntent.getActivity(
            appContext,
            eventId.toInt(),
            Intent(appContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        RoutinePreferences.reminderSoundUri(appContext)?.let { soundUri ->
            try {
                MusicPlaybackServiceCommands.playAlarm(
                    appContext,
                    soundUri,
                    RoutinePreferences.reminderSoundName(appContext) ?: "Your alarm music"
                )
            } catch (error: Exception) {
                Log.e(TAG, "The selected routine alarm music could not be started.", error)
            }
        }
        try {
            NotificationManagerCompat.from(appContext).notify(
                eventId.toInt(),
                NotificationCompat.Builder(appContext, channelId)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle("Safer Minds routine reminder")
                    .setContentText(title)
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setAutoCancel(true)
                    .setContentIntent(openApp)
                    .build()
            )
        } catch (error: SecurityException) {
            Log.w(TAG, "Routine reminder could not be shown because notifications are not allowed.", error)
        }
    }

    companion object {
        const val EXTRA_EVENT_ID = "event_id"
        const val EXTRA_TITLE = "event_title"
        const val CHANNEL_ID = "routine_reminders_v2"
        private const val TAG = "SaferMindsRoutine"

        fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val soundUri = RoutinePreferences.reminderSoundUri(context)
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(
                    RoutinePreferences.reminderChannelId(context),
                    "Routine reminders",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Reminders for events you add to your routine."
                    if (soundUri != null) setSound(null, null)
                }
            )
        }
    }
}

class TimetableClassAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val classId = intent.getLongExtra(EXTRA_CLASS_ID, -1L)
        if (classId <= 0) return
        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val application = context.applicationContext as SaferMindsApplication
                val timetableClass = application.container.timetableClassDao.getById(classId)
                    ?: return@launch
                val startsAt = intent.getLongExtra(EXTRA_CLASS_STARTS_AT, 0L)
                    .takeIf { it > 0L }
                    ?: nextClassStartTime(timetableClass, System.currentTimeMillis())
                showClassReminder(context, timetableClass, startsAt)
                RoutineAlarmScheduler(application).scheduleClass(timetableClass)
            } catch (error: Exception) {
                Log.e(TAG, "Could not show or reschedule the timetable reminder.", error)
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun nextClassStartTime(timetableClass: TimetableClassEntity, after: Long): Long =
        Calendar.getInstance().apply {
            timeInMillis = after
            set(Calendar.DAY_OF_WEEK, timetableClass.dayOfWeek)
            set(Calendar.HOUR_OF_DAY, timetableClass.startMinutes / 60)
            set(Calendar.MINUTE, timetableClass.startMinutes % 60)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= after) add(Calendar.DAY_OF_YEAR, 7)
        }.timeInMillis

    private fun showClassReminder(
        context: Context,
        timetableClass: TimetableClassEntity,
        startsAt: Long
    ) {
        RoutineAlarmReceiver.ensureNotificationChannel(context)
        val channelId = RoutinePreferences.reminderChannelId(context)
        val startTime = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(startsAt))
        val location = timetableClass.venue.ifBlank { "Venue not specified" }
        val pendingIntent = PendingIntent.getActivity(
            context,
            timetableClass.id.toInt(),
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        try {
            NotificationManagerCompat.from(context).notify(
                timetableClass.id.toInt(),
                NotificationCompat.Builder(context, channelId)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle("Class reminder: ${timetableClass.courseName}")
                    .setContentText("$startTime · $location")
                    .setStyle(
                        NotificationCompat.BigTextStyle()
                            .bigText("${timetableClass.courseName} starts at $startTime. Venue: $location. This reminder is scheduled 30 minutes before class.")
                    )
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .build()
            )
        } catch (error: SecurityException) {
            Log.w(TAG, "Class reminder could not be shown because notifications are not allowed.", error)
        }
    }

    companion object {
        const val EXTRA_CLASS_ID = "timetable_class_id"
        const val EXTRA_CLASS_STARTS_AT = "timetable_class_starts_at"
        private const val TAG = "SaferMindsClassReminder"
    }
}

class RoutineBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED &&
            intent.action != Intent.ACTION_TIME_CHANGED &&
            intent.action != Intent.ACTION_TIMEZONE_CHANGED &&
            intent.action != Intent.ACTION_MY_PACKAGE_REPLACED
        ) return
        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val application = context.applicationContext as SaferMindsApplication
                val events = application.container.plannedEventDao.getUpcoming(System.currentTimeMillis())
                val scheduler = RoutineAlarmScheduler(application)
                events.filter(PlannedEventEntity::reminderEnabled).forEach(scheduler::schedule)
                val classes = application.container.timetableClassDao.getAll()
                classes.filter(TimetableClassEntity::reminderEnabled).forEach(scheduler::scheduleClass)
                if (RoutinePreferences.greetingEnabled(application)) {
                    val (hour, minute) = RoutinePreferences.greetingTime(application)
                    scheduler.scheduleMorningGreeting(hour, minute)
                }
            } catch (error: Exception) {
                Log.e(TAG, "Could not restore saved routine reminders.", error)
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        private const val TAG = "SaferMindsRoutine"
    }
}

class MorningGreetingReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_MORNING_ALARM || !RoutinePreferences.greetingEnabled(context)) return
        val now = Calendar.getInstance()
        val (hour, minute) = RoutinePreferences.greetingTime(context)

        val dayKey = "%04d-%03d".format(
            Locale.ROOT,
            now.get(Calendar.YEAR),
            now.get(Calendar.DAY_OF_YEAR)
        )
        if (RoutinePreferences.greetedToday(context, dayKey)) return
        RoutineAlarmScheduler(context.applicationContext).scheduleMorningGreeting(hour, minute)

        val name = RoutinePreferences.greetingName(context).trim().ifBlank { "there" }
        val speech = "Good morning, $name. It's time to wake up. Have a good day."
        val morningMusic = if (RoutinePreferences.greetingAutoMusic(context)) {
            RoutinePreferences.reminderSoundUri(context)
        } else null
        try {
            MusicPlaybackServiceCommands.playGreetingThenMusic(context, speech, morningMusic)
            RoutinePreferences.markGreeted(context, dayKey)
        } catch (error: Exception) {
            Log.e(TAG, "Could not start the morning message and music.", error)
        }
    }

    companion object {
        const val ACTION_MORNING_ALARM = "com.saferminds.app.action.MORNING_ALARM"
        private const val TAG = "SaferMindsGreeting"
    }
}
