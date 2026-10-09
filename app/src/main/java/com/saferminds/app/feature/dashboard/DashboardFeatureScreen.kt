package com.saferminds.app.feature.dashboard

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.Manifest
import android.app.AlarmManager
import android.app.DatePickerDialog
import android.app.NotificationManager
import android.app.TimePickerDialog
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Air
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.NotificationsNone
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Recommend
import androidx.compose.material.icons.filled.SupportAgent
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.saferminds.app.core.designsystem.Alert
import com.saferminds.app.core.designsystem.DeepBlue
import com.saferminds.app.core.designsystem.MutedInk
import com.saferminds.app.core.designsystem.Navy
import com.saferminds.app.core.designsystem.PaleCyan
import com.saferminds.app.core.designsystem.Success
import com.saferminds.app.data.monitoring.MessageMonitoringState
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.data.remote.FirebasePeerPalRepository
import com.saferminds.app.data.local.PlannedEventEntity
import com.saferminds.app.data.local.TimetableClassEntity
import com.saferminds.app.data.timetable.TimetableClassDraft
import com.saferminds.app.data.timetable.TimetablePdfParser
import com.saferminds.app.domain.repository.CheckInSummary
import com.saferminds.app.service.MessageNotificationListenerService
import com.saferminds.app.service.RoutineAlarmScheduler
import com.saferminds.app.service.RoutinePreferences
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.firebase.ai.Chat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date
import java.util.Calendar
import java.util.Locale

@Composable
fun DashboardFeatureScreen(
    destination: DashboardDestination,
    checkIns: List<CheckInSummary>,
    unreadNotifications: Int,
    messageMonitoring: MessageMonitoringState,
    checkInSaving: Boolean,
    checkInError: String?,
    initialMood: String,
    plannedEvents: List<PlannedEventEntity>,
    timetableClasses: List<TimetableClassEntity>,
    isSavingRoutineEvent: Boolean,
    displayName: String,
    targetChatName: String?,
    initialMusicQuery: String?,
    onBack: () -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit,
    onOpenChatByName: (String) -> Unit,
    onPlayMusic: (String) -> Unit,
    onCompleteWellbeingCheckIn: (String, Int, Boolean) -> Unit,
    onRefreshNotificationAccess: () -> Unit,
    onNotificationsRead: () -> Unit,
    onAddPlannedEvent: (String, Long, Boolean) -> Unit,
    onDeletePlannedEvent: (Long) -> Unit,
    onImportTimetableClasses: (List<TimetableClassEntity>) -> Unit,
    onDeleteTimetableClass: (Long) -> Unit,
    chatRepository: FirebaseChatRepository,
    peerPalRepository: FirebasePeerPalRepository,
    onSignOut: suspend (String) -> Unit
) {
    when (destination) {
        DashboardDestination.ChatRooms -> ChatRoomsScreen(
            repository = chatRepository,
            requestedMemberName = targetChatName,
            onBack = onBack,
            onSignOut = onSignOut,
            onOpenPeerPal = { onOpenDestination(DashboardDestination.PeerPalChat) }
        )
        DashboardDestination.Breathing -> BreathingScreen(
            onBack = onBack,
            onOpenSupport = { onOpenDestination(DashboardDestination.Counselling) }
        )
        DashboardDestination.PeerPalChat -> AiPeerPalChatScreen(
            onBack = onBack,
            onOpenDestination = onOpenDestination,
            onOpenChatByName = onOpenChatByName,
            onPlayMusic = onPlayMusic,
            onAddPlannedEvent = onAddPlannedEvent,
            onImportTimetableClasses = onImportTimetableClasses,
            actionError = checkInError,
            repository = peerPalRepository,
            chatRepository = chatRepository
        )
        DashboardDestination.Counselling -> CounsellingScreen(
            onBack = onBack,
            onOpenDestination = onOpenDestination
        )
        DashboardDestination.EmergencyHelp -> EmergencyHelpScreen(onBack)
        DashboardDestination.Notifications -> NotificationsScreen(
            unread = unreadNotifications,
            onBack = onBack,
            onMarkRead = onNotificationsRead,
            onOpenResources = { onOpenDestination(DashboardDestination.Resources) }
        )
        DashboardDestination.PeerSupport -> PeerSupportScreen(onBack, onOpenDestination)
        DashboardDestination.Recommendations -> RecommendationsScreen(onBack, onOpenDestination)
        DashboardDestination.Resources -> ResourcesScreen(onBack, onOpenDestination)
        DashboardDestination.TrustedPeople -> TrustedPeopleScreen(onBack)
        DashboardDestination.CheckInHistory -> CheckInHistoryScreen(checkIns, onBack)
        DashboardDestination.Privacy -> PrivacyScreen(onBack = onBack)
        DashboardDestination.StudySupport -> StudySupportScreen(
            classes = timetableClasses,
            isSaving = isSavingRoutineEvent,
            error = checkInError,
            onBack = onBack,
            onImportClasses = onImportTimetableClasses,
            onDeleteClass = onDeleteTimetableClass
        )
        DashboardDestination.MessageMonitoring -> MessageMonitoringScreen(
            state = messageMonitoring,
            onBack = onBack,
            onRefreshAccess = onRefreshNotificationAccess,
            onOpenCheckIn = { onOpenDestination(DashboardDestination.WellbeingCheckIn) }
        )
        DashboardDestination.WellbeingCheckIn -> DailyWellbeingCheckInScreen(
            initialMood = initialMood,
            isSaving = checkInSaving,
            saveError = checkInError,
            onBack = onBack,
            onComplete = onCompleteWellbeingCheckIn,
            onOpenDestination = onOpenDestination
        )
        DashboardDestination.RoutinePlanner -> RoutinePlannerScreen(
            displayName = displayName,
            plannedEvents = plannedEvents,
            isSaving = isSavingRoutineEvent,
            error = checkInError,
            onBack = onBack,
            onOpenMusic = { onOpenDestination(DashboardDestination.MusicPlayer) },
            onAddEvent = onAddPlannedEvent,
            onDeleteEvent = onDeletePlannedEvent
        )
        DashboardDestination.MusicPlayer -> MusicPlayerScreen(
            onBack = onBack,
            initialMusicQuery = initialMusicQuery
        )
    }
}

@Composable
private fun BreathingScreen(onBack: () -> Unit, onOpenSupport: () -> Unit) {
    val patterns = remember {
        listOf(
            BreathingPattern(
                name = "5–5",
                description = "Equal breathing",
                phases = listOf("Breathe in" to 5, "Breathe out" to 5)
            ),
            BreathingPattern(
                name = "Box",
                description = "Steady box breathing",
                phases = listOf(
                    "Breathe in" to 4,
                    "Hold gently" to 4,
                    "Breathe out" to 4,
                    "Pause gently" to 4
                )
            ),
            BreathingPattern(
                name = "4–6",
                description = "Longer, relaxed exhale",
                phases = listOf("Breathe in" to 4, "Breathe out slowly" to 6)
            ),
            BreathingPattern(
                name = "4–7–8",
                description = "Slow, settling breath",
                phases = listOf(
                    "Breathe in" to 4,
                    "Hold gently" to 7,
                    "Breathe out slowly" to 8
                )
            )
        )
    }
    var selectedPattern by remember { mutableStateOf(patterns.first()) }
    var isRunning by remember { mutableStateOf(false) }
    var phase by remember { mutableStateOf("Ready when you are") }
    var secondsRemaining by remember { mutableIntStateOf(0) }
    var completedRounds by remember { mutableIntStateOf(0) }
    var postExerciseFeeling by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(isRunning) {
        if (isRunning) {
            for (round in 1..4) {
                for ((name, seconds) in selectedPattern.phases) {
                    phase = name
                    for (second in seconds downTo 1) {
                        secondsRemaining = second
                        delay(1_000)
                    }
                }
                completedRounds = round
            }
            phase = "Exercise complete"
            secondsRemaining = 0
            isRunning = false
        } else if (secondsRemaining > 0) {
            phase = if (completedRounds == 0) "Ready when you are" else "Exercise paused"
            secondsRemaining = 0
        }
    }

    FeatureScaffold(title = "Guided breathing", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                "Choose a gentle breathing pattern. Keep each breath comfortable and stop if you feel dizzy or uncomfortable.",
                color = MutedInk,
                fontSize = 13.sp
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                patterns.forEach { pattern ->
                    FilterChip(
                        selected = selectedPattern == pattern,
                        onClick = {
                            if (!isRunning) {
                                selectedPattern = pattern
                                completedRounds = 0
                                postExerciseFeeling = null
                            }
                        },
                        label = { Text(pattern.name) },
                        enabled = !isRunning
                    )
                }
            }
            Text(selectedPattern.description, color = DeepBlue, fontWeight = FontWeight.SemiBold)
            Box(
                Modifier.size(190.dp).clip(CircleShape)
                    .background(Brush.linearGradient(listOf(Color(0xFFB9F4EC), Color(0xFFDAF3FF)))),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Default.Air, null, tint = DeepBlue, modifier = Modifier.size(34.dp))
                    Spacer(Modifier.height(10.dp))
                    Text(phase, color = Navy, fontSize = 19.sp, fontWeight = FontWeight.Bold)
                    if (secondsRemaining > 0) {
                        Text("${secondsRemaining}s", color = DeepBlue, fontSize = 32.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Text(
                selectedPattern.phases.joinToString(" · ") { (name, seconds) -> "$name $seconds" },
                color = MutedInk,
                fontSize = 12.sp
            )
            Text("$completedRounds of 4 rounds complete", color = DeepBlue, fontSize = 13.sp)
            Button(
                onClick = {
                    if (isRunning) {
                        isRunning = false
                    } else {
                        completedRounds = 0
                        isRunning = true
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (isRunning) "End exercise" else "Start breathing exercise")
            }
            if (completedRounds == 4 && !isRunning) {
                Text("How do you feel now?", color = Navy, fontWeight = FontWeight.SemiBold)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("Better", "Same", "Still struggling").forEach { feeling ->
                        OutlinedButton(onClick = {
                            postExerciseFeeling = feeling
                            if (feeling == "Still struggling") onOpenSupport()
                        }) { Text(feeling, fontSize = 11.sp) }
                    }
                }

                postExerciseFeeling?.takeUnless { it == "Still struggling" }?.let {
                    Text("Thanks for checking in. You selected: $it.", color = Success, fontSize = 13.sp)
                }
            }
            OutlinedButton(onClick = onOpenSupport, modifier = Modifier.fillMaxWidth()) {
                Text("Get more support")
            }
        }
    }
}

