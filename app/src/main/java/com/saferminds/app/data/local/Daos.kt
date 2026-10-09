package com.saferminds.app.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface UserProfileDao {
    @Query("SELECT * FROM user_profile WHERE id = 1 LIMIT 1")
    fun observe(): Flow<UserProfileEntity?>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(profile: UserProfileEntity)
}

@Dao
interface PrivacyConsentDao {
    @Query("SELECT * FROM privacy_consent WHERE id = 1 LIMIT 1")
    fun observe(): Flow<PrivacyConsentEntity?>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(consent: PrivacyConsentEntity)
}

@Dao
interface MessageAnalysisPermissionDao {
    @Query("SELECT * FROM message_analysis_permission WHERE id = 1 LIMIT 1")
    fun observe(): Flow<MessageAnalysisPermissionEntity?>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(permission: MessageAnalysisPermissionEntity)
}

@Dao
interface CheckInDao {
    @Query("SELECT * FROM check_ins ORDER BY completedAtEpochMillis DESC LIMIT 1")
    fun observeLatest(): Flow<CheckInEntity?>

    @Query("SELECT * FROM check_ins ORDER BY completedAtEpochMillis DESC LIMIT :limit")
    fun observeRecent(limit: Int): Flow<List<CheckInEntity>>

    @Insert
    suspend fun insert(checkIn: CheckInEntity): Long
}

@Dao
interface PlannedEventDao {
    @Query("SELECT * FROM planned_events ORDER BY startsAtEpochMillis")
    fun observeAll(): Flow<List<PlannedEventEntity>>

    @Query("SELECT * FROM planned_events WHERE startsAtEpochMillis >= :now ORDER BY startsAtEpochMillis")
    suspend fun getUpcoming(now: Long): List<PlannedEventEntity>

    @Insert
    suspend fun insert(event: PlannedEventEntity): Long

    @Query("DELETE FROM planned_events WHERE id = :id")
    suspend fun delete(id: Long)
}

@Dao
interface TimetableClassDao {
    @Query("SELECT * FROM timetable_classes ORDER BY dayOfWeek, startMinutes")
    fun observeAll(): Flow<List<TimetableClassEntity>>

    @Query("SELECT * FROM timetable_classes ORDER BY dayOfWeek, startMinutes")
    suspend fun getAll(): List<TimetableClassEntity>

    @Query("SELECT * FROM timetable_classes WHERE id = :id LIMIT 1")
    suspend fun getById(id: Long): TimetableClassEntity?

    @Insert
    suspend fun insertAll(classes: List<TimetableClassEntity>): List<Long>

    @Query("DELETE FROM timetable_classes WHERE id = :id")
    suspend fun delete(id: Long)
}
