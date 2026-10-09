package com.saferminds.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.saferminds.app.MainActivity
import org.json.JSONArray
import java.util.Locale

data class MusicQueueItem(val uri: String, val title: String)
data class MusicPlaybackSnapshot(
    val isPlaying: Boolean,
    val isPreparing: Boolean,
    val uri: String?,
    val title: String?,
    val position: Int,
    val duration: Int
)

object MusicPlaybackServiceCommands {
    const val ACTION_STATE = "com.saferminds.app.music.STATE"
    const val EXTRA_IS_PLAYING = "is_playing"
    const val EXTRA_IS_PREPARING = "is_preparing"
    const val EXTRA_URI = "track_uri"
    const val EXTRA_TITLE = "track_title"
    const val EXTRA_POSITION = "position"
    const val EXTRA_DURATION = "duration"
    const val KEY_PLAYING = "is_playing"
    const val KEY_PREPARING = "is_preparing"
    const val KEY_URI = "track_uri"
    const val KEY_TITLE = "track_title"
    const val KEY_POSITION = "position"
    const val KEY_DURATION = "duration"

    fun play(
        context: Context,
        queue: List<MusicQueueItem>,
        startIndex: Int,
        alarm: Boolean = false
    ) {
        require(queue.isNotEmpty()) { "Choose at least one song to play." }
        require(startIndex in queue.indices) { "Choose a valid song to play." }
        val intent = Intent(context, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_PLAY)
            .putStringArrayListExtra(MusicPlaybackService.EXTRA_QUEUE_URIS, ArrayList(queue.map { it.uri }))
            .putStringArrayListExtra(MusicPlaybackService.EXTRA_QUEUE_TITLES, ArrayList(queue.map { it.title }))
            .putExtra(MusicPlaybackService.EXTRA_START_INDEX, startIndex)
            .putExtra(MusicPlaybackService.EXTRA_ALARM, alarm)
        ContextCompat.startForegroundService(context, intent)
    }

    fun playAlarm(context: Context, uri: Uri, title: String) {
        play(context, listOf(MusicQueueItem(uri.toString(), title)), 0, alarm = true)
    }

    fun playGreetingThenMusic(context: Context, greeting: String, uri: Uri?) {
        val intent = Intent(context, MusicPlaybackService::class.java)
            .setAction(MusicPlaybackService.ACTION_MORNING_GREETING)
            .putExtra(MusicPlaybackService.EXTRA_GREETING, greeting)
            .putExtra(MusicPlaybackService.EXTRA_GREETING_MUSIC_URI, uri?.toString())
            .putExtra(MusicPlaybackService.EXTRA_GREETING_MUSIC_TITLE, uri?.lastPathSegment ?: "Morning music")
        ContextCompat.startForegroundService(context, intent)
    }

    fun pause(context: Context) = command(context, MusicPlaybackService.ACTION_PAUSE)
    fun resume(context: Context) = command(context, MusicPlaybackService.ACTION_RESUME)
    fun next(context: Context) = command(context, MusicPlaybackService.ACTION_NEXT)
    fun previous(context: Context) = command(context, MusicPlaybackService.ACTION_PREVIOUS)
    fun stop(context: Context) = command(context, MusicPlaybackService.ACTION_STOP)
    fun seekTo(context: Context, position: Int) =
        command(context, MusicPlaybackService.ACTION_SEEK, MusicPlaybackService.EXTRA_SEEK_POSITION to position)

    fun state(context: Context) = context.getSharedPreferences(STATE_FILE, Context.MODE_PRIVATE)

    fun snapshot(context: Context): MusicPlaybackSnapshot {
        val state = state(context)
        return MusicPlaybackSnapshot(
            isPlaying = state.getBoolean(KEY_PLAYING, false),
            isPreparing = state.getBoolean(KEY_PREPARING, false),
            uri = state.getString(KEY_URI, null),
            title = state.getString(KEY_TITLE, null),
            position = state.getInt(KEY_POSITION, 0),
            duration = state.getInt(KEY_DURATION, 0)
        )
    }

