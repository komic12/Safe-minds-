package com.saferminds.app.data.local

import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

val MIGRATION_1_2 = object : Migration(1, 2) {
    override fun migrate(database: SupportSQLiteDatabase) {
        database.execSQL(
            """CREATE TABLE IF NOT EXISTS message_analysis_results (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                riskLevel TEXT NOT NULL,
                confidence TEXT NOT NULL,
                detectedPatterns TEXT NOT NULL,
                summary TEXT NOT NULL,
                analyzedMessageCount INTEGER NOT NULL,
                analyzedAtEpochMillis INTEGER NOT NULL
            )"""
        )
    }

}

val MIGRATION_2_3 = object : Migration(2, 3) {
    override fun migrate(database: SupportSQLiteDatabase) {
        database.execSQL(
            "ALTER TABLE check_ins ADD COLUMN wellbeingScore INTEGER DEFAULT NULL"
        )
        database.execSQL(
            "ALTER TABLE check_ins ADD COLUMN safetyConcern INTEGER NOT NULL DEFAULT 0"
        )
    }
}

val MIGRATION_3_4 = object : Migration(3, 4) {
    override fun migrate(database: SupportSQLiteDatabase) {
        database.execSQL(
            """CREATE TABLE IF NOT EXISTS planned_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                title TEXT NOT NULL,
                startsAtEpochMillis INTEGER NOT NULL,
                reminderEnabled INTEGER NOT NULL
            )"""
        )
    }
}

val MIGRATION_4_5 = object : Migration(4, 5) {
    override fun migrate(database: SupportSQLiteDatabase) {
        database.execSQL(
            """CREATE TABLE IF NOT EXISTS timetable_classes (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                courseName TEXT NOT NULL,
                dayOfWeek INTEGER NOT NULL,
                startMinutes INTEGER NOT NULL,
                venue TEXT NOT NULL,
                reminderEnabled INTEGER NOT NULL
            )"""
        )
    }
}
