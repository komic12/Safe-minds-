package com.saferminds.app.data.repository

import com.saferminds.app.data.local.CheckInDao
import com.saferminds.app.data.local.CheckInEntity
import com.saferminds.app.data.local.MessageAnalysisPermissionDao
import com.saferminds.app.data.local.MessageAnalysisPermissionEntity
import com.saferminds.app.data.local.PrivacyConsentDao
import com.saferminds.app.data.local.PrivacyConsentEntity
import com.saferminds.app.data.local.UserProfileDao
import com.saferminds.app.data.local.UserProfileEntity
import com.saferminds.app.domain.repository.CheckInSummary
import com.saferminds.app.domain.repository.ConsentStatus
import com.saferminds.app.domain.repository.MessageAnalysisPermission
import com.saferminds.app.domain.repository.SaferMindsRepository
import com.saferminds.app.domain.repository.UserProfile
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

class RoomSaferMindsRepository(
    private val userProfileDao: UserProfileDao,
    private val privacyConsentDao: PrivacyConsentDao,
    private val messageAnalysisPermissionDao: MessageAnalysisPermissionDao,
    private val checkInDao: CheckInDao
) : SaferMindsRepository {
    override fun observeProfile(): Flow<UserProfile?> = userProfileDao.observe().map { entity ->
        entity?.let { UserProfile(it.fullName, it.studentId, it.email) }
    }

    override fun observeConsent(): Flow<ConsentStatus?> = privacyConsentDao.observe().map { entity ->
        entity?.let { ConsentStatus(it.accepted, it.policyVersion) }
    }

    override fun observeMessageAnalysisPermission(): Flow<MessageAnalysisPermission?> =
        messageAnalysisPermissionDao.observe().map { entity ->
            entity?.let { MessageAnalysisPermission(it.allowed) }
        }

    override fun observeLatestCheckIn(): Flow<CheckInSummary?> = checkInDao.observeLatest().map { entity ->
        entity?.toSummary()
    }

    override fun observeRecentCheckIns(limit: Int): Flow<List<CheckInSummary>> =
        checkInDao.observeRecent(limit.coerceIn(1, 100)).map { entries ->
            entries.map { it.toSummary() }
        }

    override suspend fun saveProfile(profile: UserProfile) {
        userProfileDao.upsert(
            UserProfileEntity(
                fullName = profile.fullName.trim(),
                studentId = profile.studentId.trim(),
                email = profile.email.trim().lowercase()
            )
        )
    }

    override suspend fun saveConsent(policyVersion: String) {
        privacyConsentDao.upsert(PrivacyConsentEntity(accepted = true, policyVersion = policyVersion))
    }

    override suspend fun saveMessageAnalysisPermission(allowed: Boolean) {
        messageAnalysisPermissionDao.upsert(MessageAnalysisPermissionEntity(allowed = allowed))
    }

    override suspend fun saveCheckIn(mood: String, wellbeingScore: Int?, safetyConcern: Boolean) {
        checkInDao.insert(
            CheckInEntity(
                mood = mood,
                wellbeingScore = wellbeingScore,
                safetyConcern = safetyConcern
            )
        )
    }

    private fun CheckInEntity.toSummary() = CheckInSummary(
        id = id,
        mood = mood,
        completedAtEpochMillis = completedAtEpochMillis,
        wellbeingScore = wellbeingScore,
        safetyConcern = safetyConcern
    )
}
