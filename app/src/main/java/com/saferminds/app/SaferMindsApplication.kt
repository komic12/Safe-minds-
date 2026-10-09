package com.saferminds.app

import android.app.Application
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.appcheck.FirebaseAppCheck
import com.saferminds.app.core.AppContainer
import com.saferminds.app.data.remote.FirebaseChatRepository
import com.saferminds.app.data.remote.FirebasePeerPalRepository
import com.saferminds.app.data.monitoring.MessageMonitoringStore

class SaferMindsApplication : Application() {
    lateinit var container: AppContainer
        private set
    lateinit var firebaseChatRepository: FirebaseChatRepository
        private set
    lateinit var firebasePeerPalRepository: FirebasePeerPalRepository
        private set

    override fun onCreate() {
        super.onCreate()
        MessageMonitoringStore.initialize(this)
        container = AppContainer(this)
        val firebaseApp = firebaseOptionsOrNull()?.let { options ->
            FirebaseApp.initializeApp(this, options)
        }
        firebaseApp?.let { app ->
            val appCheck = FirebaseAppCheck.getInstance(app)
            AppCheckProviderInstaller.install(appCheck)
        }
        firebaseChatRepository = FirebaseChatRepository(firebaseApp)
        firebasePeerPalRepository = FirebasePeerPalRepository(firebaseApp)
    }

    private fun firebaseOptionsOrNull(): FirebaseOptions? {
        val apiKey = BuildConfig.FIREBASE_API_KEY
        val applicationId = BuildConfig.FIREBASE_APPLICATION_ID
        val projectId = BuildConfig.FIREBASE_PROJECT_ID
        val projectNumber = BuildConfig.FIREBASE_PROJECT_NUMBER
        if (listOf(apiKey, applicationId, projectId, projectNumber).any(String::isBlank)) return null
        return FirebaseOptions.Builder()
            .setApiKey(apiKey)
            .setApplicationId(applicationId)
            .setProjectId(projectId)
            .setGcmSenderId(projectNumber)
            .build()
    }
}
