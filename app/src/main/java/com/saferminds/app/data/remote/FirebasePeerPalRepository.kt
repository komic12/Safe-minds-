package com.saferminds.app.data.remote

import com.google.firebase.FirebaseApp
import com.google.firebase.Firebase
import com.google.firebase.ai.Chat
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.content

class FirebasePeerPalRepository(
    private val firebaseApp: FirebaseApp?
) {
    fun startChat(): Chat {
        val app = firebaseApp
            ?: throw IllegalStateException("Firebase AI is not configured for this app.")
        val model = Firebase.ai(
            app = app,
            backend = GenerativeBackend.googleAI()
        ).generativeModel(
            modelName = MODEL_NAME,
            systemInstruction = content {
                text(
                    "You are AI Peer Pal, a kind and supportive wellbeing companion for students. " +
                        "You are an AI, not a human, therapist, doctor, or emergency service. " +
                        "Listen without judgement, use brief empathetic replies, ask one gentle " +
                        "question at a time, and suggest practical low-risk coping steps. Do not " +
                        "diagnose, prescribe treatment, or claim you can keep the user safe. " +
                        "For self-harm, suicide, abuse, or immediate danger, encourage the user " +
                        "to contact local emergency services and a trusted person now, and to " +
                        "open the app's emergency help. Never discourage professional help."
                )
            }
        )
        return model.startChat()
    }

    private companion object {
        const val MODEL_NAME = "gemini-3.5-flash"
    }
}
