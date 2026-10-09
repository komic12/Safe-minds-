package com.saferminds.app.feature.dashboard

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import android.content.Context
import com.saferminds.app.data.monitoring.MessageMonitoringState
import com.saferminds.app.data.monitoring.MessageMonitoringStore
import com.saferminds.app.data.local.PlannedEventDao
import com.saferminds.app.data.local.PlannedEventEntity
import com.saferminds.app.data.local.TimetableClassDao
import com.saferminds.app.data.local.TimetableClassEntity
import com.saferminds.app.service.RoutineAlarmScheduler
import com.saferminds.app.domain.repository.SaferMindsRepository
import com.saferminds.app.domain.repository.CheckInSummary
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

data class DashboardUiState(
    val displayName: String = "Alex",
    val studentId: String = "",
    val email: String = "",
    val checkInCompleted: Boolean = false,
    val latestCheckInMood: String? = null,
    val selectedMood: String = "Good",
    val recentCheckIns: List<CheckInSummary> = emptyList(),
    val isSavingCheckIn: Boolean = false,
    val messageMonitoring: MessageMonitoringState = MessageMonitoringState(),
    val plannedEvents: List<PlannedEventEntity> = emptyList(),
    val timetableClasses: List<TimetableClassEntity> = emptyList(),
    val isSavingRoutineEvent: Boolean = false,
    val unreadNotifications: Int = 0,
    val wellbeingMessage: String = "Small steps count. Let’s check in with how you’re doing today.",
    val selectedTab: DashboardTab = DashboardTab.Home,
    val isLoading: Boolean = true,
    val error: String? = null
)

enum class DashboardTab(val label: String) {
    Home("Home"), Support("Support"), Profile("Profile")
}

sealed interface DashboardEvent {
    data class CompleteCheckIn(val mood: String) : DashboardEvent
    data class CompleteWellbeingCheckIn(
        val mood: String,
        val score: Int,
        val safetyConcern: Boolean
    ) : DashboardEvent
    data object MarkNotificationsRead : DashboardEvent
    data object AcknowledgeMonitoringPrompt : DashboardEvent
    data class SelectMood(val mood: String) : DashboardEvent
    data class SelectTab(val tab: DashboardTab) : DashboardEvent
}

