package com.saferminds.app.data.local

import androidx.room.Database
import androidx.room.RoomDatabase

@Database(
    entities = [
        UserProfileEntity::class,
        PrivacyConsentEntity::class,
        MessageAnalysisPermissionEntity::class,
        CheckInEntity::class,
        MessageAnalysisEntity::class,
        PlannedEventEntity::class,
        TimetableClassEntity::class
    ],
    version = 5,
    exportSchema = false
)
abstract class SaferMindsDatabase : RoomDatabase() {
    abstract fun userProfileDao(): UserProfileDao
    abstract fun privacyConsentDao(): PrivacyConsentDao
    abstract fun messageAnalysisPermissionDao(): MessageAnalysisPermissionDao
    abstract fun checkInDao(): CheckInDao
    abstract fun messageAnalysisDao(): MessageAnalysisDao
    abstract fun plannedEventDao(): PlannedEventDao
    abstract fun timetableClassDao(): TimetableClassDao
}
