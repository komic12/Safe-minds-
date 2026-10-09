package com.saferminds.app.domain.repository

import kotlinx.coroutines.flow.Flow

// Domain model kept separate from Room entities so the UI is not coupled to persistence.
data class UserProfile(
    val fullName: String,
    val studentId: String,
    val email: String
)

data class ConsentStatus(
    val accepted: Boolean,
    val policyVersion: String
)

data class MessageAnalysisPermission(val allowed: Boolean)

data class CheckInSummary(
    val id: Long,
    val mood: String,
    val completedAtEpochMillis: Long,
    val wellbeingScore: Int? = null,
    val safetyConcern: Boolean = false
)

interface SaferMindsRepository {
    fun observeProfile(): Flow<UserProfile?>
    fun observeConsent(): Flow<ConsentStatus?>
    fun observeMessageAnalysisPermission(): Flow<MessageAnalysisPermission?>
    fun observeLatestCheckIn(): Flow<CheckInSummary?>
    fun observeRecentCheckIns(limit: Int = 30): Flow<List<CheckInSummary>>

    suspend fun saveProfile(profile: UserProfile)
    suspend fun saveConsent(policyVersion: String)
    suspend fun saveMessageAnalysisPermission(allowed: Boolean)
    suspend fun saveCheckIn(mood: String, wellbeingScore: Int? = null, safetyConcern: Boolean = false)
}
