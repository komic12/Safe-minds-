package com.saferminds.app.feature.messageanalysis

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.saferminds.app.domain.analysis.IncomingMessage
import com.saferminds.app.domain.analysis.MessageAnalysisResult
import com.saferminds.app.data.analysis.InMemoryMessageSource
import com.saferminds.app.domain.repository.MessageAnalysisRepository
import com.saferminds.app.domain.repository.SaferMindsRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

sealed interface AnalysisPermissionState {
    data object Loading : AnalysisPermissionState
    data object Granted : AnalysisPermissionState
    data object NotGranted : AnalysisPermissionState
}

data class MessageAnalysisUiState(
    val permission: AnalysisPermissionState = AnalysisPermissionState.Loading,
    val isLiveScanning: Boolean = false,
    val isAnalyzing: Boolean = false,
    val latest: MessageAnalysisResult? = null,
    val error: String? = null
)

class MessageAnalysisViewModel(
    private val repository: SaferMindsRepository,
    private val analysisRepository: MessageAnalysisRepository,
    private val demoMessageSource: InMemoryMessageSource
) : ViewModel() {
    private val _uiState = MutableStateFlow(MessageAnalysisUiState())
    val uiState: StateFlow<MessageAnalysisUiState> = _uiState.asStateFlow()
    private var liveJob: Job? = null

    init {
        viewModelScope.launch {
            repository.observeMessageAnalysisPermission().collectLatest { permission ->
                _uiState.update {
                    it.copy(permission = when {
                        permission == null -> AnalysisPermissionState.NotGranted
                        permission.allowed -> AnalysisPermissionState.Granted
                        else -> AnalysisPermissionState.NotGranted
                    })
                }
            }
        }
        viewModelScope.launch {
            analysisRepository.observeLatestAnalysis().collectLatest { result ->
                if (result != null) _uiState.update { it.copy(latest = result) }
            }
        }
    }

    fun startLiveScanning() {
        if (_uiState.value.permission != AnalysisPermissionState.Granted || liveJob != null) return
        liveJob = viewModelScope.launch {
            _uiState.update { it.copy(isLiveScanning = true, error = null) }
            runCatching {
                analysisRepository.observeLiveAnalysis().collectLatest { result ->
                    _uiState.update { it.copy(latest = result, isAnalyzing = false) }
                }
            }.onFailure { error ->
                _uiState.update { it.copy(isLiveScanning = false, isAnalyzing = false, error = error.message ?: "Live analysis stopped.") }
            }
        }
    }

    fun stopLiveScanning() {
        liveJob?.cancel()
        liveJob = null
        _uiState.update { it.copy(isLiveScanning = false, isAnalyzing = false) }
    }

    fun clearError() = _uiState.update { it.copy(error = null) }

    fun submitDemoMessage(message: String) {
        val body = message.trim()
        if (body.isEmpty() || _uiState.value.permission != AnalysisPermissionState.Granted) return

        viewModelScope.launch {
            _uiState.update { it.copy(isAnalyzing = true, error = null) }
            if (_uiState.value.isLiveScanning) {
                demoMessageSource.appendForDemo(body)
                return@launch
            }
            val incomingMessage = IncomingMessage(
                id = "demo-${System.currentTimeMillis()}",
                body = body
            )
            try {
                val result = analysisRepository.analyzeNow(listOf(incomingMessage))
                _uiState.update { it.copy(latest = result) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                _uiState.update {
                    it.copy(error = error.message ?: "Could not analyze this message.")
                }
            } finally {
                _uiState.update { it.copy(isAnalyzing = false) }
            }
        }
    }

    override fun onCleared() {
        liveJob?.cancel()
        super.onCleared()
    }
}