private data class BreathingPattern(
    val name: String,
    val description: String,
    val phases: List<Pair<String, Int>>
)

@Composable
private fun ResourcesScreen(onBack: () -> Unit, onOpenDestination: (DashboardDestination) -> Unit) {
    var expandedResource by remember { mutableStateOf<String?>(null) }
    val resources = listOf(
        "A grounding pause" to "Name five things you can see, four you can feel, three you can hear, two you can smell, and one you can taste.",
        "Make a small plan" to "Choose one manageable task, decide when you will begin, and give yourself credit for taking the first step.",
        "Reach out to someone" to "A short message to someone you trust can be enough to start a conversation. You do not have to explain everything at once.",
        "Take a breathing break" to "Try a short guided breathing exercise and return to your day at your own pace."
    )
    FeatureScaffold(title = "Well-being resources", onBack = onBack) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Text(
                    "Small, practical ideas to support your well-being. Use what feels helpful and skip anything that doesn’t.",
                    color = MutedInk,
                    modifier = Modifier.padding(bottom = 4.dp)
                )
            }
            items(resources) { (title, details) ->
                ExpandableResource(
                    title = title,
                    details = details,
                    expanded = expandedResource == title,
                    onClick = { expandedResource = if (expandedResource == title) null else title }
                )
            }
            item {
                FeatureAction("Try a breathing exercise", Icons.Default.Air) {
                    onOpenDestination(DashboardDestination.Breathing)
                }
            }
            item {
                Text(
                    "These suggestions are general information, not medical advice or a substitute for professional care.",
                    color = MutedInk,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(vertical = 8.dp)
                )
            }
        }
    }
}

@Composable
private fun PeerSupportScreen(
    onBack: () -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit
) {
    FeatureScaffold(title = "Peer support", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Group,
                title = "You don’t have to figure it out alone",
                body = "Peer support can help you feel heard and connected. Share only what you feel comfortable sharing."
            )
            FeatureInfoCard(
                icon = Icons.Default.Lock,
                title = "Keep your boundaries",
                body = "Choose a safe place to talk, avoid sharing private account details, and pause the conversation whenever you need."
            )
            FeatureAction("Open trusted people", Icons.Default.Person) {
                onOpenDestination(DashboardDestination.TrustedPeople)
            }
            FeatureAction("Browse well-being resources", Icons.Default.Book) {
                onOpenDestination(DashboardDestination.Resources)
            }
            Text(
                "Peer support is not a replacement for professional care. If you feel unsafe, use the Emergency help option.",
                color = MutedInk,
                fontSize = 12.sp
            )
        }
    }
}

@Composable
private fun CounsellingScreen(
    onBack: () -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit
) {
    val context = LocalContext.current
    val contactPreferences = remember(context) {
        context.getSharedPreferences("counselling_contact", android.content.Context.MODE_PRIVATE)
    }
    var counsellorEmail by rememberSaveable {
        mutableStateOf(contactPreferences.getString("email", "").orEmpty())
    }
    var therapistPhone by rememberSaveable {
        mutableStateOf(contactPreferences.getString("phone", "").orEmpty())
    }
    var reason by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var contactSaved by rememberSaveable {
        mutableStateOf(contactPreferences.contains("email") || contactPreferences.contains("phone"))
    }
    val validTherapistPhone = android.util.Patterns.PHONE.matcher(therapistPhone.trim()).matches()
    FeatureScaffold(title = "Counselling support", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.SupportAgent,
                title = "Request a counselling appointment",
                body = "Add your therapist’s phone number or email. If you choose to save them, the details stay on this device. Calls and emails open in your phone apps for you to review."
            )
            Button(
                onClick = { onOpenDestination(DashboardDestination.PeerPalChat) },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Chat one-on-one with AI Peer Pal")
            }
            Text(
                "AI Peer Pal uses Gemini through Firebase AI Logic. It is an AI companion, not a counsellor or emergency service.",
                color = MutedInk,
                fontSize = 12.sp
            )
            OutlinedTextField(
                value = counsellorEmail,
                onValueChange = { counsellorEmail = it; contactSaved = false; error = null },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("Therapist or campus counselling email") }
            )
            OutlinedTextField(
                value = therapistPhone,
                onValueChange = { therapistPhone = it; contactSaved = false; error = null },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("Therapist phone number (optional)") },
                supportingText = { Text("Calls use the phone dialler; nothing is placed automatically.") }
            )
            Button(
                onClick = {
                    contactPreferences.edit()
                        .putString("email", counsellorEmail.trim())
                        .putString("phone", therapistPhone.trim())
                        .apply()
                    contactSaved = true
                    error = null
                },
                enabled = counsellorEmail.isNotBlank() || therapistPhone.isNotBlank(),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (contactSaved) "Contact details saved on this device" else "Save contact details on this device")
            }
            if (contactSaved) {
                TextButton(
                    onClick = {
                        contactPreferences.edit().remove("email").remove("phone").apply()
                        counsellorEmail = ""
                        therapistPhone = ""
                        contactSaved = false
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Remove saved contact details")
                }
            }
            if (therapistPhone.isNotBlank()) {
                FeatureAction(
                    title = "Call therapist",
                    icon = Icons.Default.Call,
                    enabled = validTherapistPhone
                ) {
                    try {
                        context.startActivity(
                            Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", therapistPhone.trim(), null))
                        )
                    } catch (exception: ActivityNotFoundException) {
                        error = exception.message ?: "No dialler app is available on this device."
                    }
                }
            }
            OutlinedTextField(
                value = reason,
                onValueChange = { reason = it },
                modifier = Modifier.fillMaxWidth(),
                minLines = 3,
                label = { Text("What would you like support with?") }
            )
            Button(
                onClick = {
                    val emailIntent = Intent(
                        Intent.ACTION_SENDTO,
                        Uri.parse("mailto:${Uri.encode(counsellorEmail.trim())}")
                    ).apply {
                        putExtra(Intent.EXTRA_SUBJECT, "Request for a counselling appointment")
                        putExtra(
                            Intent.EXTRA_TEXT,
                            "Hello,\n\nI would like to ask about arranging a counselling appointment.\n\n" +
                                (reason.trim().takeIf(String::isNotEmpty)?.let { "I would like support with: $it\n\n" } ?: "") +
                                "Please let me know what times are available.\n"
                        )
                    }
                    try {
                        context.startActivity(emailIntent)
                    } catch (exception: ActivityNotFoundException) {
                        error = exception.message ?: "No email app is available on this device."
                    }
                },
                enabled = android.util.Patterns.EMAIL_ADDRESS.matcher(counsellorEmail.trim()).matches(),
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, null)
                Spacer(Modifier.width(8.dp))
                Text("Request a session by email")
            }
            error?.let { Text(it, color = Alert, fontSize = 13.sp) }
        }
    }
}

private data class PeerPalMessage(val fromUser: Boolean, val text: String)
private data class RestoredPeerPalConversation(
    val messages: List<PeerPalMessage>,
    val error: String? = null
)

private fun readPeerPalConversation(
    preferences: android.content.SharedPreferences,
    key: String
): RestoredPeerPalConversation {
    val serialized = preferences.getString(key, null)
        ?: return RestoredPeerPalConversation(
            listOf(PeerPalMessage(false, "Hi, I'm your AI Peer Pal. I'm here to listen. What's on your mind?"))
        )
    return try {
        val values = org.json.JSONArray(serialized)
        val messages = (0 until values.length()).map { index ->
            val item = values.getJSONObject(index)
            PeerPalMessage(
                fromUser = item.getBoolean("fromUser"),
                text = item.getString("text")
            )
        }
        RestoredPeerPalConversation(
            messages.ifEmpty {
                listOf(PeerPalMessage(false, "Hi, I'm your AI Peer Pal. I'm here to listen. What's on your mind?"))
            }
        )
    } catch (error: org.json.JSONException) {
        Log.e("SaferMindsPeerPal", "Saved local conversation could not be read.", error)
        RestoredPeerPalConversation(
            messages = listOf(PeerPalMessage(false, "Your saved conversation couldn't be loaded.")),
            error = "Saved AI conversation data is damaged and could not be restored."
        )
    }
}

private sealed interface PeerPalLocalCommand {
    data class PlayMusic(val query: String) : PeerPalLocalCommand
    data class OpenChat(val name: String) : PeerPalLocalCommand
    data class AddReminder(val title: String, val startsAtMillis: Long) : PeerPalLocalCommand
    data class AddClass(val timetableClass: TimetableClassEntity) : PeerPalLocalCommand
}

