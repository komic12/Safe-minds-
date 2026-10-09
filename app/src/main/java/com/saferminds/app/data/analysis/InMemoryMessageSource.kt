package com.saferminds.app.data.analysis

import com.saferminds.app.domain.analysis.IncomingMessage
import com.saferminds.app.domain.analysis.MessageSource
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Demo source used by the UI. In production, replace this with an explicit-consent Android
 * SMS observer or a backend event stream. Do not read messages before permission is granted.
 */
class InMemoryMessageSource : MessageSource {
    private val messages = MutableStateFlow<List<IncomingMessage>>(emptyList())

    override fun observeMessages(): Flow<List<IncomingMessage>> = messages.asStateFlow()

    fun appendForDemo(body: String) {
        val trimmed = body.trim()
        if (trimmed.isNotEmpty()) {
            messages.value = messages.value + IncomingMessage(
                id = "demo-${System.currentTimeMillis()}",
                body = trimmed
            )
        }
    }

    fun clear() {
        messages.value = emptyList()
    }
}
