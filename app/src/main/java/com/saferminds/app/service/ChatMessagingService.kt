package com.saferminds.app.service

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.saferminds.app.SaferMindsApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class ChatMessagingService : FirebaseMessagingService() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onMessageReceived(message: RemoteMessage) {
        val roomId = message.data["roomId"]?.takeIf(String::isNotBlank) ?: return
        val title = message.notification?.title
            ?: message.data["title"]
            ?: "New chat message"
        val body = message.notification?.body
            ?: message.data["body"]
            ?: "Open Safer Minds to read your new message."
        ChatNotifications.showMessage(this, roomId, title, body)
    }

    override fun onNewToken(token: String) {
        getSharedPreferences(TOKEN_PREFERENCES, MODE_PRIVATE)
            .edit()
            .putString(PENDING_TOKEN_KEY, token)
            .apply()

        val repository = (application as SaferMindsApplication).firebaseChatRepository
        if (!repository.isSignedIn) return
        serviceScope.launch {
            try {
                repository.registerPushToken(token)
                getSharedPreferences(TOKEN_PREFERENCES, MODE_PRIVATE)
                    .edit()
                    .remove(PENDING_TOKEN_KEY)
                    .apply()
            } catch (error: Exception) {
                Log.e(TAG, "Could not register the refreshed chat notification token.", error)
            }
        }
    }

    companion object {
        const val TOKEN_PREFERENCES = "chat_push_tokens"
        const val PENDING_TOKEN_KEY = "pending_token"
        private const val TAG = "SaferMindsPush"
    }
}
