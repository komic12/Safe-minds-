package com.saferminds.app.data.remote

import com.saferminds.app.domain.analysis.AnalysisConfidence
import com.saferminds.app.domain.analysis.AnalysisRiskLevel
import com.saferminds.app.domain.analysis.IncomingMessage
import com.saferminds.app.domain.analysis.MessageAnalysisEngine
import com.saferminds.app.domain.analysis.MessageAnalysisResult
import java.util.UUID

class RemoteMessageAnalysisEngine(
    private val api: AnalysisProxyApi,
    private val accessTokenProvider: AccessTokenProvider
) : MessageAnalysisEngine {
    override suspend fun analyze(messages: List<IncomingMessage>): MessageAnalysisResult {
        val token = accessTokenProvider.getAccessToken()?.trim().orEmpty()
        if (token.isBlank()) throw MissingAccessTokenException()

        val requestId = UUID.randomUUID().toString()
        val response = api.analyze(
            authorization = "Bearer $token",
            idempotencyKey = requestId,
            request = AnalysisProxyRequest.from(requestId, messages)
        )

        if (!response.isSuccessful) {
            throw AnalysisProxyException("Analysis proxy returned HTTP ${response.code()}")
        }
        val body = response.body() ?: throw AnalysisProxyException("Analysis proxy returned an empty response")
        return body.toDomain(messages.size)
    }

    private fun AnalysisProxyResponse.toDomain(inputCount: Int): MessageAnalysisResult {
        val risk = runCatching { AnalysisRiskLevel.valueOf(riskLevel) }
            .getOrElse { throw AnalysisProxyException("Proxy returned an unknown risk level") }
        val confidence = runCatching { AnalysisConfidence.valueOf(confidence) }
            .getOrElse { throw AnalysisProxyException("Proxy returned an unknown confidence value") }
        require(summary.length <= 4_000) { "Proxy summary exceeds the allowed size" }
        require(analyzedMessageCount in 0..inputCount) { "Proxy returned an invalid message count" }
        return MessageAnalysisResult(
            riskLevel = risk,
            confidence = confidence,
            detectedPatterns = detectedPatterns.take(20).map { it.take(120) },
            summary = summary,
            analyzedMessageCount = analyzedMessageCount
        )
    }
}
