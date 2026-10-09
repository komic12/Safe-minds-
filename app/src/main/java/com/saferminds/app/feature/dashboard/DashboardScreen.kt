package com.saferminds.app.feature.dashboard

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Air
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.NotificationsNone
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Recommend
import androidx.compose.material.icons.filled.SupportAgent
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.saferminds.app.R
import com.saferminds.app.core.designsystem.Alert
import com.saferminds.app.core.designsystem.Aqua
import com.saferminds.app.core.designsystem.DeepBlue
import com.saferminds.app.core.designsystem.LocalDarkMode
import com.saferminds.app.core.designsystem.LocalSetDarkMode
import com.saferminds.app.core.designsystem.MutedInk
import com.saferminds.app.core.designsystem.Navy
import com.saferminds.app.core.designsystem.PaleCyan
import com.saferminds.app.core.designsystem.Success
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.feature.dashboard.DashboardDestination.Breathing
import com.saferminds.app.feature.dashboard.DashboardDestination.Counselling
import com.saferminds.app.feature.dashboard.DashboardDestination.EmergencyHelp
import com.saferminds.app.feature.dashboard.DashboardDestination.Notifications
import com.saferminds.app.feature.dashboard.DashboardDestination.PeerSupport
import com.saferminds.app.feature.dashboard.DashboardDestination.Recommendations
import com.saferminds.app.feature.dashboard.DashboardDestination.Resources
import com.saferminds.app.feature.dashboard.DashboardDestination.TrustedPeople
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

enum class DashboardDestination {
    Breathing,
    ChatRooms,
    PeerPalChat,
    Counselling,
    EmergencyHelp,
    Notifications,
    PeerSupport,
    Recommendations,
    Resources,
    TrustedPeople,
    CheckInHistory,
    Privacy,
    StudySupport,
    MessageMonitoring,
    WellbeingCheckIn,
    RoutinePlanner,
    MusicPlayer
}

private data class QuickAction(
    val title: String,
    val subtitle: String,
    val icon: ImageVector,
    val tint: Color,
    val destination: DashboardDestination
)

@Composable
fun DashboardScreen(
    viewModel: DashboardViewModel,
    chatRepository: FirebaseChatRepository,
    onOpenDestination: (DashboardDestination) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    var shownPromptLevel by rememberSaveable { mutableIntStateOf(0) }

    Scaffold(
        bottomBar = {
            DashboardBottomBar(
                selected = state.selectedTab,
                onSelect = { tab -> viewModel.onEvent(DashboardEvent.SelectTab(tab)) },
                onOpenMusic = { onOpenDestination(DashboardDestination.MusicPlayer) }
            )
        },
        containerColor = MaterialTheme.colorScheme.background
    ) { padding ->
        when (state.selectedTab) {
            DashboardTab.Home -> DashboardHome(
                modifier = Modifier.padding(padding),
                state = state,
                selectedMood = state.selectedMood,
                onMoodSelected = { viewModel.onEvent(DashboardEvent.SelectMood(it)) },
                onCheckIn = { onOpenDestination(DashboardDestination.WellbeingCheckIn) },
                onOpenNotifications = { onOpenDestination(Notifications) },
                onOpenDestination = onOpenDestination
            )
            DashboardTab.Support -> SupportTab(
                modifier = Modifier.padding(padding),
                onOpenDestination = onOpenDestination
            )
            DashboardTab.Profile -> ProfileTab(
                modifier = Modifier.padding(padding),
                state = state,
                onSaveProfile = { name, studentId ->
                    val updated = chatRepository.updateDisplayName(name)
                    viewModel.updateLocalProfile(updated.displayName, studentId)
                },
                onOpenDestination = onOpenDestination,
            )
        }
    }
    val monitoring = state.messageMonitoring
    if (
        state.selectedTab == DashboardTab.Home &&
        monitoring.hasPendingPrompt &&
        shownPromptLevel != monitoring.promptLevel
    ) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = {
                shownPromptLevel = monitoring.promptLevel
                viewModel.onEvent(DashboardEvent.AcknowledgeMonitoringPrompt)
            },
            title = {
                Text(
                    when (monitoring.promptLevel) {
                        3 -> "Would some support help right now?"
                        2 -> "Let's pause and check in"
                        else -> "Your wellbeing check-in"
                    }
                )
            },
            text = {
                Text(
                    when (monitoring.promptLevel) {
                        3 -> "Some message wording matched urgent-support phrases. This automated check can be wrong and is not a diagnosis. If you may be in immediate danger, contact local emergency support or someone you trust."
                        2 -> "Several message notifications matched wellbeing keywords today. This is only an automated prompt, not a diagnosis. Would you like to answer a few wellbeing questions?"
                        else -> "A message notification matched wellbeing keywords. The text was checked on this device and was not saved. Would you like to check in with yourself?"
                    }
                )
            },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    shownPromptLevel = monitoring.promptLevel
                    viewModel.onEvent(DashboardEvent.AcknowledgeMonitoringPrompt)
                    onOpenDestination(DashboardDestination.WellbeingCheckIn)
                }) { Text("Start check-in") }
            },
            dismissButton = {
                androidx.compose.material3.TextButton(onClick = {
                    shownPromptLevel = monitoring.promptLevel
                    viewModel.onEvent(DashboardEvent.AcknowledgeMonitoringPrompt)
                }) { Text("Not now") }
            }
        )
    }
}

