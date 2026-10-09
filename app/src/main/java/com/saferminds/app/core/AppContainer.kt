package com.saferminds.app.core

import android.content.Context
import androidx.room.Room
import com.saferminds.app.data.local.SaferMindsDatabase
import com.saferminds.app.data.local.MIGRATION_1_2
import com.saferminds.app.data.local.MIGRATION_2_3
import com.saferminds.app.data.local.MIGRATION_3_4
import com.saferminds.app.data.local.MIGRATION_4_5
import com.saferminds.app.data.repository.RoomSaferMindsRepository
import com.saferminds.app.domain.repository.SaferMindsRepository

class AppContainer(context: Context) {
    private val database = Room.databaseBuilder(
        context.applicationContext,
        SaferMindsDatabase::class.java,
        "safer_minds.db"
    ).addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5).build()

    val repository: SaferMindsRepository = RoomSaferMindsRepository(
        userProfileDao = database.userProfileDao(),
        privacyConsentDao = database.privacyConsentDao(),
        messageAnalysisPermissionDao = database.messageAnalysisPermissionDao(),
        checkInDao = database.checkInDao()
    )
    val plannedEventDao = database.plannedEventDao()
    val timetableClassDao = database.timetableClassDao()
}
