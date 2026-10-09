package com.saferminds.app.feature.onboarding

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.domain.repository.SaferMindsRepository
import com.saferminds.app.domain.repository.UserProfile
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class OnboardingStep { Welcome, Register, SignIn, Consent, Complete }

data class OnboardingUiState(
    val step: OnboardingStep = OnboardingStep.Welcome,
    val fullName: String = "",
    val studentId: String = "",
    val email: String = "",
    val password: String = "",
    val consentAccepted: Boolean = false,
    val isSubmitting: Boolean = false,
    val error: String? = null
)

sealed interface OnboardingEvent {
    data object GetStarted : OnboardingEvent
    data object OpenSignIn : OnboardingEvent
    data object CreateAccount : OnboardingEvent
    data object SignIn : OnboardingEvent
    data object AcceptConsent : OnboardingEvent
    data object DeclineConsent : OnboardingEvent
    data class FullNameChanged(val value: String) : OnboardingEvent
    data class StudentIdChanged(val value: String) : OnboardingEvent
    data class EmailChanged(val value: String) : OnboardingEvent
    data class PasswordChanged(val value: String) : OnboardingEvent
}

class OnboardingViewModel(
    private val repository: SaferMindsRepository,
    private val firebaseChatRepository: FirebaseChatRepository
) : ViewModel() {
    private val _uiState = MutableStateFlow(
        OnboardingUiState(
            step = if (firebaseChatRepository.isSignedIn) OnboardingStep.Consent else OnboardingStep.Welcome
        )
    )
    val uiState: StateFlow<OnboardingUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            repository.observeProfile().collectLatest { profile ->
                if (profile != null && _uiState.value.fullName.isBlank()) {
                    _uiState.update {
                        it.copy(fullName = profile.fullName, studentId = profile.studentId, email = profile.email)
                    }
                }
            }
        }
        viewModelScope.launch {
            repository.observeConsent().collectLatest { consent ->
                if (consent?.accepted == true) _uiState.update { it.copy(consentAccepted = true) }
            }
        }
    }

    fun onEvent(event: OnboardingEvent) {
        when (event) {
            OnboardingEvent.GetStarted -> _uiState.update { it.copy(step = OnboardingStep.Register, error = null) }
            OnboardingEvent.OpenSignIn -> _uiState.update { it.copy(step = OnboardingStep.SignIn, error = null) }
            is OnboardingEvent.FullNameChanged -> _uiState.update { it.copy(fullName = event.value, error = null) }
            is OnboardingEvent.StudentIdChanged -> _uiState.update { it.copy(studentId = event.value, error = null) }
            is OnboardingEvent.EmailChanged -> _uiState.update { it.copy(email = event.value, error = null) }
            is OnboardingEvent.PasswordChanged -> _uiState.update { it.copy(password = event.value, error = null) }
            OnboardingEvent.CreateAccount -> createAccount()
            OnboardingEvent.SignIn -> signIn()
            OnboardingEvent.AcceptConsent -> acceptConsent()
            OnboardingEvent.DeclineConsent -> _uiState.update {
                it.copy(error = "Consent is required to create a supportive, privacy-aware experience.")
            }
        }
    }

    private fun createAccount() {
        val state = _uiState.value
        if (state.fullName.isBlank() || state.email.isBlank() || state.password.length < 6) {
            _uiState.update { it.copy(error = "Enter your name, email, and a password with at least 6 characters.") }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isSubmitting = true, error = null) }
            runCatching {
                val account = firebaseChatRepository.createAccount(
                    fullName = state.fullName,
                    email = state.email,
                    password = state.password
                )
                repository.saveProfile(
                    UserProfile(account.displayName, state.studentId, state.email.trim())
                )
            }.onSuccess {
                _uiState.update {
                    it.copy(
                        step = OnboardingStep.Consent,
                        isSubmitting = false,
                        password = ""
                    )
                }
            }.onFailure { error ->
                _uiState.update { it.copy(isSubmitting = false, error = error.message ?: "Could not save your profile.") }
            }
        }
    }

    private fun signIn() {
        val state = _uiState.value
        if (state.email.isBlank() || state.password.isBlank()) {
            _uiState.update { it.copy(error = "Enter your email address and password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isSubmitting = true, error = null) }
            runCatching {
                val account = firebaseChatRepository.signIn(state.email, state.password)
                repository.saveProfile(UserProfile(account.displayName, "", state.email.trim()))
            }.onSuccess {
                _uiState.update {
                    it.copy(step = OnboardingStep.Consent, isSubmitting = false, password = "")
                }
            }.onFailure { error ->
                _uiState.update {
                    it.copy(
                        isSubmitting = false,
                        error = error.message ?: "Could not sign in to your account."
                    )
                }
            }
        }
    }

    private fun acceptConsent() {
        viewModelScope.launch {
            runCatching { repository.saveConsent(policyVersion = "2026-10-07") }
                .onSuccess { _uiState.update { it.copy(step = OnboardingStep.Complete, consentAccepted = true) } }
                .onFailure { error -> _uiState.update { it.copy(error = error.message ?: "Could not save your consent.") } }
        }
    }
}
