package com.saferminds.app.domain.repository

import com.saferminds.app.domain.analysis.IncomingMessage
import com.saferminds.app.domain.analysis.MessageAnalysisResult
import kotlinx.coroutines.flow.Flow

interface MessageAnalysisRepository {
    fun observeLatestAnalysis(): Flow<MessageAnalysisResult?>
    fun observeLiveAnalysis(): Flow<MessageAnalysisResult>
    suspend fun analyzeNow(messages: List<IncomingMessage>): MessageAnalysisResult
}