    private fun command(context: Context, action: String, extra: Pair<String, Int>? = null) {
        val intent = Intent(context, MusicPlaybackService::class.java).setAction(action)
        extra?.let { intent.putExtra(it.first, it.second) }
        context.startService(intent)
    }

    internal const val STATE_FILE = "background_music_state"
}

class MusicPlaybackService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val audioManager by lazy { getSystemService(AudioManager::class.java) }
    private var player: MediaPlayer? = null
    private var queue = emptyList<MusicQueueItem>()
    private var currentIndex = 0
    private var alarmPlayback = false
    private var textToSpeech: TextToSpeech? = null
    private var focusRequest: AudioFocusRequest? = null
    private var hasAudioFocus = false
    private var resumeAfterFocusGain = false
    private var wakeLock: PowerManager.WakeLock? = null

    private val focusListener = AudioManager.OnAudioFocusChangeListener { focus ->
        when (focus) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                hasAudioFocus = true
                if (resumeAfterFocusGain) {
                    resumeAfterFocusGain = false
                    player?.start()
                    publishState()
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                resumeAfterFocusGain = player?.isPlaying == true
                player?.pause()
                publishState()
            }
            AudioManager.AUDIOFOCUS_LOSS -> {
                resumeAfterFocusGain = false
                player?.pause()
                publishState()
            }
        }
    }

    private val publishPlaybackState = object : Runnable {
        override fun run() {
            player?.let {
                persistAndBroadcast(
                    isPlaying = it.isPlaying,
                    isPreparing = false,
                    position = runCatching { it.currentPosition }.getOrDefault(0),
                    duration = runCatching { it.duration }.getOrDefault(0)
                )
            }
            handler.postDelayed(this, STATE_INTERVAL_MILLIS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
        handler.post(publishPlaybackState)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY -> {
                queue = readQueue(intent)
                currentIndex = intent.getIntExtra(EXTRA_START_INDEX, 0).coerceIn(0, (queue.size - 1).coerceAtLeast(0))
                alarmPlayback = intent.getBooleanExtra(EXTRA_ALARM, false)
                if (queue.isNotEmpty()) {
                    startForegroundCompat(buildNotification(queue[currentIndex].title))
                    playCurrent()
                } else stopSelf()
            }
            ACTION_MORNING_GREETING -> {
                val greeting = intent.getStringExtra(EXTRA_GREETING).orEmpty()
                val uri = intent.getStringExtra(EXTRA_GREETING_MUSIC_URI)
                val title = intent.getStringExtra(EXTRA_GREETING_MUSIC_TITLE) ?: "Morning music"
                player?.release()
                player = null
                focusRequest?.let(audioManager::abandonAudioFocusRequest)
                focusRequest = null
                hasAudioFocus = false
                alarmPlayback = true
                startForegroundCompat(buildNotification("Morning message"))
                requestAlarmWakeLock()
                speakThenPlay(greeting, uri, title)
            }
            ACTION_PAUSE -> {
                player?.pause()
                publishState()
            }
            ACTION_RESUME -> {
                player?.start()
                publishState()
            }
            ACTION_NEXT -> if (currentIndex < queue.lastIndex) {
                currentIndex++
                playCurrent()
            }
            ACTION_PREVIOUS -> if (currentIndex > 0) {
                currentIndex--
                playCurrent()
            }
            ACTION_SEEK -> {
                val seek = intent.getIntExtra(EXTRA_SEEK_POSITION, 0)
                player?.seekTo(seek.coerceAtLeast(0))
                publishState()
            }
            ACTION_STOP -> stopPlayback()
            null -> restorePlayback()
            else -> Log.w(TAG, "Ignoring unknown music action: ${intent.action}")
        }
        return START_STICKY
    }

    private fun readQueue(intent: Intent): List<MusicQueueItem> {
        val uris = intent.getStringArrayListExtra(EXTRA_QUEUE_URIS).orEmpty()
        val titles = intent.getStringArrayListExtra(EXTRA_QUEUE_TITLES).orEmpty()
        return uris.mapIndexed { index, uri ->
            MusicQueueItem(uri, titles.getOrNull(index) ?: "Phone music")
        }
    }

    private fun restorePlayback() {
        val preferences = MusicPlaybackServiceCommands.state(this)
        val serialized = preferences.getString(KEY_QUEUE, null) ?: run {
            stopSelf()
            return
        }
        queue = try {
            val values = JSONArray(serialized)
            (0 until values.length()).map { index ->
                val item = values.getJSONObject(index)
                MusicQueueItem(item.getString("uri"), item.getString("title"))
            }
        } catch (error: Exception) {
            Log.e(TAG, "Could not restore the saved music queue.", error)
            stopSelf()
            return
        }
        if (queue.isEmpty()) {
            stopSelf()
            return
        }
        currentIndex = preferences.getInt(KEY_INDEX, 0).coerceIn(0, queue.lastIndex)
        alarmPlayback = preferences.getBoolean(KEY_ALARM, false)
        startForegroundCompat(buildNotification(queue[currentIndex].title))
        playCurrent()
    }

    private fun playCurrent() {
        val item = queue.getOrNull(currentIndex) ?: run {
            stopPlayback()
            return
        }
        player?.release()
        player = null
        val serialized = JSONArray()
        queue.forEach { serialized.put(org.json.JSONObject().put("uri", it.uri).put("title", it.title)) }
        MusicPlaybackServiceCommands.state(this).edit()
            .putString(KEY_QUEUE, serialized.toString())
            .putInt(KEY_INDEX, currentIndex)
            .putBoolean(KEY_ALARM, alarmPlayback)
            .apply()
        persistAndBroadcast(false, true, 0, 0, item)
        try {
            if (alarmPlayback) requestAlarmWakeLock()
            val audioAttributes = AudioAttributes.Builder()
                .setUsage(if (alarmPlayback) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
            val nextPlayer = MediaPlayer().apply {
                setAudioAttributes(audioAttributes)
                setWakeMode(
                    applicationContext,
                    PowerManager.PARTIAL_WAKE_LOCK
                )
                setOnPreparedListener { prepared ->
                    if (requestFocus()) {
                        prepared.start()
                        updateNotification(item.title)
                        publishState()
                    } else {
                        Log.w(TAG, "Audio focus was not granted for music playback.")
                        stopPlayback()
                    }
                }
                setOnCompletionListener {
                    if (currentIndex < queue.lastIndex) {
                        currentIndex++
                        playCurrent()
                    } else {
                        stopPlayback()
                    }
                }
                setOnErrorListener { _, what, extra ->
                    Log.e(TAG, "Music playback failed (what=$what, extra=$extra).")
                    stopPlayback()
                    true
                }
                setDataSource(this@MusicPlaybackService, Uri.parse(item.uri))
                prepareAsync()
            }
            player = nextPlayer
            updateNotification(item.title)
        } catch (error: Exception) {
            Log.e(TAG, "Could not prepare music track ${item.title}.", error)
            stopPlayback()
        }
    }

    private fun speakThenPlay(greeting: String, musicUri: String?, title: String) {
        if (greeting.isBlank()) {
            playGreetingMusic(musicUri, title)
            return
        }
        requestFocus()
        textToSpeech?.shutdown()
        var finished = false
        fun finishGreeting() {
            if (finished) return
            finished = true
            handler.post {
                textToSpeech?.shutdown()
                textToSpeech = null
                playGreetingMusic(musicUri, title)
            }
        }
        textToSpeech = TextToSpeech(applicationContext) { status ->
            val engine = textToSpeech
            if (status != TextToSpeech.SUCCESS || engine == null) {
                Log.e(TAG, "Text-to-speech engine could not initialize for the morning message.")
                finishGreeting()
                return@TextToSpeech
            }
            engine.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            val languageStatus = engine.setLanguage(Locale.getDefault())
            if (languageStatus == TextToSpeech.LANG_MISSING_DATA ||
                languageStatus == TextToSpeech.LANG_NOT_SUPPORTED
            ) {
                Log.w(TAG, "Device TTS does not support ${Locale.getDefault()}; using English.")
                engine.setLanguage(Locale.US)
            }
            engine.setSpeechRate(0.92f)
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) = Unit
                override fun onDone(utteranceId: String?) = finishGreeting()
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) = finishGreeting()
                override fun onError(utteranceId: String?, errorCode: Int) {
                    Log.e(TAG, "TTS failed to speak the morning message (error=$errorCode).")
                    finishGreeting()
                }
            })
            val result = engine.speak(greeting, TextToSpeech.QUEUE_FLUSH, null, MORNING_UTTERANCE_ID)
            if (result == TextToSpeech.ERROR) {
                Log.e(TAG, "TTS rejected the morning message.")
                finishGreeting()
            }
        }
    }

    private fun playGreetingMusic(uri: String?, title: String) {
        if (uri.isNullOrBlank()) {
            stopPlayback()
            return
        }
        queue = listOf(MusicQueueItem(uri, title))
        currentIndex = 0
        alarmPlayback = true
        playCurrent()
    }

    private fun requestFocus(): Boolean {
        if (hasAudioFocus) return true
        val attributes = AudioAttributes.Builder()
            .setUsage(if (alarmPlayback) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(focusListener)
            .build()
        focusRequest = request
        hasAudioFocus = audioManager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return hasAudioFocus
    }

    private fun publishState() {
        val current = player
        persistAndBroadcast(
            isPlaying = current?.isPlaying == true,
            isPreparing = false,
            position = runCatching { current?.currentPosition ?: 0 }.getOrDefault(0),
            duration = runCatching { current?.duration ?: 0 }.getOrDefault(0),
            item = queue.getOrNull(currentIndex)
        )
    }

    private fun persistAndBroadcast(
        isPlaying: Boolean,
        isPreparing: Boolean,
        position: Int,
        duration: Int,
        item: MusicQueueItem? = queue.getOrNull(currentIndex)
    ) {
        MusicPlaybackServiceCommands.state(this).edit()
            .putBoolean(KEY_PLAYING, isPlaying)
            .putBoolean(KEY_PREPARING, isPreparing)
            .putString(KEY_URI, item?.uri)
            .putString(KEY_TITLE, item?.title)
            .putInt(KEY_POSITION, position)
            .putInt(KEY_DURATION, duration)
            .apply()
        sendBroadcast(
            Intent(MusicPlaybackServiceCommands.ACTION_STATE)
                .setPackage(packageName)
                .putExtra(MusicPlaybackServiceCommands.EXTRA_IS_PLAYING, isPlaying)
                .putExtra(MusicPlaybackServiceCommands.EXTRA_IS_PREPARING, isPreparing)
                .putExtra(MusicPlaybackServiceCommands.EXTRA_URI, item?.uri)
                .putExtra(MusicPlaybackServiceCommands.EXTRA_TITLE, item?.title)
                .putExtra(MusicPlaybackServiceCommands.EXTRA_POSITION, position)
                .putExtra(MusicPlaybackServiceCommands.EXTRA_DURATION, duration)
        )
    }

    private fun buildNotification(title: String): Notification {
        val openApp = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val pauseOrResume = PendingIntent.getService(
            this,
            1,
            Intent(this, MusicPlaybackService::class.java)
                .setAction(if (player?.isPlaying == true) ACTION_PAUSE else ACTION_RESUME),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stop = PendingIntent.getService(
            this,
            2,
            Intent(this, MusicPlaybackService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(if (player?.isPlaying == true) "Playing from Safer Minds" else "Safer Minds audio")
            .setCategory(
                if (alarmPlayback) NotificationCompat.CATEGORY_ALARM
                else NotificationCompat.CATEGORY_TRANSPORT
            )
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openApp)
            .addAction(
                if (player?.isPlaying == true) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                if (player?.isPlaying == true) "Pause" else "Resume",
                pauseOrResume
            )
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
        return builder.build()
    }

    private fun updateNotification(title: String) {
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, buildNotification(title))
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Music and morning alarm", NotificationManager.IMPORTANCE_LOW)
                .apply {
                    description = "Playback controls for music and scheduled morning messages."
                    setSound(null, null)
                }
        )
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopPlayback() {
        player?.release()
        player = null
        textToSpeech?.stop()
        textToSpeech?.shutdown()
        textToSpeech = null
        focusRequest?.let(audioManager::abandonAudioFocusRequest)
        focusRequest = null
        hasAudioFocus = false
        releaseAlarmWakeLock()
        persistAndBroadcast(false, false, 0, 0)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun requestAlarmWakeLock() {
        val powerManager = getSystemService(PowerManager::class.java)
        if (wakeLock?.isHeld == true) return
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$TAG:AlarmPlayback").apply {
            setReferenceCounted(false)
            acquire(MAX_ALARM_WAKELOCK_MILLIS)
        }
    }

    private fun releaseAlarmWakeLock() {
        wakeLock?.let { lock ->
            if (lock.isHeld) lock.release()
        }
        wakeLock = null
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        handler.removeCallbacks(publishPlaybackState)
        player?.release()
        player = null
        textToSpeech?.shutdown()
        textToSpeech = null
        focusRequest?.let(audioManager::abandonAudioFocusRequest)
        releaseAlarmWakeLock()
        super.onDestroy()
    }

    companion object {
        const val ACTION_PLAY = "com.saferminds.app.music.PLAY"
        const val ACTION_PAUSE = "com.saferminds.app.music.PAUSE"
        const val ACTION_RESUME = "com.saferminds.app.music.RESUME"
        const val ACTION_NEXT = "com.saferminds.app.music.NEXT"
        const val ACTION_PREVIOUS = "com.saferminds.app.music.PREVIOUS"
        const val ACTION_SEEK = "com.saferminds.app.music.SEEK"
        const val ACTION_STOP = "com.saferminds.app.music.STOP"
        const val ACTION_MORNING_GREETING = "com.saferminds.app.music.MORNING_GREETING"
        const val EXTRA_QUEUE_URIS = "queue_uris"
        const val EXTRA_QUEUE_TITLES = "queue_titles"
        const val EXTRA_START_INDEX = "start_index"
        const val EXTRA_ALARM = "alarm_playback"
        const val EXTRA_SEEK_POSITION = "seek_position"
        const val EXTRA_GREETING = "morning_greeting"
        const val EXTRA_GREETING_MUSIC_URI = "greeting_music_uri"
        const val EXTRA_GREETING_MUSIC_TITLE = "greeting_music_title"
        private const val CHANNEL_ID = "music_playback_v2"
        private const val NOTIFICATION_ID = 5201
        private const val TAG = "SaferMindsMusic"
        private const val STATE_INTERVAL_MILLIS = 1_000L
        private const val MAX_ALARM_WAKELOCK_MILLIS = 2 * 60 * 60 * 1000L
        private const val MORNING_UTTERANCE_ID = "safer-minds-morning-alarm"
        private const val KEY_QUEUE = "queue"
        private const val KEY_INDEX = "index"
        private const val KEY_ALARM = "alarm"
        private const val KEY_PLAYING = MusicPlaybackServiceCommands.KEY_PLAYING
        private const val KEY_PREPARING = MusicPlaybackServiceCommands.KEY_PREPARING
        private const val KEY_URI = MusicPlaybackServiceCommands.KEY_URI
        private const val KEY_TITLE = MusicPlaybackServiceCommands.KEY_TITLE
        private const val KEY_POSITION = MusicPlaybackServiceCommands.KEY_POSITION
        private const val KEY_DURATION = MusicPlaybackServiceCommands.KEY_DURATION
    }
}