@Composable
private fun DashboardHome(
    modifier: Modifier,
    state: DashboardUiState,
    selectedMood: String,
    onMoodSelected: (String) -> Unit,
    onCheckIn: () -> Unit,
    onOpenNotifications: () -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit
) {
    Column(modifier = modifier.fillMaxSize()) {
        BrandHeader(state.unreadNotifications, onOpenNotifications)

        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Card(
                    shape = RoundedCornerShape(17.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(horizontal = 13.dp, vertical = 11.dp)) {
                        Text(
                            "Hello, ${state.displayName}",
                            color = Navy,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Spacer(Modifier.height(2.dp))
                        Text("How are you feeling today?", color = MutedInk, fontSize = 14.sp)
                        Spacer(Modifier.height(7.dp))
                        MoodPicker(selectedMood = selectedMood, onMoodSelected = onMoodSelected)
                    }
                }

                TodayCheckInCard(
                    completed = state.checkInCompleted,
                    saving = state.isSavingCheckIn,
                    onClick = onCheckIn
                )

                WellbeingCard(
                    latestMood = state.latestCheckInMood ?: selectedMood,
                    recentMoods = state.recentCheckIns.map { it.mood },
                    onHistory = { onOpenDestination(DashboardDestination.CheckInHistory) }
                )

                Text(
                    "Quick Access",
                    color = Navy,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp
                )
                val actions = listOf(
                    QuickAction("Chat rooms", "Connect with your circle", Icons.Default.ChatBubbleOutline, Color(0xFFE5F7FF), DashboardDestination.ChatRooms),
                    QuickAction("Recommendations", "For you", Icons.Default.Recommend, Color(0xFFE5F7FF), Recommendations),
                    QuickAction("Breathing Exercise", "Find your calm", Icons.Default.Air, Color(0xFFE5FAF3), Breathing),
                    QuickAction("Resources", "Helpful guides", Icons.Default.Book, Color(0xFFFFF6DF), Resources),
                    QuickAction("Peer Support", "Connect safely", Icons.Default.Group, Color(0xFFF0EAFE), PeerSupport),
                    QuickAction("Counsellor", "Talk to someone", Icons.Default.SupportAgent, Color(0xFFEAF1FF), Counselling),
                    QuickAction("Emergency Help", "Get urgent support", Icons.Default.Phone, Color(0xFFFFE9EE), EmergencyHelp),
                    QuickAction("Plans & alarms", "Build your routine", Icons.Default.NotificationsNone, Color(0xFFE8F3FF), DashboardDestination.RoutinePlanner)
                )
                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    modifier = Modifier.fillMaxWidth().height(360.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    userScrollEnabled = false
                ) {
                    items(actions) { action ->
                        QuickActionCard(action) { onOpenDestination(action.destination) }
                    }
                }
                state.error?.let { ErrorNotice(it) }
                Spacer(Modifier.height(3.dp))
            }
        }
    }
}

@Composable
private fun BrandHeader(unreadNotifications: Int, onOpenNotifications: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Brush.horizontalGradient(listOf(Color(0xFF06264D), Color(0xFF075A86))))
            .padding(start = 14.dp, end = 8.dp, top = 8.dp, bottom = 9.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        androidx.compose.foundation.Image(
            painter = painterResource(R.drawable.ic_launcher_foreground),
            contentDescription = "Safer Minds logo",
            modifier = Modifier.size(39.dp).clip(CircleShape)
        )
        Spacer(Modifier.width(8.dp))
        Column(Modifier.weight(1f)) {
            Text(
                buildAnnotatedString {
                    append("AI for ")
                    withStyle(SpanStyle(color = Color(0xFF35DBD2))) {
                        append("Safer Minds")
                    }
                },
                color = Color.White,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1
            )
            Text(
                "You’re not alone. Help is always near.",
                color = Color.White.copy(alpha = .82f),
                fontSize = 14.sp,
                maxLines = 2
            )
        }
        BadgedBox(badge = { if (unreadNotifications > 0) Badge { Text(unreadNotifications.toString()) } }) {
            IconButton(onClick = onOpenNotifications, modifier = Modifier.size(40.dp)) {
                Icon(Icons.Default.NotificationsNone, "Notifications", tint = Color.White)
            }
        }
    }
}