private fun parsePeerPalLocalCommand(message: String): PeerPalLocalCommand? {
    val text = message.trim()
    Regex("^(?:please\\s+)?play(?:\\s+music)?(?:\\s+called)?(?:\\s+(.+))?$", RegexOption.IGNORE_CASE)
        .matchEntire(text)?.let { return PeerPalLocalCommand.PlayMusic(it.groupValues[1].trim()) }

    Regex("^(?:please\\s+)?(?:open|go to)\\s+(?:the\\s+)?chat\\s+with\\s+(.+)$", RegexOption.IGNORE_CASE)
        .matchEntire(text)?.let { return PeerPalLocalCommand.OpenChat(it.groupValues[1].trim()) }
    Regex("^(?:please\\s+)?chat\\s+with\\s+(.+)$", RegexOption.IGNORE_CASE)
        .matchEntire(text)?.let { return PeerPalLocalCommand.OpenChat(it.groupValues[1].trim()) }

    val classPattern = Regex(
        "^(?:please\\s+)?(?:add|set|schedule)(?:\\s+my)?\\s+(?:class|timetable(?:\\s+entry)?)\\s+(.+?)\\s+every\\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\s+at\\s+(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?(?:\\s+(?:in|at)\\s+(.+))?$",
        RegexOption.IGNORE_CASE
    )
    classPattern.matchEntire(text)?.let { match ->
        val day = when (match.groupValues[2].lowercase(Locale.ROOT)) {
            "monday" -> Calendar.MONDAY
            "tuesday" -> Calendar.TUESDAY
            "wednesday" -> Calendar.WEDNESDAY
            "thursday" -> Calendar.THURSDAY
            "friday" -> Calendar.FRIDAY
            "saturday" -> Calendar.SATURDAY
            else -> Calendar.SUNDAY
        }
        val clock = parsePeerPalClock(match.groupValues[3], match.groupValues[4], match.groupValues[5])
            ?: return null
        return PeerPalLocalCommand.AddClass(
            TimetableClassEntity(
                courseName = match.groupValues[1].trim(),
                dayOfWeek = day,
                startMinutes = clock.first * 60 + clock.second,
                venue = match.groupValues[6].trim().ifBlank { "Not specified" },
                reminderEnabled = true
            )
        )
    }

    val reminderPattern = Regex(
        "^(?:please\\s+)?(?:remind me to|schedule|plan|set an alarm for)\\s+(.+?)\\s+(?:(?:on|for)\\s+)?(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\\d{4}-\\d{2}-\\d{2})\\s+at\\s+(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?$",
        RegexOption.IGNORE_CASE
    )
    reminderPattern.matchEntire(text)?.let { match ->
        val clock = parsePeerPalClock(match.groupValues[3], match.groupValues[4], match.groupValues[5])
            ?: return null
        val startsAt = parsePeerPalDate(match.groupValues[2], clock.first, clock.second) ?: return null
        if (startsAt <= System.currentTimeMillis()) return null
        return PeerPalLocalCommand.AddReminder(match.groupValues[1].trim(), startsAt)
    }
    return null
}

private fun parsePeerPalClock(hourText: String, minuteText: String, meridiem: String): Pair<Int, Int>? {
    val hour = hourText.toIntOrNull() ?: return null
    val minute = minuteText.toIntOrNull() ?: 0
    if (minute !in 0..59) return null
    val normalizedHour = when (meridiem.lowercase(Locale.ROOT)) {
        "am" -> if (hour in 1..12) hour % 12 else return null
        "pm" -> if (hour in 1..12) hour % 12 + 12 else return null
        else -> if (hour in 0..23) hour else return null
    }
    return normalizedHour to minute
}

private fun parsePeerPalDate(dayText: String, hour: Int, minute: Int): Long? {
    val calendar = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, hour)
        set(Calendar.MINUTE, minute)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }
    when (dayText.lowercase(Locale.ROOT)) {
        "today" -> Unit
        "tomorrow" -> calendar.add(Calendar.DAY_OF_YEAR, 1)
        "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday" -> {
            val requestedDay = when (dayText.lowercase(Locale.ROOT)) {
                "monday" -> Calendar.MONDAY
                "tuesday" -> Calendar.TUESDAY
                "wednesday" -> Calendar.WEDNESDAY
                "thursday" -> Calendar.THURSDAY
                "friday" -> Calendar.FRIDAY
                "saturday" -> Calendar.SATURDAY
                else -> Calendar.SUNDAY
            }
            var daysAhead = (requestedDay - calendar.get(Calendar.DAY_OF_WEEK) + 7) % 7
            if (daysAhead == 0) daysAhead = 7
            calendar.add(Calendar.DAY_OF_YEAR, daysAhead)
        }
        else -> {
            val parts = dayText.split("-")
            if (parts.size != 3) return null
            calendar.set(Calendar.YEAR, parts[0].toIntOrNull() ?: return null)
            calendar.set(Calendar.MONTH, (parts[1].toIntOrNull() ?: return null) - 1)
            calendar.set(Calendar.DAY_OF_MONTH, parts[2].toIntOrNull() ?: return null)
            if (calendar.get(Calendar.YEAR).toString() != parts[0] ||
                "%02d".format(calendar.get(Calendar.MONTH) + 1) != parts[1] ||
                "%02d".format(calendar.get(Calendar.DAY_OF_MONTH)) != parts[2]
            ) return null
        }
    }
    return calendar.timeInMillis
}

