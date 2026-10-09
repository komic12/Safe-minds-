package com.saferminds.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.saferminds.app.data.monitoring.MessageMonitoringStore
import com.saferminds.app.core.designsystem.LocalDarkMode
import com.saferminds.app.core.designsystem.LocalSetDarkMode
import com.saferminds.app.core.designsystem.SaferMindsTheme
import com.saferminds.app.core.navigation.AppNavigation
import androidx.core.view.WindowCompat

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val preferences = remember {
                getSharedPreferences("app_appearance", MODE_PRIVATE)
            }
            var darkMode by remember {
                mutableStateOf(preferences.getBoolean("dark_mode", false))
            }
            val setDarkMode: (Boolean) -> Unit = { enabled ->
                darkMode = enabled
                preferences.edit().putBoolean("dark_mode", enabled).apply()
            }
            SideEffect {
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = !darkMode
                    isAppearanceLightNavigationBars = !darkMode
                }
            }
            CompositionLocalProvider(
                LocalDarkMode provides darkMode,
                LocalSetDarkMode provides setDarkMode
            ) {
                SaferMindsTheme(darkTheme = darkMode) {
                    AppNavigation()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        MessageMonitoringStore.refreshNotificationAccess(this)
    }
}