private data class MoodOption(val label: String, val face: String, val tint: Color)

@Composable
private fun MoodPicker(selectedMood: String, onMoodSelected: (String) -> Unit) {
    val moods = listOf(
        MoodOption("Great", "😄", Color(0xFF27BE8A)),
        MoodOption("Good", "🙂", Color(0xFF65C873)),
        MoodOption("Okay", "😐", Color(0xFFF0B847)),
        MoodOption("Low", "😟", Color(0xFFED8B75)),
        MoodOption("Not okay", "😞", Color(0xFFE87891))
    )
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        moods.forEach { mood ->
            val selected = selectedMood == mood.label
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(if (selected) Color.White else Color(0xFFF8FBFE))
                    .border(
                        width = 1.dp,
                        color = if (selected) mood.tint.copy(alpha = .5f) else Color(0xFFE8F0F6),
                        shape = RoundedCornerShape(14.dp)
                    )
                    .clickable { onMoodSelected(mood.label) }
                    .padding(vertical = 6.dp, horizontal = 1.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Box(
                    Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(mood.tint.copy(alpha = if (selected) .19f else .11f)),
                    contentAlignment = Alignment.Center
                ) {
                    Text(mood.face, fontSize = 14.sp)
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    mood.label,
                    color = if (selected) Navy else MutedInk,
                    fontSize = 14.sp,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                    textAlign = TextAlign.Center,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
private fun TodayCheckInCard(completed: Boolean, saving: Boolean, onClick: () -> Unit) {
    Card(
        onClick = onClick,
        enabled = !saving,
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = Color.Transparent),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .background(Brush.horizontalGradient(listOf(Color(0xFF00A98D), Color(0xFF18C9A4))))
                .padding(horizontal = 13.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Favorite, null, tint = Color.White, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Today’s Check-in", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    if (completed) "You checked in today. You can update how you feel."
                    else "Take a moment to check in with yourself.",
                    color = Color.White.copy(alpha = .92f),
                    fontSize = 14.sp
                )
                Spacer(Modifier.height(7.dp))
                Button(
                    onClick = onClick,
                    enabled = !saving,
                    shape = RoundedCornerShape(20.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.surfaceVariant,
                        contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                    ),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 5.dp)
                ) {
                    if (saving) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp,
                            color = DeepBlue
                        )
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(if (completed) "Update check-in" else "Start Check-in", fontSize = 14.sp, fontWeight = FontWeight.Bold)
                }
            }
            Box(
                Modifier.size(48.dp).clip(CircleShape).background(Color.White.copy(alpha = .17f)),
                contentAlignment = Alignment.Center
            ) {
                Text("♥", color = Color.White, fontSize = 14.sp)
            }
        }
    }
}

@Composable
private fun WellbeingCard(latestMood: String, recentMoods: List<String>, onHistory: () -> Unit) {
    Card(
        onClick = onHistory,
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Your Well-being", color = Navy, fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.weight(1f))
                TextButtonSmall("View history", onHistory)
            }
            Spacer(Modifier.height(7.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                WellbeingMetric(
                    title = "Mood",
                    value = latestMood,
                    bars = recentMoods.take(5).reversed().map(::moodLevel),
                    tint = Success,
                    modifier = Modifier.weight(1f)
                )
                WellbeingMetric(
                    title = "Stress level",
                    value = "Not tracked",
                    bars = emptyList(),
                    tint = DeepBlue,
                    modifier = Modifier.weight(1f)
                )
            }
        }
    }
}

