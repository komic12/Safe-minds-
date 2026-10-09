package com.saferminds.app.data.repository

import com.saferminds.app.data.local.MessageAnalysisDao
import com.saferminds.app.data.local.MessageAnalysisEntity
import com.saferminds.app.domain.analysis.AnalysisConfidence
import com.saferminds.app.domain.analysis.AnalysisRiskLevel
import com.saferminds.app.domain.analysis.IncomingMessage
import com.saferminds.app.domain.analysis.MessageAnalysisEngine
import com.saferminds.app.domain.analysis.MessageAnalysisResult
import com.saferminds.app.domain.analysis.MessageSource
import com.saferminds.app.domain.repository.MessageAnalysisRepository
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.map

class RoomMessageAnalysisRepository(
    private val analysisDao: MessageAnalysisDao,
    private val source: MessageSource,
    private val engine: MessageAnalysisEngine
) : MessageAnalysisRepository {
    override fun observeLatestAnalysis(): Flow<MessageAnalysisResult?> = analysisDao.observeLatest().map { entity ->
        entity?.toDomain()
    }

    override fun observeLiveAnalysis(): Flow<MessageAnalysisResult> = source.observeMessages()
        .distinctUntilChanged()
        .debounce(750)
        .mapLatest { messages -> analyzeAndPersist(messages) }

    override suspend fun analyzeNow(messages: List<IncomingMessage>): MessageAnalysisResult = analyzeAndPersist(messages)

    private suspend fun analyzeAndPersist(messages: List<IncomingMessage>): MessageAnalysisResult {
        val result = engine.analyze(messages)
        analysisDao.insert(
            MessageAnalysisEntity(
                riskLevel = result.riskLevel.name,
                confidence = result.confidence.name,
                detectedPatterns = result.detectedPatterns.joinToString("|"),
                summary = result.summary,
                analyzedMessageCount = result.analyzedMessageCount,
                analyzedAtEpochMillis = result.analyzedAtEpochMillis
            )
        )
        return result
    }

    private fun MessageAnalysisEntity.toDomain() = MessageAnalysisResult(
        riskLevel = runCatching { AnalysisRiskLevel.valueOf(riskLevel) }.getOrDefault(AnalysisRiskLevel.None),
        confidence = runCatching { AnalysisConfidence.valueOf(confidence) }.getOrDefault(AnalysisConfidence.Low),
        detectedPatterns = detectedPatterns.split("|").filter(String::isNotBlank),
        summary = summary,
        analyzedMessageCount = analyzedMessageCount,
        analyzedAtEpochMillis = analyzedAtEpochMillis
    )
}
