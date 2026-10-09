package com.saferminds.app.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface MessageAnalysisDao {
    @Query("SELECT * FROM message_analysis_results ORDER BY analyzedAtEpochMillis DESC LIMIT 1")
    fun observeLatest(): Flow<MessageAnalysisEntity?>

    @Insert
    suspend fun insert(result: MessageAnalysisEntity): Long
}