@Composable
private fun WellbeingMetric(
    title: String,
    value: String,
    bars: List<Float>,
    tint: Color,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier        .clip(RoundedCornerShape(12.dp)).background(Color(0xFFF5FAFC)).padding(8.dp)
    ) {
        Text(title, color = MutedInk, fontSize = 14.sp)
        Spacer(Modifier.height(2.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(value, color = Navy, fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.weight(1f))
            Icon(Icons.Default.Favorite, null, tint = tint, modifier = Modifier.size(13.dp))
        }
        Spacer(Modifier.height(5.dp))
        if (bars.isEmpty()) {
            Text("Complete check-ins to see your trend", color = MutedInk, fontSize = 14.sp, maxLines = 2)
        } else {
            Row(
                modifier = Modifier.fillMaxWidth().height(26.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                bars.forEach { level ->
                    Box(
                        Modifier
                            .weight(1f)
                            .height((8 + level * 18).dp)
                            .clip(RoundedCornerShape(topStart = 5.dp, topEnd = 5.dp))
                            .background(tint.copy(alpha = .25f + level * .65f))
                    )
                }
            }
        }
    }
}

private fun moodLevel(mood: String): Float = when (mood.lowercase()) {
    "great" -> 1f
    "good" -> .8f
    "okay" -> .6f
    "low" -> .4f
    "not okay" -> .2f
    else -> .5f
}

@Composable
private fun TextButtonSmall(label: String, onClick: () -> Unit) {
    Text(
        "$label  ›",
        color = DeepBlue,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 5.dp)
    )
}

@Composable
private fun QuickActionCard(action: QuickAction, onClick: () -> Unit) {
    Card(
        onClick = onClick,
        shape = RoundedCornerShape(13.dp),
        colors = CardDefaults.cardColors(containerColor = action.tint.copy(alpha = .48f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                Modifier.size(28.dp).clip(CircleShape).background(Color.White.copy(alpha = .9f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(action.icon, null, tint = DeepBlue, modifier = Modifier.size(16.dp))
            }
            Spacer(Modifier.width(7.dp))
            Column {
                Text(action.title, color = Navy, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Text(action.subtitle, color = MutedInk, fontSize = 14.sp)
            }
        }
    }
}

@Composable
private fun SupportTab(modifier: Modifier, onOpenDestination: (DashboardDestination) -> Unit) {
    Column(
        modifier = modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Support", color = Navy, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Text("Choose the kind of support that feels right for you.", color = MutedInk)
        SupportOption("Chat rooms", "Find Safer Minds members and invite them to chat.", Icons.Default.ChatBubbleOutline) {
            onOpenDestination(DashboardDestination.ChatRooms)
        }
        SupportOption("Counsellor", "Explore options for speaking with a professional.", Icons.Default.SupportAgent) {
            onOpenDestination(Counselling)
        }
        SupportOption("Peer support", "Learn about connecting with other students.", Icons.Default.Group) {
            onOpenDestination(PeerSupport)
        }
        SupportOption("Trusted people", "Keep a small support circle close at hand.", Icons.Default.Person) {
            onOpenDestination(TrustedPeople)
        }
        SupportOption("Emergency help", "Guidance for an urgent situation.", Icons.Default.Phone) {
            onOpenDestination(EmergencyHelp)
        }
        SupportOption("Helpful resources", "Browse self-guided support and wellbeing tips.", Icons.Default.Book) {
            onOpenDestination(Resources)
        }
        SupportOption("Message monitoring", "Choose whether to scan message notifications on-device.", Icons.Default.ChatBubbleOutline) {
            onOpenDestination(DashboardDestination.MessageMonitoring)
        }
        SupportOption("Plans & routine", "Add plans, reminders, and an optional morning greeting.", Icons.Default.NotificationsNone) {
            onOpenDestination(DashboardDestination.RoutinePlanner)
        }
        SupportOption("Study support", "Break study goals into manageable steps.", Icons.Default.Recommend) {
            onOpenDestination(DashboardDestination.StudySupport)
        }
    }
}

@Composable
private fun ProfileTab(
    modifier: Modifier,
    state: DashboardUiState,
    onSaveProfile: suspend (String, String) -> Unit,
    onOpenDestination: (DashboardDestination) -> Unit,
) {
    val darkMode = LocalDarkMode.current
    val setDarkMode = LocalSetDarkMode.current
    var showEditProfile by rememberSaveable { mutableStateOf(false) }
    var editName by rememberSaveable { mutableStateOf(state.displayName) }
    var editStudentId by rememberSaveable { mutableStateOf(state.studentId) }
    var isSavingProfile by remember { mutableStateOf(false) }
    var profileError by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(
        modifier = modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Your profile", color = Navy, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(20.dp)
        ) {
            Row(Modifier.fillMaxWidth().padding(18.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(52.dp).clip(CircleShape).background(PaleCyan), contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.Person, null, tint = DeepBlue, modifier = Modifier.size(28.dp))
                }
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(state.displayName, color = Navy, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Text("Your wellbeing matters.", color = MutedInk, fontSize = 12.sp)
                }
            }
        }
        SupportOption("Edit profile", "Update your searchable display name and personal student ID.", Icons.Default.Person) {
            editName = state.displayName
            editStudentId = state.studentId
            profileError = null
            showEditProfile = true
        }
        SupportOption("Privacy & safety", "Review how optional features work.", Icons.Default.Favorite) {
            onOpenDestination(DashboardDestination.Privacy)
        }
        SupportOption("Notifications", "Review your wellbeing reminders.", Icons.Default.NotificationsNone) {
            onOpenDestination(Notifications)
        }
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            shape = RoundedCornerShape(16.dp)
        ) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("Dark mode", color = Navy, fontWeight = FontWeight.SemiBold)
                    Text(
                        if (darkMode) "Use the darker appearance." else "Use the light appearance.",
                        color = MutedInk,
                        fontSize = 12.sp
                    )
                }
                Switch(checked = darkMode, onCheckedChange = setDarkMode)
            }
        }
        SupportOption("Message monitoring", "Manage optional notification access.", Icons.Default.ChatBubbleOutline) {
            onOpenDestination(DashboardDestination.MessageMonitoring)
        }
        SupportOption("Plans & routine", "Manage your events, alarms, and morning greeting.", Icons.Default.NotificationsNone) {
            onOpenDestination(DashboardDestination.RoutinePlanner)
        }
    }
    if (showEditProfile) {
        AlertDialog(
            onDismissRequest = { if (!isSavingProfile) showEditProfile = false },
            title = { Text("Edit profile") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Your display name is visible when other registered members search for you.",
                        color = MutedInk,
                        fontSize = 13.sp
                    )
                    OutlinedTextField(
                        value = editName,
                        onValueChange = { editName = it.take(80); profileError = null },
                        label = { Text("Display name") },
                        singleLine = true,
                        enabled = !isSavingProfile
                    )
                    OutlinedTextField(
                        value = editStudentId,
                        onValueChange = { editStudentId = it.take(80); profileError = null },
                        label = { Text("Student ID (optional)") },
                        supportingText = { Text("Kept on this device; not shown in member search.") },
                        singleLine = true,
                        enabled = !isSavingProfile
                    )
                    state.email.takeIf(String::isNotBlank)?.let {
                        Text("Account email: $it", color = MutedInk, fontSize = 12.sp)
                    }
                    profileError?.let { Text(it, color = Alert, fontSize = 12.sp) }
                }
            },
            confirmButton = {
                Button(
                    enabled = !isSavingProfile && editName.trim().length in 2..80,
                    onClick = {
                        scope.launch {
                            isSavingProfile = true
                            profileError = null
                            try {
                                onSaveProfile(editName, editStudentId)
                                showEditProfile = false
                            } catch (error: Exception) {
                                if (error is CancellationException) throw error
                                profileError = error.message ?: "Could not update your profile."
                            } finally {
                                isSavingProfile = false
                            }
                        }
                    }
                ) {
                    Text(if (isSavingProfile) "Saving…" else "Save changes")
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isSavingProfile,
                    onClick = { showEditProfile = false }
                ) { Text("Cancel") }
            }
        )
    }
}

