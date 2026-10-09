package com.saferminds.app.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "message_analysis_results")
data class MessageAnalysisEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val riskLevel: String,
    val confidence: String,
    val detectedPatterns: String,
    val summary: String,
    val analyzedMessageCount: Int,
    val analyzedAtEpochMillis: Long
)
