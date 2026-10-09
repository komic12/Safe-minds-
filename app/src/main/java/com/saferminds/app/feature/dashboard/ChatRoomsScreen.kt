package com.saferminds.app.feature.dashboard

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SupportAgent
import androidx.compose.material3.Button
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.firebase.FirebaseNetworkException
import com.saferminds.app.core.designsystem.Alert
import com.saferminds.app.core.designsystem.ChatOutgoing
import com.saferminds.app.core.designsystem.DeepBlue
import com.saferminds.app.core.designsystem.MutedInk
import com.saferminds.app.core.designsystem.Navy
import com.saferminds.app.core.designsystem.PaleCyan
import com.saferminds.app.data.remote.ChatInvitation
import com.saferminds.app.data.remote.ChatMessage
import com.saferminds.app.data.remote.ChatProfile
import com.saferminds.app.data.remote.ChatRoom
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.service.ChatMessagingService
import com.saferminds.app.service.ChatNotifications
import kotlinx.coroutines.delay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.text.DateFormat
import java.util.Date

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatRoomsScreen(
    repository: FirebaseChatRepository,
    requestedMemberName: String? = null,
    onBack: () -> Unit,
    onSignOut: suspend (String) -> Unit,
    onOpenPeerPal: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val rooms = remember { mutableStateListOf<ChatRoom>() }
    val unreadCounts = remember { mutableStateMapOf<String, Int>() }
    val latestMessageIds = remember { mutableStateMapOf<String, String>() }
    val incomingInvitations = remember { mutableStateListOf<ChatInvitation>() }
    val outgoingInvitations = remember { mutableStateListOf<ChatInvitation>() }
    val searchResults = remember { mutableStateListOf<ChatProfile>() }
    var profile by remember { mutableStateOf<ChatProfile?>(null) }
    var selectedRoom by remember { mutableStateOf<ChatRoom?>(null) }
    var selectedMember by remember { mutableStateOf<ChatProfile?>(null) }
    var memberSearch by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var isWorking by remember { mutableStateOf(false) }
    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (!granted) {
            notice = "Allow notifications in Android Settings to receive new chat alerts."
        }
    }
    val unreadPreferences = remember(profile?.uid) {
        profile?.uid?.let { context.getSharedPreferences("chat_unread_$it", Context.MODE_PRIVATE) }
    }
    fun markRoomAsRead(roomId: String) {
        unreadCounts[roomId] = 0
        val edit = unreadPreferences?.edit()?.putInt("unread_$roomId", 0)
        latestMessageIds[roomId]?.let { edit?.putString("last_$roomId", it) }
        edit?.apply()
    }

    LaunchedEffect(repository) {
        try {
            profile = repository.currentProfile()
                ?: throw IllegalStateException("Sign in again to use community chat.")
        } catch (exception: Exception) {
            error = exception.userFacingMessage()
        } finally {
            isLoading = false
        }
    }
    LaunchedEffect(Unit) {
        ChatNotifications.ensureChannel(context)
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    LaunchedEffect(repository, profile?.uid) {
        if (profile == null) return@LaunchedEffect
        try {
            val token = FirebaseMessaging.getInstance().token.await()
            repository.registerPushToken(token)
            context.getSharedPreferences(ChatMessagingService.TOKEN_PREFERENCES, Context.MODE_PRIVATE)
                .edit()
                .remove(ChatMessagingService.PENDING_TOKEN_KEY)
                .apply()
        } catch (exception: Exception) {
            if (exception is CancellationException) throw exception
            Log.e("SaferMindsPush", "Could not register this device for chat notifications.", exception)
            notice = "Chat is available, but this device could not be registered for message notifications."
        }
    }
    LaunchedEffect(requestedMemberName, rooms.toList()) {
        val requested = requestedMemberName?.trim()?.takeIf(String::isNotEmpty) ?: return@LaunchedEffect
        val matchingRoom = rooms.firstOrNull { it.otherName.equals(requested, ignoreCase = true) }
        if (matchingRoom != null) {
            selectedRoom = matchingRoom
            markRoomAsRead(matchingRoom.id)
        } else if (rooms.isNotEmpty()) {
            error = "No accepted chat with \"$requested\" was found. You can invite them from member search first."
        }
    }
    LaunchedEffect(repository) {
        launch {
            repository.observeRooms()
                .catch { error = it.userFacingMessage() }
                .collect { latest ->
                    rooms.clear()
                    rooms.addAll(latest)
                }
        }

        launch {
            repository.observeInvitations(incoming = true)
                .catch { error = it.userFacingMessage() }
                .collect { latest ->
                    incomingInvitations.clear()
                    incomingInvitations.addAll(latest)
                }
        }
        launch {
            repository.observeInvitations(incoming = false)
                .catch { error = it.userFacingMessage() }
                .collect { latest ->
                    outgoingInvitations.clear()
                    outgoingInvitations.addAll(latest)
                }
        }
    }

    rooms.forEach { room ->
        key(room.id) {
            LaunchedEffect(repository, profile?.uid) {
                val uid = profile?.uid ?: return@LaunchedEffect
                val preferences = unreadPreferences ?: return@LaunchedEffect
                val lastMessageKey = "last_${room.id}"
                val unreadKey = "unread_${room.id}"
                var previousMessageId = preferences.getString(lastMessageKey, null)
                var hasBaseline = preferences.contains(lastMessageKey)
                unreadCounts[room.id] = preferences.getInt(unreadKey, 0)
                repository.observeMessages(room.id)
                    .catch { error = it.userFacingMessage() }
                    .collect { messages ->
                        val newest = messages.lastOrNull() ?: return@collect
                        latestMessageIds[room.id] = newest.id
                        if (!hasBaseline) {
                            previousMessageId = newest.id
                            hasBaseline = true
                            preferences.edit()
                                .putString(lastMessageKey, newest.id)
                                .putInt(unreadKey, unreadCounts[room.id] ?: 0)
                                .apply()
                            return@collect
                        }
                        if (previousMessageId == newest.id) return@collect

                        val previousIndex = messages.indexOfFirst { it.id == previousMessageId }
                        val arriving = if (previousIndex >= 0) {
                            messages.drop(previousIndex + 1)
                        } else {
                            listOf(newest)
                        }
                        val incomingCount = arriving.count { it.senderUid != uid }
                        if (
                            incomingCount > 0 &&
                            lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
                        ) {
                            ChatNotifications.showMessage(
                                context = context,
                                roomId = room.id,
                                title = "New message from ${room.otherName}",
                                body = "Open Safer Minds to read your new message."
                            )
                        }
                        val isOpen = selectedRoom?.id == room.id
                        val nextUnread = if (isOpen) {
                            0
                        } else {
                            ((unreadCounts[room.id] ?: preferences.getInt(unreadKey, 0)) +
                                incomingCount).coerceAtMost(999)
                        }
                        unreadCounts[room.id] = nextUnread
                        previousMessageId = newest.id
                        preferences.edit()
                            .putString(lastMessageKey, newest.id)
                            .putInt(unreadKey, nextUnread)
                            .apply()
                    }
            }
        }
    }

    suspend fun performAction(action: suspend () -> Unit, successMessage: String) {
        isWorking = true
        error = null
        notice = null
        try {
            action()
            notice = successMessage
        } catch (exception: Exception) {
            if (exception is CancellationException) throw exception
            error = exception.userFacingMessage()
        } finally {
            isWorking = false
        }
    }

    fun searchMembers() {
        scope.launch {
            performAction(
                action = {
                    searchResults.clear()
                    searchResults.addAll(
                        repository.searchMembers(memberSearch)
                    )
                    selectedMember = null
                },
                successMessage = "Member search complete."
            )
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    selectedRoom?.let { room ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            MemberAvatar(room.otherName)
                            Spacer(Modifier.width(10.dp))
                            Column {
                                Text(room.otherName, color = MaterialTheme.colorScheme.onPrimary, fontWeight = FontWeight.Bold)
                                Text(
                                    "Safer Minds member",
                                    color = MaterialTheme.colorScheme.onPrimary.copy(alpha = .8f),
                                    fontSize = 11.sp
                                )
                            }
                        }
                    } ?: Text(
                        "Chats",
                        color = MaterialTheme.colorScheme.onPrimary,
                        fontWeight = FontWeight.Bold
                    )
                },
                navigationIcon = {
                    IconButton(onClick = {
                        if (selectedRoom != null) selectedRoom = null else onBack()
                    }) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = if (selectedRoom == null) "Back" else "Chat rooms",
                            tint = MaterialTheme.colorScheme.onPrimary
                        )
                    }
                },
                actions = {
                    if (selectedRoom == null) {
                        TextButton(onClick = {
                            scope.launch {
                                performAction(
                                    action = {
                                        val token = FirebaseMessaging.getInstance().token.await()
                                        onSignOut(token)
                                    },
                                    successMessage = "Signed out."
                                )
                            }
                        }) {
                            Text("Sign out", color = MaterialTheme.colorScheme.onPrimary)
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.primary)
            )
        },
        floatingActionButton = {
            if (selectedRoom == null && !isLoading) {
                ExtendedFloatingActionButton(
                    onClick = onOpenPeerPal,
                    icon = {
                        Icon(Icons.Default.SupportAgent, contentDescription = null)
                    },
                    text = { Text("AI Peer Pal") },
                    containerColor = DeepBlue,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                )
            }
        },
        containerColor = MaterialTheme.colorScheme.background
    ) { padding ->
        if (selectedRoom != null && profile != null) {
            ChatConversation(
                room = selectedRoom!!,
                currentProfile = profile!!,
                repository = repository,
                modifier = Modifier.fillMaxSize().padding(padding),
                error = error,
                onClearError = { error = null }
            )
        } else if (selectedRoom != null) {
            Text("Loading your chat profile…", color = MutedInk, modifier = Modifier.padding(padding))
        } else if (isLoading) {
            Column(
                Modifier.fillMaxSize().padding(padding),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                Text("Loading your chat profile…", color = MutedInk)
            }
        } else {
            Column(
                Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Find people", color = Navy, fontWeight = FontWeight.Bold)
                        OutlinedTextField(
                            value = memberSearch,
                            onValueChange = {
                                memberSearch = it.take(80)
                                searchResults.clear()
                                selectedMember = null
                                error = null
                                notice = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Search by name") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(onSearch = { searchMembers() })
                        )
                        Button(
                            onClick = { searchMembers() },
                            enabled = !isWorking && memberSearch.trim().length >= 2,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Icon(Icons.Default.Search, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text(if (isWorking) "Searching..." else "Search people")
                        }
                        if (
                            searchResults.isEmpty() &&
                            memberSearch.trim().length >= 2 &&
                            notice == "Member search complete."
                        ) {
                            Text(
                                "No matching registered members found. If they used an older app version, ask them to update and sign in once so their profile can appear in search.",
                                color = MutedInk,
                                fontSize = 13.sp
                            )
                        }
                        searchResults.forEach { candidate ->
                            val existingRoom = rooms.firstOrNull { it.otherUid == candidate.uid }
                            Card(
                                onClick = {
                                    if (existingRoom != null) {
                                        selectedRoom = existingRoom
                                        error = null
                                    } else {
                                        selectedMember = candidate
                                    }
                                },
                                colors = CardDefaults.cardColors(
                                    containerColor = if (selectedMember?.uid == candidate.uid) {
                                        PaleCyan
                                    } else {
                                        MaterialTheme.colorScheme.surface
                                    }
                                ),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    Modifier.fillMaxWidth().padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    MemberAvatar(candidate.displayName)
                                    Spacer(Modifier.width(10.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(candidate.displayName, color = Navy, fontWeight = FontWeight.SemiBold)
                                        Text("Safer Minds member", color = MutedInk, fontSize = 12.sp)
                                    }
                                    Text(
                                        if (existingRoom != null) "Open" else "Select",
                                        color = DeepBlue,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 13.sp
                                    )
                                }
                            }
                        }
                        selectedMember?.let { candidate ->
                            Button(
                                onClick = {
                                    scope.launch {
                                        performAction(
                                            action = {
                                                repository.sendInvitation(candidate.uid)
                                                searchResults.remove(candidate)
                                                selectedMember = null
                                            },
                                            successMessage = "Invitation sent. Chat opens after they accept."
                                        )
                                    }
                                },
                                enabled = !isWorking,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("Invite ${candidate.displayName}")
                            }
                            Text(
                                "They must accept your invitation before the private chat opens.",
                                color = MutedInk,
                                fontSize = 12.sp
                            )
                        }
                    }
                }

                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Your account", color = Navy, fontWeight = FontWeight.Bold)
                        Text(
                            "Search for people by name above. A private chat becomes available after the other person accepts your invitation.",
                            color = MutedInk,
                            fontSize = 13.sp
                        )
                    }
                }

                if (!notice.isNullOrBlank()) {
                    Text(notice.orEmpty(), color = DeepBlue, fontSize = 13.sp)
                }
                if (!error.isNullOrBlank()) {
                    Text(error.orEmpty(), color = Alert, fontSize = 13.sp)
                }

                Text("Chats", color = Navy, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                if (rooms.isEmpty()) {
                    Text("Search for a person above to start a private chat.", color = MutedInk, fontSize = 13.sp)
                }
                rooms.forEach { room ->
                    Card(
                        onClick = {
                            selectedRoom = room
                            error = null
                            markRoomAsRead(room.id)
                        },
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Box(Modifier.fillMaxWidth()) {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                MemberAvatar(room.otherName)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(room.otherName, color = Navy, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        if ((unreadCounts[room.id] ?: 0) > 0) "New message" else "Tap to open your private chat",
                                        color = MutedInk,
                                        fontSize = 12.sp
                                    )
                                }
                            }
                            val unread = unreadCounts[room.id] ?: 0
                            if (unread > 0) {
                                Badge(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                                    Text(if (unread > 99) "99+" else unread.toString())
                                }
                            }
                        }
                    }
                }

                val pendingIncoming = incomingInvitations.filter { it.status == "pending" }
                Text("Invitations for you", color = Navy, fontWeight = FontWeight.Bold)
                if (pendingIncoming.isEmpty()) {
                    Text("No pending invitations.", color = MutedInk, fontSize = 13.sp)
                }
                pendingIncoming.forEach { invitation ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                "${invitation.senderName} invited you to chat.",
                                color = Navy
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = {
                                        scope.launch {
                                            performAction(
                                                action = { repository.acceptInvitation(invitation.id) },
                                                successMessage = "Invitation accepted. Your chat room is ready."
                                            )
                                        }
                                    },
                                    enabled = !isWorking
                                ) { Text("Accept") }
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            performAction(
                                                action = { repository.declineInvitation(invitation.id) },
                                                successMessage = "Invitation declined."
                                            )
                                        }
                                    },
                                    enabled = !isWorking
                                ) { Text("Decline") }
                            }
                        }
                    }
                }

                val pendingOutgoing = outgoingInvitations.filter { it.status == "pending" }
                if (pendingOutgoing.isNotEmpty()) {
                    Text("Sent invitations", color = Navy, fontWeight = FontWeight.Bold)
                    pendingOutgoing.forEach { invitation ->
                        Text(
                            "Chat invitation sent. Waiting for them to accept.",
                            color = MutedInk,
                            fontSize = 13.sp
                        )
                    }
                }
                Spacer(Modifier.height(6.dp))
            }
        }
    }
}

