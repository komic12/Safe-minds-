package com.saferminds.app.core

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.domain.repository.SaferMindsRepository
import com.saferminds.app.domain.repository.UserProfile
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

enum class StartDestination { Onboarding, Dashboard }

data class StartupUiState(
    val isLoading: Boolean = true,
    val destination: StartDestination = StartDestination.Onboarding,
    val error: String? = null
)

class StartupViewModel(
    private val repository: SaferMindsRepository,
    private val firebaseChatRepository: FirebaseChatRepository
) : ViewModel() {
    private val _uiState = MutableStateFlow(StartupUiState())
    val uiState: StateFlow<StartupUiState> = _uiState.asStateFlow()

    init {
        loadDestination()
    }

    fun retry() {
        loadDestination()
    }

    private fun loadDestination() {
        viewModelScope.launch {
            _uiState.value = StartupUiState()
            try {
                val authenticatedProfile = firebaseChatRepository.currentProfile()
                if (authenticatedProfile == null) {
                    _uiState.value = StartupUiState(
                        isLoading = false,
                        destination = StartDestination.Onboarding
                    )
                    return@launch
                }
                repository.saveProfile(
                    UserProfile(
                        authenticatedProfile.displayName,
                        "",
                        authenticatedProfile.email
                    )
                )
                val consent = repository.observeConsent().first()
                val hasCompletedSetup = consent?.accepted == true
                _uiState.value = StartupUiState(
                    isLoading = false,
                    destination = if (hasCompletedSetup) StartDestination.Dashboard else StartDestination.Onboarding
                )
            } catch (error: Exception) {
                _uiState.value = StartupUiState(
                    isLoading = false,
                    destination = StartDestination.Onboarding,
                    error = error.message ?: "Unable to check your account."
                )
            }
        }
    }
}