@Composable
private fun AiPeerPalChatScreen(
    onBack: () -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit,
    onOpenChatByName: (String) -> Unit,
    onPlayMusic: (String) -> Unit,
    onAddPlannedEvent: (String, Long, Boolean) -> Unit,
    onImportTimetableClasses: (List<TimetableClassEntity>) -> Unit,
    actionError: String?,
    repository: FirebasePeerPalRepository,
    chatRepository: FirebaseChatRepository
) {
    val context = LocalContext.current
    val conversationOwner = chatRepository.currentUserId() ?: "local"
    val conversationPreferences = remember(context) {
        context.getSharedPreferences("peer_pal_conversations", android.content.Context.MODE_PRIVATE)
    }
    val conversationKey = "conversation_$conversationOwner"
    val restoredConversation = remember(context, conversationKey) {
        readPeerPalConversation(conversationPreferences, conversationKey)
    }
    val messages = remember(context, conversationKey) {
        mutableStateListOf<PeerPalMessage>().apply { addAll(restoredConversation.messages) }
    }
    var draft by rememberSaveable { mutableStateOf("") }
    var errorMessage by remember { mutableStateOf(restoredConversation.error) }
    var chat by remember { mutableStateOf<Chat?>(null) }
    var isSending by remember { mutableStateOf(false) }
    var pendingSchedule by remember { mutableStateOf<PeerPalLocalCommand?>(null) }
    val messageListState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    fun persistConversation() {
        val serialized = org.json.JSONArray()
        messages.forEach { message ->
            serialized.put(
                org.json.JSONObject()
                    .put("fromUser", message.fromUser)
                    .put("text", message.text)
            )
        }
        conversationPreferences.edit().putString(conversationKey, serialized.toString()).apply()
    }

    fun appendMessage(message: PeerPalMessage) {
        messages += message
        persistConversation()
    }

    fun savePendingSchedule() {
        when (val schedule = pendingSchedule) {
            is PeerPalLocalCommand.AddReminder -> {
                onAddPlannedEvent(schedule.title, schedule.startsAtMillis, true)
                appendMessage(PeerPalMessage(fromUser = false, text = "Reminder submitted. You can review it under Plans & routine."))
                pendingSchedule = null
            }
            is PeerPalLocalCommand.AddClass -> {
                onImportTimetableClasses(listOf(schedule.timetableClass))
                appendMessage(PeerPalMessage(fromUser = false, text = "Class timetable entry submitted. You can review it under Study Support."))
                pendingSchedule = null
            }
            else -> Unit
        }
    }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) savePendingSchedule()
        else {
            pendingSchedule = null
            errorMessage = "Android notification permission is needed to send schedule reminders. Nothing was saved."
        }
    }

    LaunchedEffect(repository) {
        try {
            chat = repository.startChat()
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            Log.e("SaferMindsPeerPal", "Firebase AI could not initialize Peer Pal.", error)
            errorMessage = error.message
                ?: "Firebase AI could not initialize. Confirm Firebase AI Logic is enabled for this project."
        }
    }

    suspend fun submitMessage(text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty() || isSending) return
        appendMessage(PeerPalMessage(fromUser = true, text = trimmed))
        draft = ""
        errorMessage = null
        val crisisReply = peerPalCrisisResponse(trimmed)
        if (crisisReply != null) {
            appendMessage(PeerPalMessage(fromUser = false, text = crisisReply))
            return
        }
        when (val command = parsePeerPalLocalCommand(trimmed)) {
            is PeerPalLocalCommand.PlayMusic -> {
                appendMessage(PeerPalMessage(
                    fromUser = false,
                    text = if (command.query.isBlank()) "Opening your music library and starting a song."
                    else "Looking for “${command.query}” in your phone's music library."
                ))
                onPlayMusic(command.query)
                return
            }
            is PeerPalLocalCommand.OpenChat -> {
                appendMessage(PeerPalMessage(
                    fromUser = false,
                    text = "Opening your existing chat with ${command.name}. I won't send a message for you."
                ))
                onOpenChatByName(command.name)
                return
            }
            is PeerPalLocalCommand.AddReminder -> {
                pendingSchedule = command
                appendMessage(PeerPalMessage(
                    fromUser = false,
                    text = "I parsed a reminder request. Review the details and confirm before I save it."
                ))
                return
            }
            is PeerPalLocalCommand.AddClass -> {
                pendingSchedule = command
                appendMessage(PeerPalMessage(
                    fromUser = false,
                    text = "I parsed a weekly class entry. Review the course, day, time, and reminder before saving."
                ))
                return
            }
            null -> Unit
        }
        val activeChat = chat
        if (activeChat == null) {
            errorMessage = "Live AI is not connected. Check Firebase AI Logic setup and try again."
            return
        }

        val replyIndex = messages.size
        messages += PeerPalMessage(fromUser = false, text = "")
        val reply = StringBuilder()
        isSending = true
        try {
            activeChat.sendMessageStream(trimmed).collect { response ->
                reply.append(response.text.orEmpty())
                if (reply.isNotEmpty()) {
                    messages[replyIndex] = PeerPalMessage(fromUser = false, text = reply.toString())
                }
            }
            if (reply.isEmpty()) {
                messages.removeAt(replyIndex)
                errorMessage = "AI Peer Pal returned an empty reply. Please try again."
            }
            persistConversation()
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            if (reply.isEmpty()) messages.removeAt(replyIndex)
            persistConversation()
            Log.e("SaferMindsPeerPal", "Firebase AI request failed.", error)
            errorMessage = error.message
                ?: "AI Peer Pal could not reply. Check that Firebase AI Logic is enabled and try again."
        } finally {
            isSending = false
        }
    }

    val latestResponseIsUrgent = messages.lastOrNull()?.let {
        !it.fromUser && it.text.startsWith("If you may be in immediate danger")
    } == true

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) messageListState.animateScrollToItem(messages.lastIndex)
    }

    FeatureScaffold(title = "Chat with AI Peer Pal", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Favorite,
                title = "Live AI support",
                body = "AI Peer Pal uses Google's Gemini through Firebase AI Logic. This conversation is saved only on this device; messages are also sent to Google to generate replies. This is an AI companion, not counselling or emergency monitoring. On-device commands: “play [song]”, “open chat with [member]”, “add class [course] every Monday at 9am in [venue]”, or “remind me to [task] tomorrow at 9am”. Schedule changes are shown for confirmation first; chat commands only open existing accepted chats."
            )
            LazyColumn(
                state = messageListState,
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(messages) { message ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = if (message.fromUser) Arrangement.End else Arrangement.Start
                    ) {
                        Card(
                            modifier = Modifier.fillMaxWidth(0.86f),
                            colors = CardDefaults.cardColors(
                                containerColor = if (message.fromUser) PaleCyan else MaterialTheme.colorScheme.surface
                            ),
                            shape = RoundedCornerShape(18.dp)
                        ) {
                            Column(Modifier.padding(12.dp)) {
                                Text(
                                    if (message.fromUser) "You" else "AI Peer Pal",
                                    color = DeepBlue,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.sp
                                )
                                Spacer(Modifier.height(3.dp))
                                Text(message.text, color = Navy, fontSize = 14.sp)
                            }
                        }
                        when (val schedule = pendingSchedule) {
                            is PeerPalLocalCommand.AddReminder -> {
                                val time = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
                                    .format(Date(schedule.startsAtMillis))
                                AlertDialog(
                                    onDismissRequest = { pendingSchedule = null },
                                    title = { Text("Confirm reminder") },
                                    text = { Text("${schedule.title}\n$time\nA reminder alarm will be enabled.") },
                                    confirmButton = {
                                        TextButton(onClick = {
                                            if (
                                                android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU &&
                                                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                                            ) {
                                                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                                            } else {
                                                savePendingSchedule()
                                            }
                                        }) { Text("Save reminder") }
                                    },
                                    dismissButton = {
                                        TextButton(onClick = { pendingSchedule = null }) { Text("Cancel") }
                                    }
                                )
                            }
                            is PeerPalLocalCommand.AddClass -> {
                                val item = schedule.timetableClass
                                val timeText = "%02d:%02d".format(item.startMinutes / 60, item.startMinutes % 60)
                                AlertDialog(
                                    onDismissRequest = { pendingSchedule = null },
                                    title = { Text("Confirm weekly class") },
                                    text = {
                                        Text("${item.courseName}\n${weekdayName(item.dayOfWeek)} at $timeText\n${item.venue}\nReminder: 30 minutes before class.")
                                    },
                                    confirmButton = {
                                        TextButton(onClick = {
                                            if (
                                                android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU &&
                                                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                                            ) {
                                                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                                            } else {
                                                savePendingSchedule()
                                            }
                                        }) { Text("Save class") }
                                    },
                                    dismissButton = {
                                        TextButton(onClick = { pendingSchedule = null }) { Text("Cancel") }
                                    }
                                )
                            }
                            else -> Unit
                        }
                    }
                }
            }
            if (latestResponseIsUrgent) {
                OutlinedButton(
                    onClick = { onOpenDestination(DashboardDestination.EmergencyHelp) },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Open emergency help")
                }
            }
            errorMessage?.let { Text(it, color = Alert, fontSize = 12.sp) }
            actionError?.let { Text(it, color = Alert, fontSize = 12.sp) }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it.take(2_000) },
                    modifier = Modifier.weight(1f),
                    label = { Text("Message AI Peer Pal") },
                    maxLines = 3
                )
                IconButton(
                    onClick = { scope.launch { submitMessage(draft) } },
                    enabled = draft.isNotBlank() && !isSending
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send message")
                }
            }
            Text(
                "If you may be in immediate danger, contact local emergency services or someone you trust now.",
                color = MutedInk,
                fontSize = 11.sp
            )
        }
    }
}

private fun peerPalCrisisResponse(message: String): String? {
    val normalized = message.lowercase(Locale.ROOT)
    val urgentPhrases = listOf(
        "suicid",
        "kill myself",
        "end my life",
        "want to die",
        "hurt myself",
        "self-harm",
        "self harm",
        "can't stay safe",
        "cannot stay safe",
        "immediate danger"
    )
    return if (urgentPhrases.any(normalized::contains)) {
        "If you may be in immediate danger, contact your local emergency services or go to the nearest emergency department now. If you can, move near someone you trust and tell them you need help. I can't provide crisis monitoring. You can open the app's emergency-help options here."
    } else {
        null
    }
}

@Composable
private fun TrustedPeopleScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    val contactPreferences = remember(context) {
        context.getSharedPreferences("trusted_people", android.content.Context.MODE_PRIVATE)
    }
    val restoredContacts = remember(context) {
        try {
            val values = org.json.JSONArray(contactPreferences.getString("contacts", "[]"))
            RestoredTrustedContacts(
                contacts = (0 until values.length()).map { index ->
                    val item = values.getJSONObject(index)
                    item.getString("name") to item.getString("phone")
                }
            )
        } catch (error: org.json.JSONException) {
            Log.e("SaferMindsTrustedPeople", "Saved trusted contacts could not be read.", error)
            RestoredTrustedContacts(
                contacts = emptyList(),
                error = "Saved trusted contacts could not be loaded."
            )
        }
    }
    val contacts = remember(context) {
        mutableStateListOf<Pair<String, String>>().apply { addAll(restoredContacts.contacts) }
    }
    var showAddDialog by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var feedback by remember { mutableStateOf(restoredContacts.error) }

    fun persistContacts() {
        val serialized = org.json.JSONArray()
        contacts.forEach { (contactName, contactPhone) ->
            serialized.put(
                org.json.JSONObject()
                    .put("name", contactName)
                    .put("phone", contactPhone)
            )
        }
        contactPreferences.edit().putString("contacts", serialized.toString()).apply()
    }

    FeatureScaffold(title = "Trusted people", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Group,
                title = "Build your support circle",
                body = "Trusted names and phone numbers are saved locally on this device and are not uploaded to Safer Minds."
            )
            Button(onClick = { showAddDialog = true }, modifier = Modifier.fillMaxWidth()) {
                Text("Add a trusted person")
            }
            contacts.forEach { (contactName, contactPhone) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FeatureAction("$contactName · $contactPhone", Icons.Default.Call) {
                        try {
                            context.startActivity(
                                Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", contactPhone, null))
                            )
                        } catch (error: ActivityNotFoundException) {
                            feedback = error.message ?: "No dialer app is available on this device."
                        }
                    }
                    TextButton(onClick = {
                        contacts.remove(contactName to contactPhone)
                        persistContacts()
                    }) { Text("Remove") }
                }
            }
            feedback?.let { Text(it, color = Alert, fontSize = 13.sp) }
            if (contacts.isEmpty()) {
                Text("No trusted people added yet.", color = MutedInk, fontSize = 13.sp)
            }
        }
    }

    if (showAddDialog) {
        AlertDialog(
            onDismissRequest = { showAddDialog = false },
            title = { Text("Add a trusted person") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true)
                    OutlinedTextField(phone, { phone = it }, label = { Text("Phone number") }, singleLine = true)
                }
            },
            confirmButton = {
                TextButton(
                    enabled = name.isNotBlank() && phone.any(Char::isDigit),
                    onClick = {
                        contacts.add(name.trim() to phone.trim())
                        persistContacts()
                        name = ""
                        phone = ""
                        showAddDialog = false
                    }
                ) { Text("Add") }
            },
            dismissButton = { TextButton(onClick = { showAddDialog = false }) { Text("Cancel") } }
        )
    }
}

