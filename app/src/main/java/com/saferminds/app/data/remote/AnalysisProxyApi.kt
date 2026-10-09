package com.saferminds.app.data.remote

import android.content.Context
import androidx.annotation.Keep
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.saferminds.app.domain.analysis.IncomingMessage
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST

interface AnalysisProxyApi {
    @POST("v1/message-analysis")
    suspend fun analyze(
        @Header("Authorization") authorization: String,
        @Header("Idempotency-Key") idempotencyKey: String,
        @Body request: AnalysisProxyRequest
    ): Response<AnalysisProxyResponse>
}

@Keep
data class AnalysisProxyRequest(
    val requestId: String,
    val clientVersion: String,
    val consentVersion: String,
    val messages: List<AnalysisProxyMessage>
) {
    companion object {
        fun from(requestId: String, messages: List<IncomingMessage>): AnalysisProxyRequest {
            // Bound payload size at the client too; the proxy must enforce this again.
            val bounded = messages.takeLast(50).map { message ->
                AnalysisProxyMessage(
                    id = message.id.take(128),
                    body = message.body.take(2_000),
                    receivedAtEpochMillis = message.receivedAtEpochMillis
                )
            }
            return AnalysisProxyRequest(
                requestId = requestId,
                clientVersion = "android-1.0",
                consentVersion = "2026-10-07",
                messages = bounded
            )
        }
    }
}

@Keep
data class AnalysisProxyMessage(
    val id: String,
    val body: String,
    val receivedAtEpochMillis: Long
)

@Keep
data class AnalysisProxyResponse(
    val riskLevel: String,
    val confidence: String,
    val detectedPatterns: List<String>,
    val summary: String,
    val analyzedMessageCount: Int
)

interface AccessTokenProvider {
    suspend fun getAccessToken(): String?
}

class SecureAccessTokenStore(context: Context) : AccessTokenProvider {
    private val preferences = EncryptedSharedPreferences.create(
        context,
        "safer_minds_auth",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    override suspend fun getAccessToken(): String? = preferences.getString(KEY_ACCESS_TOKEN, null)

    fun replaceAccessToken(token: String) {
        preferences.edit().putString(KEY_ACCESS_TOKEN, token).apply()
    }

    fun clearAccessToken() {
        preferences.edit().remove(KEY_ACCESS_TOKEN).apply()
    }

    private companion object { const val KEY_ACCESS_TOKEN = "access_token" }
}

class MissingAccessTokenException : IllegalStateException("A signed-in session is required for remote analysis.")
class AnalysisProxyException(message: String) : IllegalStateException(message)
