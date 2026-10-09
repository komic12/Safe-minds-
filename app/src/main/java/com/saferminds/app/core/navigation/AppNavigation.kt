package com.saferminds.app.core.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.navArgument
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import android.net.Uri
import com.saferminds.app.SaferMindsApplication
import com.saferminds.app.core.AppViewModelFactory
import com.saferminds.app.core.StartDestination
import com.saferminds.app.core.StartupViewModel
import com.saferminds.app.feature.dashboard.DashboardScreen
import com.saferminds.app.feature.dashboard.DashboardDestination
import com.saferminds.app.feature.dashboard.DashboardEvent
import com.saferminds.app.feature.dashboard.DashboardFeatureScreen
import com.saferminds.app.feature.dashboard.DashboardViewModel
import com.saferminds.app.feature.onboarding.OnboardingScreen
import com.saferminds.app.feature.onboarding.OnboardingViewModel

object Routes {
    const val BOOTSTRAP = "bootstrap"
    const val ONBOARDING = "onboarding"
    const val DASHBOARD = "dashboard"
    const val DASHBOARD_FEATURE = "dashboard-feature"

    fun dashboardFeature(
        destination: DashboardDestination,
        targetChatName: String? = null,
        musicQuery: String? = null
    ): String {
        val parameters = buildList {
            targetChatName?.let { add("targetName=${Uri.encode(it)}") }
            musicQuery?.let { add("musicQuery=${Uri.encode(it)}") }
        }
        val query = if (parameters.isEmpty()) "" else parameters.joinToString("&", prefix = "?")
        return "$DASHBOARD_FEATURE/${destination.name}$query"
    }
}

@Composable
fun AppNavigation(navController: NavHostController = rememberNavController()) {
    val application = LocalContext.current.applicationContext as SaferMindsApplication
    val factory = AppViewModelFactory(
        repository = application.container.repository,
        plannedEventDao = application.container.plannedEventDao,
        timetableClassDao = application.container.timetableClassDao,
        applicationContext = application,
        firebaseChatRepository = application.firebaseChatRepository
    )

    NavHost(navController = navController, startDestination = Routes.BOOTSTRAP) {
        composable(Routes.BOOTSTRAP) {
            val viewModel: StartupViewModel = viewModel(factory = factory)
            val state by viewModel.uiState.collectAsState()
            if (state.isLoading) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            } else if (state.error != null) {
                androidx.compose.foundation.layout.Column(
                    Modifier.fillMaxSize(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center
                ) {
                    Text(state.error.orEmpty())
                    Button(onClick = viewModel::retry) { Text("Retry") }
                }
            } else {
                LaunchedEffect(state.destination) {
                    val destination = when (state.destination) {
                        StartDestination.Onboarding -> Routes.ONBOARDING
                        StartDestination.Dashboard -> Routes.DASHBOARD
                    }
                    navController.navigate(destination) {
                        popUpTo(Routes.BOOTSTRAP) { inclusive = true }
                        launchSingleTop = true
                    }
                }
            }
        }
        composable(Routes.ONBOARDING) {
            val viewModel: OnboardingViewModel = viewModel(factory = factory)
            OnboardingScreen(
                viewModel = viewModel,
                onFinished = {
                    navController.navigate(Routes.DASHBOARD) {
                        popUpTo(Routes.ONBOARDING) { inclusive = true }
                        launchSingleTop = true
                    }
                }
            )
        }
        composable(Routes.DASHBOARD) {
            val viewModel: DashboardViewModel = viewModel(factory = factory)
            DashboardScreen(
                viewModel = viewModel,
                chatRepository = application.firebaseChatRepository,
                onOpenDestination = { destination ->
                    navController.navigate(Routes.dashboardFeature(destination))
                }
            )
        }
        composable(
            route = "${Routes.DASHBOARD_FEATURE}/{destination}?targetName={targetName}&musicQuery={musicQuery}",
            arguments = listOf(
                navArgument("destination") { type = NavType.StringType },
                navArgument("targetName") { type = NavType.StringType; nullable = true; defaultValue = null },
                navArgument("musicQuery") { type = NavType.StringType; nullable = true; defaultValue = null }
            )
        ) { entry ->
            val destination = DashboardDestination.valueOf(
                requireNotNull(entry.arguments?.getString("destination"))
            )
            val dashboardEntry = remember(navController) {
                navController.getBackStackEntry(Routes.DASHBOARD)
            }
            val viewModel: DashboardViewModel = viewModel(
                viewModelStoreOwner = dashboardEntry,
                factory = factory
            )
            val state by viewModel.uiState.collectAsState()
            DashboardFeatureScreen(
                destination = destination,
                checkIns = state.recentCheckIns,
                unreadNotifications = state.unreadNotifications,
                messageMonitoring = state.messageMonitoring,
                checkInSaving = state.isSavingCheckIn,
                checkInError = state.error,
                initialMood = state.selectedMood,
                plannedEvents = state.plannedEvents,
                timetableClasses = state.timetableClasses,
                isSavingRoutineEvent = state.isSavingRoutineEvent,
                displayName = state.displayName,
                targetChatName = entry.arguments?.getString("targetName"),
                initialMusicQuery = entry.arguments?.getString("musicQuery"),
                onBack = { navController.popBackStack() },
                onOpenDestination = { next ->
                    navController.navigate(Routes.dashboardFeature(next))
                },
                onOpenChatByName = { name ->
                    navController.navigate(Routes.dashboardFeature(DashboardDestination.ChatRooms, targetChatName = name))
                },
                onPlayMusic = { query ->
                    navController.navigate(Routes.dashboardFeature(DashboardDestination.MusicPlayer, musicQuery = query))
                },
                onCompleteWellbeingCheckIn = { mood, score, safetyConcern ->
                    viewModel.onEvent(
                        DashboardEvent.CompleteWellbeingCheckIn(mood, score, safetyConcern)
                    )
                },
                onRefreshNotificationAccess = {
                    com.saferminds.app.data.monitoring.MessageMonitoringStore
                        .refreshNotificationAccess(application)
                },
                onNotificationsRead = {
                    viewModel.onEvent(DashboardEvent.MarkNotificationsRead)
                },
                onAddPlannedEvent = viewModel::addPlannedEvent,
                onDeletePlannedEvent = viewModel::deletePlannedEvent,
                onImportTimetableClasses = viewModel::importTimetableClasses,
                onDeleteTimetableClass = viewModel::deleteTimetableClass,
                chatRepository = application.firebaseChatRepository,
                peerPalRepository = application.firebasePeerPalRepository,
                onSignOut = { token ->
                    application.firebaseChatRepository.unregisterPushToken(token)
                    application.firebaseChatRepository.signOut()
                    navController.navigate(Routes.ONBOARDING) {
                        popUpTo(Routes.DASHBOARD) { inclusive = true }
                        launchSingleTop = true
                    }
                }
            )
        }
    }
}
