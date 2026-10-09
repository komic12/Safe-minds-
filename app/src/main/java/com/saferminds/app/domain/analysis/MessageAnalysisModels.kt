package com.saferminds.app.domain.analysis

import kotlinx.coroutines.flow.Flow

/** Only metadata and analysis output are persisted; raw message content is not stored. */
data class IncomingMessage(
    val id: String,
    val body: String,
    val receivedAtEpochMillis: Long = System.currentTimeMillis()
)

enum class AnalysisRiskLevel { None, Mild, Moderate, Immediate }

enum class AnalysisConfidence { Low, Medium, High }

data class MessageAnalysisResult(
    val riskLevel: AnalysisRiskLevel,
    val confidence: AnalysisConfidence,
    val detectedPatterns: List<String>,
    val summary: String,
    val analyzedMessageCount: Int,
    val analyzedAtEpochMillis: Long = System.currentTimeMillis()
)

interface MessageAnalysisEngine {
    suspend fun analyze(messages: List<IncomingMessage>): MessageAnalysisResult
}

/** Replace this implementation with a secured backend/LLM adapter for production AI analysis. */
class HeuristicMessageAnalysisEngine : MessageAnalysisEngine {
    override suspend fun analyze(messages: List<IncomingMessage>): MessageAnalysisResult {
        val text = messages.joinToString(" ") { it.body.lowercase() }
        val patterns = buildList {
            if (listOf("stressed", "overwhelmed", "pressure", "exhausted").any(text::contains)) add("stress or overload")
            if (listOf("sad", "empty", "alone", "hopeless").any(text::contains)) add("low mood or isolation")
            if (listOf("can't sleep", "cannot sleep", "insomnia").any(text::contains)) add("sleep disruption")
        }
        val immediate = listOf("kill myself", "end my life", "hurt myself", "suicide").any(text::contains)
        val moderate = patterns.size >= 2
        val mild = patterns.isNotEmpty()
        val risk = when {
            immediate -> AnalysisRiskLevel.Immediate
            moderate -> AnalysisRiskLevel.Moderate
            mild -> AnalysisRiskLevel.Mild
            else -> AnalysisRiskLevel.None
        }
        val confidence = if (messages.isEmpty()) AnalysisConfidence.Low else AnalysisConfidence.Medium
        val summary = when (risk) {
            AnalysisRiskLevel.Immediate -> "Some words may indicate an immediate safety concern. Please connect with urgent human support now."
            AnalysisRiskLevel.Moderate -> "We noticed a few changes that may be worth checking in about."
            AnalysisRiskLevel.Mild -> "We noticed a possible wellbeing pattern. A short check-in may help."
            AnalysisRiskLevel.None -> "No notable wellbeing pattern was detected in this sample."
        }
        return MessageAnalysisResult(risk, confidence, patterns, summary, messages.size)
    }
}

interface MessageSource {
    fun observeMessages(): Flow<List<IncomingMessage>>
}
