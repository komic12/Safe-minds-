package com.saferminds.app.core

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import android.content.Context
import com.saferminds.app.data.local.PlannedEventDao
import com.saferminds.app.data.local.TimetableClassDao
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.domain.repository.SaferMindsRepository
import com.saferminds.app.feature.dashboard.DashboardViewModel
import com.saferminds.app.feature.onboarding.OnboardingViewModel

class AppViewModelFactory(
    private val repository: SaferMindsRepository,
    private val plannedEventDao: PlannedEventDao,
    private val timetableClassDao: TimetableClassDao,
    private val applicationContext: Context,
    private val firebaseChatRepository: FirebaseChatRepository
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T = when {
        modelClass.isAssignableFrom(StartupViewModel::class.java) ->
            StartupViewModel(repository, firebaseChatRepository)
        modelClass.isAssignableFrom(OnboardingViewModel::class.java) ->
            OnboardingViewModel(repository, firebaseChatRepository)
        modelClass.isAssignableFrom(DashboardViewModel::class.java) ->
            DashboardViewModel(repository, plannedEventDao, timetableClassDao, applicationContext)
        else -> error("Unknown ViewModel: ${modelClass.name}")
    } as T
}
