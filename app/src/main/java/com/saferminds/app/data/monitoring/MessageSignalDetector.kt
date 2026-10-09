package com.saferminds.app.data.monitoring

import java.util.Locale

data class MessageSignal(val isFlagged: Boolean, val isUrgent: Boolean)

object MessageSignalDetector {
    private val urgentPhrases = listOf(
        "kill myself",
        "suicide",
        "suicidal",
        "end my life",
        "want to die",
        "don't want to live",
        "do not want to live",
        "hurt myself",
        "harm myself",
        "self harm",
        "self-harm"
    )

    private val distressPhrases = listOf(
        "stressed",
        "stressful",
        "overwhelmed",
        "hopeless",
        "worthless",
        "panic attack",
        "can't cope",
        "cannot cope",
        "can't go on",
        "cannot go on",
        "exhausted",
        "very anxious",
        "depressed",
        "feeling alone",
        "feel alone",
        "can't sleep",
        "cannot sleep",
        "insomnia"
    )

    private val negatedUrgentPhrases = listOf(
        "not suicidal",
        "never suicidal",
        "not want to die",
        "don't want to die",
        "do not want to die",
        "not going to hurt myself",
        "not hurt myself",
        "would never hurt myself"
    )

    fun detect(text: String): MessageSignal {
        val normalized = text.lowercase(Locale.ROOT)
            .replace(Regex("\\s+"), " ")
            .trim()
        if (normalized.isEmpty()) return MessageSignal(isFlagged = false, isUrgent = false)

        val nonNegatedText = negatedUrgentPhrases.fold(normalized) { current, phrase ->
            current.replace(phrase, " ")
        }
        val urgent = urgentPhrases.any(nonNegatedText::contains)
        val distressed = distressPhrases.any(normalized::contains)
        return MessageSignal(isFlagged = urgent || distressed, isUrgent = urgent)
    }
}