@Composable
private fun SupportOption(title: String, description: String, icon: ImageVector, onClick: () -> Unit) {
    Card(
        onClick = onClick,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(42.dp).clip(CircleShape).background(PaleCyan), contentAlignment = Alignment.Center) {
                Icon(icon, null, tint = DeepBlue, modifier = Modifier.size(22.dp))
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, color = Navy, fontWeight = FontWeight.Bold)
                Text(description, color = MutedInk, fontSize = 12.sp)
            }
            Text("›", color = DeepBlue, fontSize = 24.sp)
        }
    }
}

@Composable
private fun ErrorNotice(message: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF0F2)),
        shape = RoundedCornerShape(14.dp)
    ) {
        Text(message, color = Alert, fontSize = 13.sp, modifier = Modifier.padding(14.dp))
    }
}

@Composable
private fun DashboardBottomBar(
    selected: DashboardTab,
    onSelect: (DashboardTab) -> Unit,
    onOpenMusic: () -> Unit
) {
    NavigationBar(
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 4.dp
    ) {
        listOf(
            DashboardTab.Home to Icons.Default.Favorite,
            DashboardTab.Support to Icons.Default.SupportAgent,
            DashboardTab.Profile to Icons.Default.Person
        ).forEach { (tab, icon) ->
            NavigationBarItem(
                selected = selected == tab,
                onClick = { onSelect(tab) },
                icon = { Icon(icon, contentDescription = tab.label) },
                label = { Text(tab.label) }
            )
        }
        NavigationBarItem(
            selected = false,
            onClick = onOpenMusic,
            icon = { Icon(Icons.Default.MusicNote, contentDescription = "Play music") },
            label = { Text("Play Music") }
        )
    }
}