private data class RestoredTrustedContacts(
    val contacts: List<Pair<String, String>>,
    val error: String? = null
)

@Composable
private fun EmergencyHelpScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    var phoneNumber by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    FeatureScaffold(title = "Emergency help", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Phone,
                title = "If there is immediate danger",
                body = "Move to a safer place if you can, tell someone nearby, and contact your local emergency service."
            )
            FeatureInfoCard(
                icon = Icons.Default.SupportAgent,
                title = "If you need someone now",
                body = "Reach out to a trusted person or your local crisis support service. If possible, stay with someone you trust."
            )
            OutlinedTextField(
                value = phoneNumber,
                onValueChange = { phoneNumber = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Local emergency or crisis number") },
                singleLine = true
            )
            Button(
                onClick = {
                    try {
                        context.startActivity(
                            Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phoneNumber.trim(), null))
                        )
                    } catch (exception: ActivityNotFoundException) {
                        error = exception.message ?: "No dialer app is available on this device."
                    }
                },
                enabled = phoneNumber.any(Char::isDigit),
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(Icons.Default.Call, null)
                Spacer(Modifier.width(8.dp))
                Text("Open dialer")
            }
            error?.let { Text(it, color = Alert, fontSize = 13.sp) }
            Text(
                "This app does not provide emergency monitoring. Calls are placed only after you choose to continue in your phone app.",
                color = MutedInk,
                fontSize = 12.sp
            )
        }
    }
}

@Composable
private fun RecommendationsScreen(
    onBack: () -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit
) {
    FeatureScaffold(title = "Recommendations", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Recommend,
                title = "A small next step",
                body = "Choose one suggestion that feels manageable. You can skip any of these and come back later."
            )
            FeatureAction("Pause for a breathing exercise", Icons.Default.Air) {
                onOpenDestination(DashboardDestination.Breathing)
            }
            FeatureAction("Try a grounding resource", Icons.Default.Book) {
                onOpenDestination(DashboardDestination.Resources)
            }
            FeatureAction("Connect with someone you trust", Icons.Default.Group) {
                onOpenDestination(DashboardDestination.TrustedPeople)
            }
        }
    }
}

@Composable
private fun CheckInHistoryScreen(checkIns: List<CheckInSummary>, onBack: () -> Unit) {
    FeatureScaffold(title = "Check-in history", onBack = onBack) { padding ->
        if (checkIns.isEmpty()) {
            Column(
                Modifier.fillMaxSize().padding(padding).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Your check-ins will appear here.", color = Navy, fontWeight = FontWeight.Bold)
                Text("Start a daily check-in to begin building your personal history.", color = MutedInk)
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(checkIns) { entry ->
                    FeatureInfoCard(
                        icon = Icons.Default.Favorite,
                        title = entry.mood,
                        body = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
                            .format(Date(entry.completedAtEpochMillis))
                    )
                }
            }
        }
    }
}

@Composable
private fun NotificationsScreen(
    unread: Int,
    onBack: () -> Unit,
    onMarkRead: () -> Unit,
    onOpenResources: () -> Unit
) {
    FeatureScaffold(title = "Notifications", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.NotificationsNone,
                title = if (unread == 0) "No new notifications" else "$unread reminders",
                body = if (unread == 0) {
                    "This demo has no notification service configured yet. Your check-ins and support resources remain available anytime."
                } else {
                    "Take a moment for your daily check-in, or explore a support resource when it feels useful."
                }
            )
            if (unread > 0) {
                FeatureAction("Mark notifications as read", Icons.Default.CheckCircle, onClick = onMarkRead)
            } else {
                FeatureAction("Browse support resources", Icons.Default.Book, onClick = onOpenResources)
            }
        }
    }
}

@Composable
private fun PrivacyScreen(onBack: () -> Unit) {
    FeatureScaffold(title = "Privacy & safety", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Lock,
                title = "You stay in control",
                body = "Safer Minds does not analyze your messages. Community messages are visible to their participants and stored by Firebase."
            )
            FeatureInfoCard(
                icon = Icons.Default.CheckCircle,
                title = "Use support at your pace",
                body = "Well-being check-ins are saved on this device. The demo does not provide emergency monitoring or send counselling requests."
            )
        }
    }
}

@Composable
private fun MessageMonitoringScreen(
    state: MessageMonitoringState,
    onBack: () -> Unit,
    onRefreshAccess: () -> Unit,
    onOpenCheckIn: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var launchError by rememberSaveable { mutableStateOf<String?>(null) }
    val openListenerSettings = {
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                val detailIntent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(
                        Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                        ComponentName(context, MessageNotificationListenerService::class.java).flattenToString()
                    )
                try {
                    context.startActivity(detailIntent)
                } catch (_: ActivityNotFoundException) {
                    context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                }
            } else {
                context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
            launchError = null
        } catch (error: ActivityNotFoundException) {
            launchError = error.message ?: "Android notification access settings could not be opened."
        }
    }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) onRefreshAccess()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    FeatureScaffold(title = "Message monitoring", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Lock,
                title = if (state.notificationAccessGranted) {
                    "Automatic background scanning is on"
                } else {
                    "Automatic background scanning is off"
                },
                body = if (state.notificationAccessGranted) {
                    "Safer Minds checks new message notifications automatically while you use other apps; you do not need to keep Safer Minds open. Android manages the listener in the background. Only notification preview text is checked in memory; the app does not read your SMS inbox, show overlays, or listen to your microphone. Some apps hide previews, so those messages cannot be checked."
                } else {
                    "To scan incoming message notifications automatically in the background, enable Safer Minds notification access in Android Settings. This is optional and can be revoked there at any time. Without access, no notifications are scanned."
                }
            )
            FeatureInfoCard(
                icon = Icons.Default.NotificationsNone,
                title = "${state.flaggedMessagesToday} message notifications matched today",
                body = "Only a daily count and duplicate-detection identifiers are retained on this device. Message text is processed in memory and discarded; keyword matches can be wrong and are not a diagnosis."
            )
            Button(
                onClick = openListenerSettings,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    if (state.notificationAccessGranted) {
                        "Manage background scanning in Android Settings"
                    } else {
                        "Enable automatic background scanning"
                    }
                )
            }
            Text(
                "Scanning can run without permission to post Safer Minds alerts; allow Android notifications separately if you want system check-in reminders. You can turn scanning off any time in Android’s notification-access settings. Keyword matches can be wrong and are not a diagnosis. Thresholds are 3 and 6 matched notifications, or an urgent phrase.",
                color = MutedInk,
                fontSize = 12.sp
            )
            FeatureAction("Start a wellbeing check-in", Icons.Default.Favorite, onClick = onOpenCheckIn)
            launchError?.let { Text(it, color = Alert, fontSize = 13.sp) }
        }
    }
}

