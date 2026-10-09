package com.saferminds.app.feature.dashboard

import android.Manifest
import android.content.ContentUris
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Alarm
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.LibraryMusic
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Scaffold
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.core.content.ContextCompat
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import com.saferminds.app.service.MusicPlaybackServiceCommands
import com.saferminds.app.service.MusicQueueItem
import com.saferminds.app.service.RoutinePreferences

private data class PhoneMusicTrack(
    val id: Long,
    val uri: Uri,
    val title: String,
    val artist: String,
    val album: String,
    val genre: String,
    val duration: Int
)

private data class UserMusicPlaylist(val name: String, val trackIds: Set<Long>)

private val MusicBackground = Color(0xFF090810)
private val MusicPanel = Color(0xFF191824)
private val MusicAccent = Color(0xFFC6E64E)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MusicPlayerScreen(onBack: () -> Unit, initialMusicQuery: String? = null) {
    val context = LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val preferences = remember(context) {
        context.getSharedPreferences("phone_music_library", Context.MODE_PRIVATE)
    }
    val tracks = remember { mutableStateListOf<PhoneMusicTrack>() }
    val playlists = remember { mutableStateListOf<UserMusicPlaylist>() }
    var hasAudioAccess by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, audioPermission()) == PackageManager.PERMISSION_GRANTED
        )
    }
    var selectedGenre by remember { mutableStateOf("All") }
    var selectedPlaylist by remember { mutableStateOf<String?>(null) }
    var playlistNameDraft by remember { mutableStateOf("") }
    var showCreatePlaylist by remember { mutableStateOf(false) }
    var playlistForTrackId by remember { mutableLongStateOf(-1L) }
    var editingPlaylistName by remember { mutableStateOf<String?>(null) }
    var editingPlaylistTrackIds by remember { mutableStateOf<Set<Long>>(emptySet()) }
    var selectedIndex by remember { mutableIntStateOf(-1) }
    var showNowPlaying by remember { mutableStateOf(false) }
    val initialPlayback = remember(context) { MusicPlaybackServiceCommands.snapshot(context) }
    var isPlaying by remember { mutableStateOf(initialPlayback.isPlaying) }
    var isPreparing by remember { mutableStateOf(initialPlayback.isPreparing) }
    var playbackError by remember { mutableStateOf<String?>(null) }
    var duration by remember { mutableIntStateOf(initialPlayback.duration) }
    var position by remember { mutableIntStateOf(initialPlayback.position) }
    var activeTrackUri by remember { mutableStateOf(initialPlayback.uri) }
    var selectedAlarmTrackUri by remember {
        mutableStateOf(RoutinePreferences.reminderSoundUri(context)?.toString())
    }
    var selectedAlarmTrackName by remember {
        mutableStateOf(RoutinePreferences.reminderSoundName(context))
    }
    var seekPosition by remember { mutableStateOf<Float?>(null) }
    var handledInitialQuery by remember(initialMusicQuery) { mutableStateOf(false) }

    suspend fun scanLibrary() {
        tracks.clear()
        playbackError = null
        if (ContextCompat.checkSelfPermission(context, audioPermission()) != PackageManager.PERMISSION_GRANTED) {
            hasAudioAccess = false
            return
        }
        hasAudioAccess = true
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.DURATION
        )
        try {
            val scannedTracks = withContext(Dispatchers.IO) {
                val baseUri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                context.contentResolver.query(
                    baseUri,
                    projection,
                    "${MediaStore.Audio.Media.IS_MUSIC} != 0",
                    null,
                    "${MediaStore.Audio.Media.TITLE} COLLATE NOCASE ASC"
                )?.use { cursor ->
                    val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                    val titleColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
                    val artistColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
                    val albumColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
                    val durationColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
                    buildList {
                        while (cursor.moveToNext()) {
                            val id = cursor.getLong(idColumn)
                            add(
                                PhoneMusicTrack(
                                    id = id,
                                    uri = ContentUris.withAppendedId(baseUri, id),
                                    title = cursor.getString(titleColumn)?.takeIf(String::isNotBlank) ?: "Unknown track",
                                    artist = cursor.getString(artistColumn)?.takeIf(String::isNotBlank) ?: "Unknown artist",
                                    album = cursor.getString(albumColumn)?.takeIf(String::isNotBlank) ?: "Unknown album",
                                    genre = queryTrackGenre(context, id),
                                    duration = cursor.getInt(durationColumn).coerceAtLeast(0)
                                )
                            )
                        }
                    }
                }
            }
            if (scannedTracks == null) {
                playbackError = "Android could not read music from this phone."
            } else {
                tracks.addAll(scannedTracks)
                selectedIndex = tracks.indexOfFirst { it.uri.toString() == activeTrackUri }
            }
        } catch (error: Exception) {
            playbackError = error.message ?: "Music on this phone could not be loaded."
        }
    }

    fun savePlaylists() {
        val serialized = JSONArray()
        playlists.forEach { playlist ->
            serialized.put(
                JSONObject()
                    .put("name", playlist.name)
                    .put("trackIds", JSONArray(playlist.trackIds))
            )
        }
        preferences.edit().putString("playlists", serialized.toString()).apply()
    }

    fun loadPlaylists() {
        playlists.clear()
        val serialized = preferences.getString("playlists", "[]").orEmpty()
        try {
            val array = JSONArray(serialized)
            for (index in 0 until array.length()) {
                val entry = array.getJSONObject(index)
                val ids = entry.getJSONArray("trackIds")
                playlists += UserMusicPlaylist(
                    entry.getString("name"),
                    (0 until ids.length()).map { ids.getLong(it) }.toSet()
                )
            }
        } catch (error: Exception) {
            playbackError = "Saved playlists could not be read. Create them again to continue."
        }
    }

    val audioPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasAudioAccess = granted
        if (granted) scope.launch { scanLibrary() }
    }

    LaunchedEffect(Unit) {
        loadPlaylists()
        selectedIndex = tracks.indexOfFirst { it.uri.toString() == activeTrackUri }
        if (hasAudioAccess) {
            scanLibrary()
        } else {
            audioPermissionLauncher.launch(audioPermission())
        }
    }

    fun playTrack(
        index: Int,
        queueTracks: List<PhoneMusicTrack> = tracks,
        startQueueIndex: Int = index
    ) {
        if (index !in tracks.indices || startQueueIndex !in queueTracks.indices) return
        playbackError = null
        isPreparing = true
        isPlaying = false
        selectedIndex = index
        activeTrackUri = tracks[index].uri.toString()
        position = 0
        duration = 0
        seekPosition = null
        try {
            MusicPlaybackServiceCommands.play(
                context = context,
                queue = queueTracks.map { MusicQueueItem(it.uri.toString(), it.title) },
                startIndex = startQueueIndex
            )
        } catch (error: Exception) {
            isPreparing = false
            playbackError = error.message ?: "This audio file could not be opened."
        }
    }

    DisposableEffect(context) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                isPlaying = intent.getBooleanExtra(MusicPlaybackServiceCommands.EXTRA_IS_PLAYING, false)
                isPreparing = intent.getBooleanExtra(MusicPlaybackServiceCommands.EXTRA_IS_PREPARING, false)
                activeTrackUri = intent.getStringExtra(MusicPlaybackServiceCommands.EXTRA_URI)
                selectedIndex = tracks.indexOfFirst { it.uri.toString() == activeTrackUri }
                position = intent.getIntExtra(MusicPlaybackServiceCommands.EXTRA_POSITION, 0)
                duration = intent.getIntExtra(MusicPlaybackServiceCommands.EXTRA_DURATION, 0)
            }
        }
        ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(MusicPlaybackServiceCommands.ACTION_STATE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        val snapshot = MusicPlaybackServiceCommands.snapshot(context)
        activeTrackUri = snapshot.uri
        selectedIndex = tracks.indexOfFirst { it.uri.toString() == activeTrackUri }
        isPlaying = snapshot.isPlaying
        isPreparing = snapshot.isPreparing
        position = snapshot.position
        duration = snapshot.duration
        onDispose { context.unregisterReceiver(receiver) }
    }

    LaunchedEffect(tracks.size, hasAudioAccess, initialMusicQuery) {
        if (initialMusicQuery == null || handledInitialQuery || !hasAudioAccess || tracks.isEmpty()) return@LaunchedEffect
        val query = initialMusicQuery.trim()
        val trackIndex = if (query.isBlank()) 0 else tracks.indexOfFirst {
            it.title.contains(query, ignoreCase = true) || it.artist.contains(query, ignoreCase = true)
        }
        handledInitialQuery = true
        if (trackIndex >= 0) {
            selectedIndex = trackIndex
            showNowPlaying = true
            playTrack(trackIndex, tracks, trackIndex)
        } else {
            playbackError = "No local song matched \"$query\". Choose a track from your library."
        }
    }

    LaunchedEffect(isPlaying, activeTrackUri) {
        while (isPlaying) {
            val snapshot = MusicPlaybackServiceCommands.snapshot(context)
            position = snapshot.position
            duration = snapshot.duration
            delay(500)
        }
    }

    val currentTrack = tracks.getOrNull(selectedIndex)
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (showNowPlaying) "Now Playing" else "My Music", color = Color.White) },
                navigationIcon = {
                    IconButton(onClick = {
                        if (showNowPlaying) showNowPlaying = false else onBack()
                    }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MusicBackground)
            )
        },
        containerColor = MusicBackground,
        bottomBar = {
            if (!showNowPlaying && currentTrack != null) {
                MiniMusicPlayer(
                    track = currentTrack,
                    isPlaying = isPlaying,
                    isPreparing = isPreparing,
                    onOpen = { showNowPlaying = true },
                    onPlayPause = {
                        if (isPlaying) MusicPlaybackServiceCommands.pause(context)
                        else if (!isPreparing) playTrack(selectedIndex)
                    }
                )
            }
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(horizontal = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (showNowPlaying && currentTrack != null) {
                NowPlayingContent(
                    track = currentTrack,
                    isPlaying = isPlaying,
                    isPreparing = isPreparing,
                    duration = duration,
                    position = position,
                    seekPosition = seekPosition,
                    error = playbackError,
                    onSeekChange = { seekPosition = it },
                    onSeekFinished = {
                        val target = ((seekPosition ?: 0f) * duration).toInt()
                        MusicPlaybackServiceCommands.seekTo(context, target)
                        position = target
                        seekPosition = null
                    },
                    onPlayPause = {
                        if (isPlaying) MusicPlaybackServiceCommands.pause(context)
                        else if (!isPreparing) playTrack(selectedIndex)
                    },
                    onPrevious = { MusicPlaybackServiceCommands.previous(context) },
                    onNext = { MusicPlaybackServiceCommands.next(context) }
                )
            } else {
                Text("Music for your mood", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                Text(
                    if (hasAudioAccess) "Your phone's songs, ready to help you pause, breathe, and reset."
                    else "Allow audio access to build your music library from this phone.",
                    color = Color(0xFFAAA8B7),
                    fontSize = 14.sp
                )
                if (!hasAudioAccess) {
                    Button(
                        onClick = { audioPermissionLauncher.launch(audioPermission()) },
                        colors = ButtonDefaults.buttonColors(containerColor = MusicAccent, contentColor = MusicBackground),
                        shape = RoundedCornerShape(24.dp)
                    ) { Text("Allow access to music", fontWeight = FontWeight.Bold) }
                    Text(
                        "Android will ask for permission. Safer Minds cannot grant it on your behalf.",
                        color = Color(0xFFAAA8B7),
                        fontSize = 13.sp
                    )
                    TextButton(onClick = {
                        try {
                            context.startActivity(
                                android.content.Intent(
                                    android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                    Uri.fromParts("package", context.packageName, null)
                                )
                            )
                        } catch (error: android.content.ActivityNotFoundException) {
                            playbackError = error.message ?: "Android app permission settings could not be opened."
                        }
                    }) { Text("Manage music access in Android Settings", color = MusicAccent) }
                } else {
                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FilterChip(
                            selected = selectedGenre == "All" && selectedPlaylist == null,
                            onClick = { selectedGenre = "All"; selectedPlaylist = null },
                            label = { Text("All (${tracks.size})") }
                        )
                        tracks.map { it.genre }.filter { it != "Unknown genre" }.distinct().sorted().forEach { genre ->
                            FilterChip(
                                selected = selectedGenre == genre && selectedPlaylist == null,
                                onClick = { selectedGenre = genre; selectedPlaylist = null },
                                label = { Text(genre) }
                            )
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            selectedPlaylist ?: "Playlists",
                            color = Color.White,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = { playlistNameDraft = ""; showCreatePlaylist = true }) {
                            Text("Create playlist", color = MusicAccent)
                        }
                    }
                    selectedPlaylist?.let { playlistName ->
                        TextButton(
                            onClick = {
                                editingPlaylistName = playlistName
                                editingPlaylistTrackIds = playlists.firstOrNull { it.name == playlistName }
                                    ?.trackIds.orEmpty()
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Choose songs for $playlistName", color = MusicAccent) }
                    }
                    Text(
                        selectedAlarmTrackName?.let { "Alarm music: $it" }
                            ?: "Choose a song below to use as alarm music.",
                        color = Color(0xFFAAA8B7),
                        fontSize = 12.sp
                    )
                    if (playlists.isNotEmpty()) {
                        Row(
                            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            FilterChip(
                                selected = selectedPlaylist == null,
                                onClick = { selectedPlaylist = null },
                                label = { Text("Library") }
                            )
                            playlists.forEach { playlist ->
                                FilterChip(
                                    selected = selectedPlaylist == playlist.name,
                                    onClick = {
                                        selectedPlaylist = playlist.name
                                        selectedGenre = "All"
                                    },
                                    label = { Text("${playlist.name} (${playlist.trackIds.size})") }
                                )
                            }
                        }
                    }
                    val visibleTracks = tracks.mapIndexedNotNull { index, track ->
                        val belongsToPlaylist = selectedPlaylist?.let { name ->
                            playlists.firstOrNull { it.name == name }?.trackIds?.contains(track.id) == true
                        } ?: true
                        if (belongsToPlaylist && (selectedGenre == "All" || track.genre == selectedGenre)) {
                            index to track
                        } else null
                    }
                    if (tracks.isEmpty()) {
                        EmptyMusicLibrary(
                            modifier = Modifier.weight(1f),
                            onChooseSongs = { scope.launch { scanLibrary() } }
                        )
                    } else if (visibleTracks.isEmpty()) {
                        Text(
                            if (selectedPlaylist != null) "This playlist has no songs yet."
                            else "No songs found for this genre.",
                            color = Color(0xFFAAA8B7),
                            modifier = Modifier.weight(1f).padding(top = 16.dp)
                        )
                    } else {
                        LazyColumn(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            itemsIndexed(visibleTracks, key = { _, item -> item.second.id }) { _, item ->
                                val (index, track) = item
                                MusicTrackRow(
                                    track = track,
                                    selected = index == selectedIndex,
                                    isPlaying = index == selectedIndex && isPlaying,
                                    isAlarmMusic = track.uri.toString() == selectedAlarmTrackUri,
                                    onClick = {
                                        if (index == selectedIndex) {
                                            if (isPlaying) MusicPlaybackServiceCommands.pause(context)
                                            else if (!isPreparing) playTrack(index, visibleTracks.map { it.second }, visibleTracks.indexOfFirst { it.first == index })
                                        } else {
                                            playTrack(
                                                index,
                                                visibleTracks.map { it.second },
                                                visibleTracks.indexOfFirst { it.first == index }
                                            )
                                        }
                                    },
                                    onAddToPlaylist = { playlistForTrackId = track.id },
                                    onSetAlarmMusic = {
                                        RoutinePreferences.setReminderSound(context, track.uri, track.title)
                                        selectedAlarmTrackUri = track.uri.toString()
                                        selectedAlarmTrackName = track.title
                                    }
                                )
                            }
                        }
                    }
                }
                playbackError?.let {
                    Text(it, color = Color(0xFFFF9CA8), fontSize = 13.sp)
                }
                if (currentTrack != null && !showNowPlaying) {
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                            .background(MusicPanel).clickable { showNowPlaying = true }.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        MusicArtwork(Modifier.size(44.dp))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(currentTrack.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("On this phone", color = Color(0xFFAAA8B7), fontSize = 12.sp)
                        }
                        Icon(Icons.Default.LibraryMusic, contentDescription = "Open player", tint = MusicAccent)
                    }
                }
            }

            if (showCreatePlaylist) {
                AlertDialog(
                    onDismissRequest = { showCreatePlaylist = false },
                    title = { Text("Create playlist") },
                    text = {
                        OutlinedTextField(
                            value = playlistNameDraft,
                            onValueChange = { playlistNameDraft = it.take(50) },
                            label = { Text("Playlist name") },
                            singleLine = true
                        )
                    },
                    confirmButton = {
                        TextButton(onClick = {
                            val name = playlistNameDraft.trim()
                            if (name.isNotEmpty() && playlists.none { it.name.equals(name, true) }) {
                                val trackId = playlistForTrackId.takeIf { it >= 0L }
                                playlists += UserMusicPlaylist(name, trackId?.let { setOf(it) } ?: emptySet())
                                savePlaylists()
                                selectedPlaylist = name
                                selectedGenre = "All"
                                editingPlaylistName = name
                                editingPlaylistTrackIds = trackId?.let(::setOf) ?: emptySet()
                                playlistForTrackId = -1
                                showCreatePlaylist = false
                            }
                        }) { Text("Create") }
                    },
                    dismissButton = {
                        TextButton(onClick = { showCreatePlaylist = false }) { Text("Cancel") }
                    }
                )
            }
            val trackForPlaylist = tracks.firstOrNull { it.id == playlistForTrackId }
            if (trackForPlaylist != null && !showCreatePlaylist) {
                AlertDialog(
                    onDismissRequest = { playlistForTrackId = -1 },
                    title = { Text("Add to playlist") },
                    text = {
                        if (playlists.isEmpty()) Text("Create a playlist first.")
                        else Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            playlists.forEach { playlist ->
                                TextButton(onClick = {
                                    val updated = playlist.copy(trackIds = playlist.trackIds + trackForPlaylist.id)
                                    val at = playlists.indexOfFirst { it.name == playlist.name }
                                    if (at >= 0) playlists[at] = updated
                                    savePlaylists()
                                    playlistForTrackId = -1
                                }) { Text(playlist.name) }
                            }
                        }
                        editingPlaylistName?.let { playlistName ->
                            AlertDialog(
                                onDismissRequest = { editingPlaylistName = null },
                                title = { Text("Choose songs for $playlistName") },
                                text = {
                                    Column(
                                        Modifier.heightIn(max = 400.dp).verticalScroll(rememberScrollState()),
                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        tracks.forEach { track ->
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Checkbox(
                                                    checked = track.id in editingPlaylistTrackIds,
                                                    onCheckedChange = { checked ->
                                                        editingPlaylistTrackIds = if (checked) {
                                                            editingPlaylistTrackIds + track.id
                                                        } else {
                                                            editingPlaylistTrackIds - track.id
                                                        }
                                                    }
                                                )
                                                Column {
                                                    Text(track.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    Text(track.artist, fontSize = 12.sp, color = Color.Gray)
                                                }
                                            }
                                        }
                                    }
                                },
                                confirmButton = {
                                    TextButton(onClick = {
                                        val at = playlists.indexOfFirst { it.name == playlistName }
                                        if (at >= 0) {
                                            playlists[at] = playlists[at].copy(trackIds = editingPlaylistTrackIds)
                                            savePlaylists()
                                        }
                                        editingPlaylistName = null
                                    }) { Text("Save songs") }
                                },
                                dismissButton = {
                                    TextButton(onClick = { editingPlaylistName = null }) { Text("Cancel") }
                                }
                            )
                        }
                    },
                    confirmButton = {
                        TextButton(onClick = {
                            playlistNameDraft = ""
                            showCreatePlaylist = true
                        }) { Text("New playlist") }
                    },
                    dismissButton = { TextButton(onClick = { playlistForTrackId = -1 }) { Text("Close") } }
                )
            }
        }
    }
}