class DashboardViewModel(
    private val repository: SaferMindsRepository,
    private val plannedEventDao: PlannedEventDao,
    private val timetableClassDao: TimetableClassDao,
    context: Context
) : ViewModel() {
    private val appContext = context.applicationContext
    private val reminderScheduler = RoutineAlarmScheduler(appContext)
    private val _uiState = MutableStateFlow(DashboardUiState())
    val uiState: StateFlow<DashboardUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            repository.observeProfile().collectLatest { profile ->
                _uiState.update {
                    it.copy(
                        displayName = profile?.fullName ?: "Alex",
                        studentId = profile?.studentId.orEmpty(),
                        email = profile?.email.orEmpty(),
                        isLoading = false
                    )
                }
            }
        }
        viewModelScope.launch {
            repository.observeRecentCheckIns().collectLatest { recent ->
                val latest = recent.firstOrNull()
                _uiState.update {
                    it.copy(
                        recentCheckIns = recent,
                        latestCheckInMood = latest?.mood,
                        selectedMood = latest?.mood ?: it.selectedMood,
                        checkInCompleted = latest?.completedAtEpochMillis?.let(::isToday) == true
                    )
                }
            }
        }
        viewModelScope.launch {
            MessageMonitoringStore.state.collectLatest { monitoring ->
                _uiState.update { it.copy(messageMonitoring = monitoring) }
            }
        }
        viewModelScope.launch {
            plannedEventDao.observeAll().collectLatest { events ->
                val now = System.currentTimeMillis()
                _uiState.update { it.copy(plannedEvents = events.filter { event -> event.startsAtEpochMillis >= now }) }
            }
        }
        viewModelScope.launch {
            timetableClassDao.observeAll().collectLatest { classes ->
                _uiState.update { it.copy(timetableClasses = classes) }
            }
        }
    }

    suspend fun updateLocalProfile(fullName: String, studentId: String) {
        val profile = repository.observeProfile().first()
            ?: throw IllegalStateException("Your local profile is unavailable. Sign in again and retry.")
        repository.saveProfile(
            profile.copy(
                fullName = fullName.trim(),
                studentId = studentId.trim()
            )
        )
    }

    fun addPlannedEvent(title: String, startsAtEpochMillis: Long, reminderEnabled: Boolean) {
        viewModelScope.launch {
            _uiState.update { it.copy(isSavingRoutineEvent = true, error = null) }
            try {
                require(title.isNotBlank()) { "Add a title for your plan." }
                require(startsAtEpochMillis > System.currentTimeMillis()) {
                    "Choose a future date and time."
                }
                val id = plannedEventDao.insert(
                    PlannedEventEntity(
                        title = title.trim(),
                        startsAtEpochMillis = startsAtEpochMillis,
                        reminderEnabled = reminderEnabled
                    )
                )
                try {
                    if (reminderEnabled) {
                        reminderScheduler.schedule(
                            PlannedEventEntity(id, title.trim(), startsAtEpochMillis, true)
                        )
                    }
                } catch (error: Exception) {
                    plannedEventDao.delete(id)
                    throw error
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _uiState.update { it.copy(error = error.message ?: "Could not save this plan.") }
            } finally {
                _uiState.update { it.copy(isSavingRoutineEvent = false) }
            }
        }
    }

    fun deletePlannedEvent(id: Long) {
        viewModelScope.launch {
            try {
                plannedEventDao.delete(id)
                reminderScheduler.cancel(id)
                _uiState.update { it.copy(error = null) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _uiState.update { it.copy(error = error.message ?: "Could not delete this plan.") }
            }
        }
    }

    fun importTimetableClasses(classes: List<TimetableClassEntity>) {
        viewModelScope.launch {
            _uiState.update { it.copy(isSavingRoutineEvent = true, error = null) }
            try {
                require(classes.isNotEmpty()) { "No classes were selected." }
                val existingClasses = timetableClassDao.getAll()
                val newClasses = classes.filterNot { incoming ->
                    existingClasses.any { existing ->
                        existing.courseName.equals(incoming.courseName, ignoreCase = true) &&
                            existing.dayOfWeek == incoming.dayOfWeek &&
                            existing.startMinutes == incoming.startMinutes &&
                            existing.venue.equals(incoming.venue, ignoreCase = true)
                    }
                }
                require(newClasses.isNotEmpty()) { "These classes are already in your timetable." }
                val ids = timetableClassDao.insertAll(newClasses)
                try {
                    ids.zip(newClasses).forEach { (id, timetableClass) ->
                        reminderScheduler.scheduleClass(timetableClass.copy(id = id))
                    }
                } catch (error: Exception) {
                    ids.forEach { id ->
                        reminderScheduler.cancelClass(id)
                        timetableClassDao.delete(id)
                    }
                    throw error
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(error = error.message ?: "Could not save the timetable.")
                }
            } finally {
                _uiState.update { it.copy(isSavingRoutineEvent = false) }
            }
        }
    }

    fun deleteTimetableClass(id: Long) {
        viewModelScope.launch {
            try {
                timetableClassDao.delete(id)
                reminderScheduler.cancelClass(id)
                _uiState.update { it.copy(error = null) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _uiState.update { it.copy(error = error.message ?: "Could not remove this class.") }
            }
        }
    }

    fun onEvent(event: DashboardEvent) {
        when (event) {
            is DashboardEvent.CompleteCheckIn -> completeCheckIn(event.mood)
            is DashboardEvent.CompleteWellbeingCheckIn ->
                completeCheckIn(event.mood, event.score, event.safetyConcern)
            is DashboardEvent.SelectTab -> _uiState.update { it.copy(selectedTab = event.tab) }
            DashboardEvent.MarkNotificationsRead -> _uiState.update { it.copy(unreadNotifications = 0) }
            DashboardEvent.AcknowledgeMonitoringPrompt -> MessageMonitoringStore.acknowledgeCurrentPrompt()
            is DashboardEvent.SelectMood -> _uiState.update { it.copy(selectedMood = event.mood) }
            else -> Unit
        }
    }

    private fun completeCheckIn(mood: String, score: Int? = null, safetyConcern: Boolean = false) {
        viewModelScope.launch {
            _uiState.update { it.copy(isSavingCheckIn = true, error = null) }
            try {
                repository.saveCheckIn(
                    mood = mood,
                    wellbeingScore = score,
                    safetyConcern = safetyConcern
                )
                MessageMonitoringStore.acknowledgeCurrentPrompt()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(error = error.message ?: "Could not save your check-in.")
                }
            } finally {
                _uiState.update { it.copy(isSavingCheckIn = false) }
            }
        }
    }

    private fun isToday(timestamp: Long): Boolean {
        val now = java.util.Calendar.getInstance()
        val checkInDate = java.util.Calendar.getInstance().apply { timeInMillis = timestamp }
        return now.get(java.util.Calendar.YEAR) == checkInDate.get(java.util.Calendar.YEAR) &&
            now.get(java.util.Calendar.DAY_OF_YEAR) == checkInDate.get(java.util.Calendar.DAY_OF_YEAR)
    }
}