@Composable
private fun RoutinePlannerScreen(
    displayName: String,
    plannedEvents: List<PlannedEventEntity>,
    isSaving: Boolean,
    error: String?,
    onBack: () -> Unit,
    onOpenMusic: () -> Unit,
    onAddEvent: (String, Long, Boolean) -> Unit,
    onDeleteEvent: (Long) -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val notificationManager = context.getSystemService(NotificationManager::class.java)
    var eventTitle by rememberSaveable { mutableStateOf("") }
    var selectedAt by rememberSaveable {
        mutableLongStateOf(
            Calendar.getInstance().apply {
                add(Calendar.HOUR_OF_DAY, 1)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }.timeInMillis
        )
    }
    var reminderEnabled by rememberSaveable { mutableStateOf(true) }
    var morningGreetingEnabled by rememberSaveable {
        mutableStateOf(RoutinePreferences.greetingEnabled(context))
    }
    val (savedHour, savedMinute) = remember(context) { RoutinePreferences.greetingTime(context) }
    var greetingHour by rememberSaveable { mutableIntStateOf(savedHour) }
    var greetingMinute by rememberSaveable { mutableIntStateOf(savedMinute) }
    var showMorningMusicChoice by remember { mutableStateOf(false) }
    var selectedAlarmSound by remember {
        mutableStateOf(RoutinePreferences.reminderSoundName(context))
    }
    var dndHintEnabled by rememberSaveable {
        mutableStateOf(RoutinePreferences.useDoNotDisturbHint(context))
    }
    var dndAccessGranted by remember { mutableStateOf(notificationManager.isNotificationPolicyAccessGranted) }
    var dndCurrentlyOn by remember { mutableStateOf(false) }
    var notificationError by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingSave by remember { mutableStateOf<(() -> Unit)?>(null) }
    val exactAlarmScheduler = remember(context) { RoutineAlarmScheduler(context) }
    var exactAlarmAllowed by remember { mutableStateOf(exactAlarmScheduler.canScheduleExactAlarms()) }
    var submittedEvent by remember { mutableStateOf<Pair<String, Long>?>(null) }
    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) pendingSave?.invoke()
        else notificationError = "Allow notifications in Android Settings to receive routine reminders."
        pendingSave = null
    }
    fun refreshAccess() {
        dndAccessGranted = notificationManager.isNotificationPolicyAccessGranted
        dndCurrentlyOn = dndHintEnabled && dndAccessGranted &&
            notificationManager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
        exactAlarmAllowed = exactAlarmScheduler.canScheduleExactAlarms()
        selectedAlarmSound = RoutinePreferences.reminderSoundName(context)
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refreshAccess()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(plannedEvents, submittedEvent) {
        val submitted = submittedEvent ?: return@LaunchedEffect
        if (plannedEvents.any {
                it.title == submitted.first && it.startsAtEpochMillis == submitted.second
            }
        ) {
            eventTitle = ""
            submittedEvent = null
        }
    }

    val savePlan: () -> Unit = {
        if (eventTitle.isBlank()) {
            notificationError = "Add a name for your plan."
        } else if (selectedAt <= System.currentTimeMillis()) {
            notificationError = "Choose a future date and time."
        } else {
            onAddEvent(eventTitle.trim(), selectedAt, reminderEnabled)
            submittedEvent = eventTitle.trim() to selectedAt
            notificationError = null
        }
    }
    val submitPlan: () -> Unit = {
        if (
            reminderEnabled &&
            android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingSave = savePlan
            permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            savePlan()
        }
    }

    FeatureScaffold(title = "Plans & routine", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(13.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.NotificationsNone,
                title = "Plan your day",
                body = "Add an event with a date and time. Reminders stay on this phone and are scheduled by Android; battery settings may delay less precise reminders."
            )
            OutlinedTextField(
                value = eventTitle,
                onValueChange = { eventTitle = it; notificationError = null },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("Plan or event") }
            )
            OutlinedButton(
                onClick = {
                    val initial = Calendar.getInstance().apply { timeInMillis = selectedAt }
                    DatePickerDialog(
                        context,
                        { _, year, month, day ->
                            val updated = Calendar.getInstance().apply {
                                timeInMillis = selectedAt
                                set(Calendar.DAY_OF_MONTH, 1)
                                set(Calendar.YEAR, year)
                                set(Calendar.MONTH, month)
                                set(Calendar.DAY_OF_MONTH, day)
                            }
                            selectedAt = updated.timeInMillis
                        },
                        initial.get(Calendar.YEAR),
                        initial.get(Calendar.MONTH),
                        initial.get(Calendar.DAY_OF_MONTH)
                    ).show()
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Choose date: ${DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(selectedAt))}")
            }
            OutlinedButton(
                onClick = {
                    val selected = Calendar.getInstance().apply { timeInMillis = selectedAt }
                    TimePickerDialog(
                        context,
                        { _, hour, minute ->
                            selected.set(Calendar.HOUR_OF_DAY, hour)
                            selected.set(Calendar.MINUTE, minute)
                            selectedAt = selected.timeInMillis
                        },
                        selected.get(Calendar.HOUR_OF_DAY),
                        selected.get(Calendar.MINUTE),
                        android.text.format.DateFormat.is24HourFormat(context)
                    ).show()
                },
                modifier = Modifier.fillMaxWidth()
            ) { Text("Choose time: ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(selectedAt))}") }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Set a reminder alarm", color = Navy, modifier = Modifier.weight(1f))
                Switch(checked = reminderEnabled, onCheckedChange = { reminderEnabled = it })
            }
            if (reminderEnabled) {
                FeatureInfoCard(
                    icon = Icons.Default.NotificationsNone,
                    title = "Alarm sound",
                    body = selectedAlarmSound?.let { "Using $it" }
                        ?: "No music selected. Android will show your reminder notification."
                )
                OutlinedButton(
                    onClick = onOpenMusic,
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Choose an alarm song in Play Music") }
                if (selectedAlarmSound != null) {
                    TextButton(
                        onClick = {
                            RoutinePreferences.clearReminderSound(context)
                            selectedAlarmSound = null
                            notificationError = null
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Use default alarm sound") }
                }
                Text(
                    "When an alarm song is selected in Play Music, Safer Minds starts it as audible alarm playback and keeps it playing until it ends or you stop it.",
                    color = MutedInk,
                    fontSize = 12.sp
                )
            }
            if (reminderEnabled && !exactAlarmAllowed) {
                Text(
                    "Android will use a battery-friendly reminder that can arrive a little late. You can grant exact-alarm access for closer timing.",
                    color = MutedInk,
                    fontSize = 12.sp
                )
                TextButton(
                    onClick = {
                        try {
                            context.startActivity(
                                Intent(
                                    Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                    Uri.parse("package:${context.packageName}")
                                )
                            )
                        } catch (exception: ActivityNotFoundException) {
                            notificationError = exception.message ?: "Exact alarm settings could not be opened."
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Enable precise alarm timing (optional)") }
            }
            Button(
                onClick = submitPlan,
                enabled = !isSaving,
                modifier = Modifier.fillMaxWidth()
            ) { Text(if (isSaving) "Saving…" else "Add plan${if (reminderEnabled) " and alarm" else ""}") }
            notificationError?.let { Text(it, color = Alert, fontSize = 13.sp) }
            error?.let { Text(it, color = Alert, fontSize = 13.sp) }

            Text("Your upcoming plans", color = Navy, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            val upcomingEvents = plannedEvents.filter { it.startsAtEpochMillis >= System.currentTimeMillis() }
            if (upcomingEvents.isEmpty()) {
                Text("Nothing planned yet. Add a small step for your day.", color = MutedInk, fontSize = 13.sp)
            } else {
                upcomingEvents.forEach { event ->
                    FeatureInfoCard(
                        icon = Icons.Default.NotificationsNone,
                        title = event.title,
                        body = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
                            .format(Date(event.startsAtEpochMillis)) +
                            if (event.reminderEnabled) " · reminder set" else " · no alarm"
                    )
                    TextButton(
                        onClick = { onDeleteEvent(event.id) },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Remove plan") }
                }
            }

            FeatureInfoCard(
                icon = Icons.Default.Favorite,
                title = "Morning alarm",
                body = "Set a daily alarm time. Safer Minds will say good morning using your saved name, then automatically play your selected song if you choose that option."
            )
            Text(
                "Your phone must be powered on. Allow precise alarms for reliable on-time speech and automatic music; Android battery settings can still delay alarms.",
                color = MutedInk,
                fontSize = 13.sp
            )
            if (!exactAlarmAllowed) {
                TextButton(
                    onClick = {
                        try {
                            context.startActivity(
                                Intent(
                                    Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                    Uri.parse("package:${context.packageName}")
                                )
                            )
                        } catch (exception: ActivityNotFoundException) {
                            notificationError = exception.message ?: "Exact alarm settings could not be opened."
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Allow precise alarms for automatic playback") }
            }
            Button(
                onClick = {
                    TimePickerDialog(
                        context,
                        { _, hour, minute ->
                            greetingHour = hour
                            greetingMinute = minute
                            RoutinePreferences.setGreetingTime(context, hour, minute)
                            showMorningMusicChoice = true
                        },
                        greetingHour,
                        greetingMinute,
                        android.text.format.DateFormat.is24HourFormat(context)
                    ).show()
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    if (morningGreetingEnabled) "Change morning alarm · %02d:%02d".format(Locale.getDefault(), greetingHour, greetingMinute)
                    else "Set morning alarm"
                )
            }
            if (morningGreetingEnabled) {
                Text(
                    if (RoutinePreferences.greetingAutoMusic(context)) {
                        "Music will play after the message: ${selectedAlarmSound ?: "select a song in Play Music"}."
                    } else "No music will play after the morning message.",
                    color = MutedInk,
                    fontSize = 13.sp
                )
                TextButton(
                    onClick = {
                        morningGreetingEnabled = false
                        RoutinePreferences.setGreeting(context, false, displayName)
                        exactAlarmScheduler.cancelMorningGreeting()
                    },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Turn off morning alarm") }
            }
            FeatureInfoCard(
                icon = Icons.Default.Lock,
                title = "Do Not Disturb is only a rest hint",
                body = "DND can mean meetings, study, travel, or quiet time—it does not tell us whether you are asleep. Safer Minds reads the current DND state only if you grant access; it does not change your DND settings."
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Use DND as an optional rest hint", color = Navy, modifier = Modifier.weight(1f))
                Switch(
                    checked = dndHintEnabled,
                    onCheckedChange = {
                        dndHintEnabled = it
                        RoutinePreferences.setDoNotDisturbHint(context, it)
                        dndCurrentlyOn = it && dndAccessGranted &&
                            notificationManager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
                    }
                )
            }
            if (dndHintEnabled) {
                Text(
                    when {
                        !dndAccessGranted -> "DND access is not enabled. Grant it below if you want the app to read this status."
                        dndCurrentlyOn -> "DND is on right now. You may be resting, but DND does not confirm sleep."
                        else -> "DND is off right now. This does not indicate whether you are asleep."
                    },
                    color = MutedInk,
                    fontSize = 13.sp
                )
                if (!dndAccessGranted) {
                    Button(
                        onClick = {
                            try {
                                context.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
                            } catch (exception: ActivityNotFoundException) {
                                notificationError = exception.message ?: "Do Not Disturb access settings could not be opened."
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Choose Do Not Disturb access in Android Settings") }
                }
            }
        }
    }
    if (showMorningMusicChoice) {
        AlertDialog(
            onDismissRequest = { showMorningMusicChoice = false },
            title = { Text("Morning alarm is set") },
            text = {
                Text(
                    "At %02d:%02d, Safer Minds will read your morning message aloud. Would you like your selected music to play automatically afterwards?"
                        .format(Locale.getDefault(), greetingHour, greetingMinute)
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    morningGreetingEnabled = true
                    RoutinePreferences.setGreeting(context, true, displayName)
                    RoutinePreferences.setGreetingAutoMusic(context, true)
                    exactAlarmScheduler.scheduleMorningGreeting(greetingHour, greetingMinute)
                    notificationError = if (selectedAlarmSound == null) {
                        "No alarm song is selected yet. Choose one in Play Music; it will play after the morning message."
                    } else null
                    showMorningMusicChoice = false
                    if (selectedAlarmSound == null) onOpenMusic()
                }) { Text("Play music after message") }
            },
            dismissButton = {
                TextButton(onClick = {
                    morningGreetingEnabled = true
                    RoutinePreferences.setGreeting(context, true, displayName)
                    RoutinePreferences.setGreetingAutoMusic(context, false)
                    exactAlarmScheduler.scheduleMorningGreeting(greetingHour, greetingMinute)
                    notificationError = null
                    showMorningMusicChoice = false
                }) { Text("No music") }
            }
        )
    }
}

@Composable
private fun DailyWellbeingCheckInScreen(
    initialMood: String,
    isSaving: Boolean,
    saveError: String?,
    onBack: () -> Unit,
    onComplete: (String, Int, Boolean) -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit
) {
    val moods = listOf("Great", "Good", "Okay", "Low", "Not okay")
    val emotions = listOf(
        "Happy", "Calm", "Hopeful", "Grateful", "Connected", "Proud",
        "Okay", "Worried", "Anxious", "Stressed", "Overwhelmed", "Sad",
        "Lonely", "Frustrated", "Tired", "Numb", "Unsafe right now"
    )
    val causes = listOf(
        "School or work", "Family", "Friends or relationships", "Health",
        "Money", "Sleep or low energy", "A recent change or loss",
        "Feeling lonely", "I’m not sure", "Something else"
    )
    var mood by rememberSaveable(initialMood) { mutableStateOf(initialMood) }
    var step by rememberSaveable { mutableIntStateOf(0) }
    var selectedEmotions by remember { mutableStateOf(setOf<String>()) }
    var selectedCauses by remember { mutableStateOf(setOf<String>()) }
    var submitted by rememberSaveable { mutableStateOf(false) }
    val safetyConcern = "Unsafe right now" in selectedEmotions
    val moodScore = when (mood) {
        "Great" -> 0
        "Good" -> 1
        "Okay" -> 2
        "Low" -> 3
        else -> 4
    }
    val score = (moodScore + selectedEmotions.count {
        it in setOf("Worried", "Anxious", "Stressed", "Overwhelmed", "Sad", "Lonely", "Unsafe right now")
    }).coerceAtMost(10)

    FeatureScaffold(title = "Daily wellbeing check-in", onBack = onBack) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (!submitted) {
                Text(
                    "Take a moment for yourself. Choose what feels true today; you can skip anything that doesn’t fit.",
                    color = MutedInk,
                    fontSize = 13.sp
                )
                when (step) {
                    0 -> {
                        Text("How are you feeling right now?", color = Navy, fontWeight = FontWeight.Bold)
                        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            moods.forEach { option ->
                                FeatureAction(
                                    title = if (mood == option) "✓  $option" else option,
                                    icon = Icons.Default.Favorite
                                ) { mood = option }
                            }
                        }
                    }
                    1 -> {
                        Text("Which emotions describe you best?", color = Navy, fontWeight = FontWeight.Bold)
                        Text("Choose as many as you like.", color = MutedInk, fontSize = 13.sp)
                        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            emotions.forEach { emotion ->
                                FeatureAction(
                                    title = if (emotion in selectedEmotions) "✓  $emotion" else emotion,
                                    icon = Icons.Default.Favorite
                                ) {
                                    selectedEmotions = if (emotion in selectedEmotions) {
                                        selectedEmotions - emotion
                                    } else {
                                        selectedEmotions + emotion
                                    }
                                }
                            }
                        }
                    }
                    else -> {
                        Text("What might be making you feel this way?", color = Navy, fontWeight = FontWeight.Bold)
                        Text("Choose any that fit. You don’t have to explain.", color = MutedInk, fontSize = 13.sp)
                        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            causes.forEach { cause ->
                                FeatureAction(
                                    title = if (cause in selectedCauses) "✓  $cause" else cause,
                                    icon = Icons.Default.CheckCircle
                                ) {
                                    selectedCauses = if (cause in selectedCauses) {
                                        selectedCauses - cause
                                    } else {
                                        selectedCauses + cause
                                    }
                                }
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (step > 0) {
                        OutlinedButton(onClick = { step-- }, modifier = Modifier.weight(1f)) {
                            Text("Back")
                        }
                    }
                    Button(
                        onClick = {
                            if (step < 2) {
                                step++
                            } else {
                                submitted = true
                                onComplete(mood, score, safetyConcern)
                            }
                        },
                        enabled = !isSaving,
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(if (step == 2) "Finish check-in" else "Next")
                    }
                }
            } else {
                FeatureInfoCard(
                    icon = if (safetyConcern) Icons.Default.SupportAgent else Icons.Default.CheckCircle,
                    title = when {
                        safetyConcern -> "Your immediate safety matters"
                        mood == "Great" || mood == "Good" -> "Keep making room for what feels good"
                        mood == "Okay" -> "One small step is enough"
                        else -> "You deserve patience and support"
                    },
                    body = when {
                        safetyConcern -> "Your answer suggests you may not feel safe. This app cannot monitor emergencies. Please contact local emergency support or a trusted person now."
                        mood == "Great" || mood == "Good" -> "Notice the things that helped you feel this way, and let yourself enjoy this moment. You’re doing better than you may realize."
                        mood == "Okay" -> "You don’t need to solve everything today. Take one kind, manageable step, and give yourself credit for showing up."
                        else -> "A difficult feeling is not the whole story, and you don’t have to carry it alone. Be gentle with yourself and reach out to someone you trust."
                    }
                )
                if (selectedEmotions.isNotEmpty()) {
                    Text("You chose: ${selectedEmotions.joinToString(", ")}", color = MutedInk, fontSize = 12.sp)
                }
                if (selectedCauses.isNotEmpty()) {
                    Text("What may be behind it: ${selectedCauses.joinToString(", ")}", color = MutedInk, fontSize = 12.sp)
                }
                if (safetyConcern) {
                    FeatureInfoCard(
                        icon = Icons.Default.Phone,
                        title = "Please reach out now",
                        body = "If you may hurt yourself or are in immediate danger, contact local emergency services or a trusted person now. This app cannot monitor emergencies."
                    )
                    FeatureAction("Open urgent-support options", Icons.Default.Phone) {
                        onOpenDestination(DashboardDestination.EmergencyHelp)
                    }
                    FeatureAction("Contact a counsellor or therapist", Icons.Default.SupportAgent) {
                        onOpenDestination(DashboardDestination.Counselling)
                    }
                }
                if (isSaving) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        androidx.compose.material3.CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                        Text("Saving your check-in on this device…", color = MutedInk, fontSize = 12.sp)
                    }
                }
                saveError?.let {
                    Text(it, color = Alert, fontSize = 13.sp)
                    OutlinedButton(
                        onClick = {
                            onComplete(mood, score, safetyConcern)
                        },
                        enabled = !isSaving,
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Try saving again") }
                }
                if (!safetyConcern) {
                    FeatureAction("Try a guided breathing exercise", Icons.Default.Air) {
                        onOpenDestination(DashboardDestination.Breathing)
                    }
                }
                if (!safetyConcern && (mood == "Low" || mood == "Not okay")) {
                    FeatureAction("Talk to a counsellor or therapist", Icons.Default.SupportAgent) {
                        onOpenDestination(DashboardDestination.Counselling)
                    }
                }
                OutlinedButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) {
                    Text("Done")
                }
            }
        }
    }
}

@Composable
private fun StudySupportScreen(
    classes: List<TimetableClassEntity>,
    isSaving: Boolean,
    error: String?,
    onBack: () -> Unit,
    onImportClasses: (List<TimetableClassEntity>) -> Unit,
    onDeleteClass: (Long) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lifecycleOwner = LocalLifecycleOwner.current
    val classAlarmScheduler = remember(context) { RoutineAlarmScheduler(context) }
    var exactAlarmAccessGranted by remember {
        mutableStateOf(classAlarmScheduler.canScheduleExactAlarms())
    }
    var goal by remember { mutableStateOf("") }
    val tasks = remember { mutableStateListOf<String>() }
    var drafts by remember { mutableStateOf<List<TimetableClassDraft>>(emptyList()) }
    var importError by remember { mutableStateOf<String?>(null) }
    var isReadingPdf by remember { mutableStateOf(false) }
    var pendingImport by remember { mutableStateOf<List<TimetableClassEntity>>(emptyList()) }
    var pendingImportRows by remember { mutableStateOf<List<TimetableClassEntity>>(emptyList()) }

    fun saveImportedClasses(classesToImport: List<TimetableClassEntity>) {
        pendingImportRows = classesToImport
        onImportClasses(classesToImport)
    }

    val notificationsPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        val classesToImport = pendingImport
        pendingImport = emptyList()
        if (granted) {
            saveImportedClasses(classesToImport)
            importError = null
        } else {
            importError = "Allow notifications in Android Settings to receive the 30-minute class reminders."
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                exactAlarmAccessGranted = classAlarmScheduler.canScheduleExactAlarms()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val pdfPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                isReadingPdf = true
                importError = null
                try {
                    val extractedText = withContext(Dispatchers.IO) {
                        TimetablePdfParser.extractText(context, uri)
                    }
                    val parsed = withContext(Dispatchers.Default) {
                        TimetablePdfParser.parse(extractedText)
                    }
                    if (parsed.isEmpty()) {
                        importError = if (extractedText.isBlank()) {
                            "This PDF has no selectable text. Scanned/image-only timetables are not supported yet."
                        } else {
                            "No class rows were recognized. Use a PDF with one class per text line, including weekday, start–end time, course, and venue."
                        }
                        drafts = emptyList()
                    } else {
                        drafts = parsed
                        importError = "Review the extracted classes, days, times, and venues below before scheduling."
                    }
                } catch (error: Exception) {
                    android.util.Log.e("SaferMindsTimetable", "Could not extract the selected timetable PDF.", error)
                    importError = error.message ?: "Could not read this PDF. Select another timetable file."
                    drafts = emptyList()
                } finally {
                    isReadingPdf = false
                }
            }
        }
    }

    LaunchedEffect(classes, pendingImportRows) {
        if (pendingImportRows.isNotEmpty() && pendingImportRows.all { requested ->
                classes.any { saved ->
                    saved.courseName.equals(requested.courseName, ignoreCase = true) &&
                        saved.dayOfWeek == requested.dayOfWeek &&
                        saved.startMinutes == requested.startMinutes &&
                        saved.venue.equals(requested.venue, ignoreCase = true)
                }
            }
        ) {
            drafts = emptyList()
            pendingImportRows = emptyList()
            importError = null
        }
    }

    fun importSelectedClasses() {
        val selectedDrafts = drafts.filter(TimetableClassDraft::selected)
        if (selectedDrafts.isEmpty()) {
            importError = "Select at least one class to import."
            return
        }
        val converted = selectedDrafts.map(TimetableClassDraft::toTimetableClass)
        if (converted.any { it == null }) {
            importError = "Each selected class needs a valid weekday, 24-hour time, course name, and venue. Please correct the highlighted details."
            return
        }
        val classesToImport = converted.filterNotNull()
        if (
            android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingImport = classesToImport
            notificationsPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            saveImportedClasses(classesToImport)
            importError = null
        }
    }

    FeatureScaffold(title = "Study support", onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            FeatureInfoCard(
                icon = Icons.Default.Recommend,
                title = "Make studying more manageable",
                body = "Break a larger goal into a short next step, set aside a focused block, and include a pause."
            )
            FeatureInfoCard(
                icon = Icons.Default.NotificationsNone,
                title = "Import your class timetable",
                body = "Choose a text-based PDF. Safer Minds looks for weekday names, class times, course titles, and room details on the device. Review and correct every extracted row before reminders are scheduled. Each saved class repeats weekly; Android notification permission is needed, and precise-alarm access may be needed to avoid system delays."
            )
            if (!exactAlarmAccessGranted) {
                Text(
                    "Exact alarms are not enabled. Android may delay class reminders unless you grant precise-alarm access.",
                    color = MutedInk,
                    fontSize = 12.sp
                )
                OutlinedButton(
                    onClick = {
                        try {
                            context.startActivity(
                                Intent(
                                    Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                    Uri.parse("package:${context.packageName}")
                                )
                            )
                        } catch (exception: ActivityNotFoundException) {
                            importError = exception.message ?: "Exact-alarm settings could not be opened."
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Enable precise class reminders (optional)") }
            }
            OutlinedButton(
                onClick = { pdfPicker.launch(arrayOf("application/pdf")) },
                enabled = !isReadingPdf && !isSaving,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (isReadingPdf) "Reading timetable PDF…" else "Choose timetable PDF")
            }
            if (isReadingPdf) {
                androidx.compose.material3.CircularProgressIndicator(Modifier.size(24.dp))
            }
            importError?.let { Text(it, color = if (drafts.isEmpty()) Alert else DeepBlue, fontSize = 13.sp) }
            if (importError?.startsWith("Allow notifications") == true) {
                OutlinedButton(
                    onClick = {
                        try {
                            context.startActivity(
                                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                    .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                            )
                        } catch (exception: ActivityNotFoundException) {
                            importError = exception.message ?: "Notification settings could not be opened."
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Open app notification settings") }
            }
            if (drafts.isNotEmpty()) {
                Text("Review extracted classes", color = Navy, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                drafts.forEachIndexed { index, draft ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        shape = RoundedCornerShape(18.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(
                                    checked = draft.selected,
                                    onCheckedChange = { selected ->
                                        drafts = drafts.toMutableList().also {
                                            it[index] = draft.copy(selected = selected)
                                        }
                                    }
                                )
                                Text("Include this class", color = Navy, fontWeight = FontWeight.SemiBold)
                            }
                            OutlinedTextField(
                                value = draft.courseName,
                                onValueChange = { value ->
                                    drafts = drafts.toMutableList().also {
                                        it[index] = draft.copy(courseName = value)
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                label = { Text("Course or class name") }
                            )
                            OutlinedTextField(
                                value = draft.dayLabel,
                                onValueChange = { value ->
                                    drafts = drafts.toMutableList().also {
                                        it[index] = draft.copy(dayInput = value)
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                label = { Text("Day (for example Monday)") }
                            )
                            OutlinedTextField(
                                value = draft.timeLabel,
                                onValueChange = { value ->
                                    drafts = drafts.toMutableList().also {
                                        it[index] = draft.copy(timeInput = value)
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                label = { Text("Start time, 24-hour format (HH:mm)") }
                            )
                            OutlinedTextField(
                                value = draft.venue,
                                onValueChange = { value ->
                                    drafts = drafts.toMutableList().also {
                                        it[index] = draft.copy(venue = value)
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                                label = { Text("Venue or room") }
                            )
                        }
                    }
                }
                Button(
                    onClick = ::importSelectedClasses,
                    enabled = !isSaving,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(if (isSaving) "Saving timetable…" else "Import selected classes and set weekly reminders")
                }
            }
            if (classes.isNotEmpty()) {
                Text("Your weekly class reminders", color = Navy, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                classes.forEach { timetableClass ->
                    FeatureInfoCard(
                        icon = Icons.Default.NotificationsNone,
                        title = "${timetableClass.courseName} · ${weekdayName(timetableClass.dayOfWeek)}",
                        body = "%02d:%02d · %s · reminder 30 minutes before".format(
                            Locale.getDefault(),
                            timetableClass.startMinutes / 60,
                            timetableClass.startMinutes % 60,
                            timetableClass.venue
                        )
                    )
                    TextButton(
                        onClick = { onDeleteClass(timetableClass.id) },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Remove class and its reminder") }
                }
            }
            error?.let { Text(it, color = Alert, fontSize = 13.sp) }
            OutlinedTextField(
                value = goal,
                onValueChange = { goal = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("Add a study task") }
            )
            Button(
                onClick = {
                    val task = goal.trim()
                    if (task.isNotEmpty()) {
                        tasks.add(task)
                        goal = ""
                    }
                },
                enabled = goal.isNotBlank(),
                modifier = Modifier.fillMaxWidth()
            ) { Text("Add to my plan") }
            if (tasks.isEmpty()) {
                Text("Your study plan is empty.", color = MutedInk, fontSize = 13.sp)
            } else {
                tasks.forEach { task ->
                    FeatureAction(
                        title = "Mark complete: $task",
                        icon = Icons.Default.CheckCircle
                    ) {
                        tasks.remove(task)
                    }
                }
            }
        }
    }
}

private fun weekdayName(dayOfWeek: Int): String = when (dayOfWeek) {
    Calendar.MONDAY -> "Monday"
    Calendar.TUESDAY -> "Tuesday"
    Calendar.WEDNESDAY -> "Wednesday"
    Calendar.THURSDAY -> "Thursday"
    Calendar.FRIDAY -> "Friday"
    Calendar.SATURDAY -> "Saturday"
    Calendar.SUNDAY -> "Sunday"
    else -> "Unknown day"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FeatureScaffold(
    title: String,
    onBack: () -> Unit,
    content: @Composable (androidx.compose.foundation.layout.PaddingValues) -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        title,
                        color = MaterialTheme.colorScheme.onPrimary,
                        fontWeight = FontWeight.Bold
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Back",
                            tint = MaterialTheme.colorScheme.onPrimary
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.primary)
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
        content = content
    )
}

@Composable
private fun FeatureInfoCard(icon: ImageVector, title: String, body: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.Top) {
            Box(Modifier.size(40.dp).clip(CircleShape).background(PaleCyan), contentAlignment = Alignment.Center) {
                Icon(icon, null, tint = DeepBlue, modifier = Modifier.size(21.dp))
            }
            Spacer(Modifier.width(12.dp))
            Column {
                Text(title, color = Navy, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text(body, color = MutedInk, fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun ExpandableResource(title: String, details: String, expanded: Boolean, onClick: () -> Unit) {
    Card(
        onClick = onClick,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(title, color = Navy, fontWeight = FontWeight.Bold)
            if (expanded) {
                Spacer(Modifier.height(7.dp))
                Text(details, color = MutedInk, fontSize = 13.sp)
            } else {
                Text("Tap to read", color = DeepBlue, fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun FeatureAction(
    title: String,
    icon: ImageVector,
    enabled: Boolean = true,
    onClick: () -> Unit
) {
    Card(
        onClick = onClick,
        enabled = enabled,
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surface,
            disabledContainerColor = MaterialTheme.colorScheme.surfaceVariant
        ),
        shape = RoundedCornerShape(17.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = if (enabled) DeepBlue else MutedInk, modifier = Modifier.size(22.dp))
            Spacer(Modifier.width(12.dp))
            Text(title, color = if (enabled) Navy else MutedInk, fontWeight = FontWeight.SemiBold)
        }
    }
}