@Composable
private fun EmptyMusicLibrary(modifier: Modifier, onChooseSongs: () -> Unit) {
    Column(
        modifier = modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp))
            .background(MusicPanel).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        MusicArtwork(Modifier.size(112.dp))
        Spacer(Modifier.height(18.dp))
        Text("Your listening space starts here", color = Color.White, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Text(
            "No music tracks were found in your phone's shared audio library.",
            color = Color(0xFFAAA8B7),
            fontSize = 14.sp
        )
        Spacer(Modifier.height(16.dp))
        Button(
            onClick = onChooseSongs,
            colors = ButtonDefaults.buttonColors(containerColor = MusicAccent, contentColor = MusicBackground)
        ) { Text("Refresh library") }
    }
}

@Composable
private fun MusicTrackRow(
    track: PhoneMusicTrack,
    selected: Boolean,
    isPlaying: Boolean,
    isAlarmMusic: Boolean,
    onClick: () -> Unit,
    onAddToPlaylist: () -> Unit,
    onSetAlarmMusic: () -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp))
            .background(if (selected) Color(0xFF242333) else MusicBackground)
            .clickable(onClick = onClick).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        MusicArtwork(Modifier.size(52.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(track.title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                listOf(track.artist, track.genre).distinct().joinToString(" · "),
                color = Color(0xFFAAA8B7),
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        IconButton(onClick = onAddToPlaylist) {
            Icon(Icons.Default.LibraryMusic, contentDescription = "Add to playlist", tint = Color(0xFFAAA8B7))
        }
        IconButton(onClick = onSetAlarmMusic) {
            Icon(
                Icons.Default.Alarm,
                contentDescription = if (isAlarmMusic) "Selected alarm music" else "Use as alarm music",
                tint = if (isAlarmMusic) MusicAccent else Color(0xFFAAA8B7)
            )
        }
        IconButton(onClick = onClick) {
            Icon(
                if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                contentDescription = if (isPlaying) "Pause ${track.title}" else "Play ${track.title}",
                tint = MusicAccent
            )
        }
    }
}

@Composable
private fun MiniMusicPlayer(
    track: PhoneMusicTrack,
    isPlaying: Boolean,
    isPreparing: Boolean,
    onOpen: () -> Unit,
    onPlayPause: () -> Unit
) {
    Row(
        Modifier.fillMaxWidth().background(MusicPanel).clickable(onClick = onOpen).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        MusicArtwork(Modifier.size(42.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(track.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (isPreparing) "Loading song…" else "On this phone", color = Color(0xFFAAA8B7), fontSize = 12.sp)
        }
        IconButton(onClick = onPlayPause) {
            Icon(if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow, "Play or pause", tint = MusicAccent)
        }
    }
}

@Composable
private fun NowPlayingContent(
    track: PhoneMusicTrack,
    isPlaying: Boolean,
    isPreparing: Boolean,
    duration: Int,
    position: Int,
    seekPosition: Float?,
    error: String?,
    onSeekChange: (Float) -> Unit,
    onSeekFinished: () -> Unit,
    onPlayPause: () -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit
) {
    Column(
        Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.SpaceEvenly
    ) {
        MusicArtwork(Modifier.fillMaxWidth().height(300.dp).padding(horizontal = 18.dp))
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(track.title, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("On this phone", color = Color(0xFFAAA8B7), fontSize = 14.sp)
        }
        Column(Modifier.fillMaxWidth()) {
            Slider(
                value = seekPosition ?: if (duration > 0) position.toFloat() / duration else 0f,
                onValueChange = onSeekChange,
                onValueChangeFinished = onSeekFinished,
                colors = androidx.compose.material3.SliderDefaults.colors(
                    thumbColor = MusicAccent,
                    activeTrackColor = MusicAccent,
                    inactiveTrackColor = Color(0xFF393744)
                )
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(formatMusicTime(position), color = Color(0xFFAAA8B7), fontSize = 12.sp)
                Text(formatMusicTime(duration), color = Color(0xFFAAA8B7), fontSize = 12.sp)
            }
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onPrevious) {
                Icon(Icons.Default.SkipPrevious, "Previous song", tint = Color.White, modifier = Modifier.size(32.dp))
            }
            IconButton(
                onClick = onPlayPause,
                modifier = Modifier.size(68.dp).clip(CircleShape).background(MusicAccent)
            ) {
                Icon(
                    if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                    if (isPlaying) "Pause" else if (isPreparing) "Loading" else "Play",
                    tint = MusicBackground,
                    modifier = Modifier.size(38.dp)
                )
            }
            IconButton(onClick = onNext) {
                Icon(Icons.Default.SkipNext, "Next song", tint = Color.White, modifier = Modifier.size(32.dp))
            }
        }
        Icon(Icons.Default.Favorite, contentDescription = null, tint = MusicAccent)
        error?.let { Text(it, color = Color(0xFFFF9CA8), fontSize = 13.sp) }
    }
}

@Composable
private fun MusicArtwork(modifier: Modifier = Modifier) {
    Box(
        modifier.clip(RoundedCornerShape(24.dp))
            .background(Brush.linearGradient(listOf(Color(0xFFD79A87), Color(0xFF563B51), Color(0xFF191824)))),
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier.fillMaxSize(.72f).clip(CircleShape)
                .background(Brush.linearGradient(listOf(Color(0xFFF3C5A5), Color(0xFF9C5A68), Color(0xFF262332)))),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Default.MusicNote, contentDescription = null, tint = Color.White.copy(alpha = .85f),
                modifier = Modifier.size(60.dp))
        }
    }
}

private fun audioPermission(): String =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        Manifest.permission.READ_MEDIA_AUDIO
    } else {
        Manifest.permission.READ_EXTERNAL_STORAGE
    }

private fun queryTrackGenre(context: Context, audioId: Long): String =
    context.contentResolver.query(
        MediaStore.Audio.Genres.getContentUriForAudioId("external", audioId.toInt()),
        arrayOf(MediaStore.Audio.Genres.NAME),
        null,
        null,
        null
    )?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0)?.takeIf(String::isNotBlank) ?: "Unknown genre"
        else "Unknown genre"
    } ?: "Unknown genre"

private fun formatMusicTime(milliseconds: Int): String {
    val seconds = milliseconds.coerceAtLeast(0) / 1000
    return "%d:%02d".format(seconds / 60, seconds % 60)
}