@Composable
private fun ChatConversation(
    room: ChatRoom,
    currentProfile: ChatProfile?,
    repository: FirebaseChatRepository,
    modifier: Modifier,
    error: String?,
    onClearError: () -> Unit
) {
    val messages = remember(room.id) { mutableStateListOf<ChatMessage>() }
    val listState = rememberLazyListState()
    var draft by rememberSaveable(room.id) { mutableStateOf("") }
    var sendError by remember(room.id) { mutableStateOf<String?>(null) }
    var isSending by remember { mutableStateOf(false) }
    var peerTyping by remember(room.id) { mutableStateOf(false) }
    var typingPublished by remember(room.id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(room.id) {
        repository.observeMessages(room.id)
            .catch { sendError = it.userFacingMessage() }
            .collect { latest ->
                messages.clear()
                messages.addAll(latest)
            }
    }
    LaunchedEffect(room.id, currentProfile?.uid) {
        if (currentProfile == null) return@LaunchedEffect
        repository.observeTyping(room.id, room.otherUid)
            .catch { sendError = it.userFacingMessage() }
            .collect { peerTyping = it }
    }
    LaunchedEffect(room.id, draft, currentProfile?.uid) {
        if (currentProfile == null) return@LaunchedEffect
        if (draft.isBlank()) {
            if (typingPublished) {
                typingPublished = false
                try {
                    repository.setTyping(room.id, false)
                } catch (exception: Exception) {
                    if (exception is CancellationException) throw exception
                    sendError = exception.userFacingMessage()
                }
            }
            return@LaunchedEffect
        }
        if (!typingPublished) {
            typingPublished = true
            try {
                repository.setTyping(room.id, true)
            } catch (exception: Exception) {
                if (exception is CancellationException) throw exception
                typingPublished = false
                sendError = exception.userFacingMessage()
                return@LaunchedEffect
            }
        }
        delay(7_000)
        if (typingPublished) {
            typingPublished = false
            try {
                repository.setTyping(room.id, false)
            } catch (exception: Exception) {
                if (exception is CancellationException) throw exception
                sendError = exception.userFacingMessage()
            }
        }
    }
    DisposableEffect(room.id, currentProfile?.uid) {
        onDispose {
            if (typingPublished) {
                scope.launch {
                    try {
                        repository.setTyping(room.id, false)
                    } catch (exception: Exception) {
                        Log.e("SaferMindsChat", "Could not clear typing status when leaving the chat.", exception)
                    }
                }
            }
        }
    }
    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) listState.animateScrollToItem(messages.lastIndex)
    }

    Column(
        modifier = modifier.padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                Text(
                    "Private chat with ${room.otherName}. Messages are stored by Firebase and visible to room members.",
                    color = MutedInk,
                    fontSize = 11.sp
                )
                if (peerTyping) {
                    Text(
                        "${room.otherName} is typing…",
                        color = MaterialTheme.colorScheme.primary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
        if (error != null) {
            Text(error, color = Alert, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 4.dp))
            TextButton(onClick = onClearError) { Text("Dismiss") }
        }
        if (sendError != null) {
            Text(sendError.orEmpty(), color = Alert, fontSize = 12.sp)
            TextButton(onClick = { sendError = null }) { Text("Dismiss") }
        }
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(messages, key = { it.id }) { message ->
                val mine = message.senderUid == currentProfile?.uid
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start
                ) {
                    Card(
                        modifier = Modifier.fillMaxWidth(.84f),
                        colors = CardDefaults.cardColors(
                            containerColor = if (mine) ChatOutgoing else MaterialTheme.colorScheme.surface
                        ),
                        shape = RoundedCornerShape(
                            topStart = 16.dp,
                            topEnd = if (mine) 5.dp else 16.dp,
                            bottomEnd = 16.dp,
                            bottomStart = if (mine) 16.dp else 5.dp
                        )
                    ) {
                        Column(Modifier.padding(12.dp)) {
                            Text(message.text, color = Navy, fontSize = 14.sp)
                            Spacer(Modifier.height(4.dp))
                            Text(
                                if (message.sentAtEpochMillis > 0L) {
                                    DateFormat.getTimeInstance(DateFormat.SHORT)
                                        .format(Date(message.sentAtEpochMillis))
                                } else {
                                    "Sending…"
                                },
                                modifier = Modifier.align(Alignment.End),
                                color = MutedInk,
                                fontSize = 10.sp
                            )
                        }
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it.take(2_000); sendError = null },
                modifier = Modifier.weight(1f),
                placeholder = { Text("Message") },
                maxLines = 4,
                shape = RoundedCornerShape(24.dp)
            )
            IconButton(
                onClick = {
                    val text = draft
                    scope.launch {
                        isSending = true
                        try {
                            repository.sendMessage(room.id, text)
                            draft = ""
                            sendError = null
                        } catch (exception: Exception) {
                            if (exception is CancellationException) throw exception
                            sendError = exception.userFacingMessage()
                        } finally {
                            isSending = false
                        }
                    }
                },
                enabled = draft.isNotBlank() && !isSending
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send message", tint = DeepBlue)
            }
        }
        Text(
            "Messages are shared with room members and stored by Firebase to deliver the chat.",
            color = MutedInk,
            fontSize = 11.sp
        )
    }
}

@Composable
private fun MemberAvatar(name: String) {
    val initials = name.trim()
        .split(Regex("\\s+"))
        .filter(String::isNotEmpty)
        .take(2)
        .mapNotNull { it.firstOrNull()?.uppercaseChar() }
        .joinToString("")
        .ifBlank { "?" }
    Surface(
        modifier = Modifier.width(48.dp).height(48.dp),
        shape = CircleShape,
        color = PaleCyan
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(initials, color = DeepBlue, fontWeight = FontWeight.Bold)
        }
    }
}

private fun Throwable.userFacingMessage(): String = when (this) {
    is FirebaseNetworkException -> "Network unavailable. Check your connection and try again."
    else -> message?.takeIf(String::isNotBlank) ?: "The chat service could not complete that request."
}
