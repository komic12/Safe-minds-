package com.saferminds.app.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.ColumnInfo

@Entity(tableName = "user_profile")
data class UserProfileEntity(
    @PrimaryKey val id: Int = 1,
    val fullName: String,
    val studentId: String,
    val email: String,
    val createdAtEpochMillis: Long = System.currentTimeMillis()
)

@Entity(tableName = "privacy_consent")
data class PrivacyConsentEntity(
    @PrimaryKey val id: Int = 1,
    val accepted: Boolean,
    val policyVersion: String,
    val acceptedAtEpochMillis: Long = System.currentTimeMillis()
)

@Entity(tableName = "message_analysis_permission")
data class MessageAnalysisPermissionEntity(
    @PrimaryKey val id: Int = 1,
    val allowed: Boolean,
    val updatedAtEpochMillis: Long = System.currentTimeMillis()
)

@Entity(tableName = "check_ins")
data class CheckInEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val mood: String,
    @ColumnInfo(defaultValue = "NULL") val wellbeingScore: Int? = null,
    @ColumnInfo(defaultValue = "0") val safetyConcern: Boolean = false,
    val completedAtEpochMillis: Long = System.currentTimeMillis()
)

@Entity(tableName = "planned_events")
data class PlannedEventEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val title: String,
    val startsAtEpochMillis: Long,
    val reminderEnabled: Boolean
)

@Entity(tableName = "timetable_classes")
data class TimetableClassEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val courseName: String,
    val dayOfWeek: Int,
    val startMinutes: Int,
    val venue: String,
    val reminderEnabled: Boolean = true
)
