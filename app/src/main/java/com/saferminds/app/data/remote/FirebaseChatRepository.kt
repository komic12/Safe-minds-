package com.saferminds.app.data.remote

import com.google.firebase.FirebaseApp
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import java.security.MessageDigest
import java.security.SecureRandom

enum class ChatRelationship(val wireValue: String, val label: String) {
    Friend("friend", "Trusted friend"),
    Counsellor("counsellor", "Counsellor")
}

data class ChatProfile(
    val uid: String,
    val displayName: String,
    val inviteCode: String,
    val counsellorVerified: Boolean,
    val email: String = ""
)

data class ChatInvitation(
    val id: String,
    val senderUid: String,
    val senderName: String,
    val relationship: ChatRelationship,
    val status: String
)

data class ChatRoom(
    val id: String,
    val otherUid: String,
    val otherName: String,
    val relationship: ChatRelationship,
    val counsellorVerified: Boolean
)

data class ChatMessage(
    val id: String,
    val senderUid: String,
    val senderName: String,
    val text: String,
    val sentAtEpochMillis: Long
)

class FirebaseChatRepository(
    private val firebaseApp: FirebaseApp?
) {
    private val auth: FirebaseAuth? = firebaseApp?.let(FirebaseAuth::getInstance)
    private val firestore: FirebaseFirestore? = firebaseApp?.let(FirebaseFirestore::getInstance)

    val isSignedIn: Boolean get() = auth?.currentUser != null
    fun currentUserId(): String? = auth?.currentUser?.uid

    suspend fun createAccount(fullName: String, email: String, password: String): ChatProfile {
        val normalizedName = fullName.trim()
        require(normalizedName.length in 2..80) { "Your name must be between 2 and 80 characters." }
        val firebaseAuth = requireAuth()
        val database = requireFirestore()
        val credential = firebaseAuth.createUserWithEmailAndPassword(email.trim(), password).await()
        val user = requireNotNull(credential.user) { "Firebase did not return the new account." }
        val code = generateInviteCode()
        val profile = mapOf(
            "uid" to user.uid,
            "displayName" to normalizedName,
            "email" to user.email.orEmpty().lowercase(),
            "inviteCode" to code,
            "counsellorVerified" to false,
            "createdAt" to FieldValue.serverTimestamp()
        )
        val directoryEntry = mapOf(
            "uid" to user.uid,
            "displayName" to normalizedName,
            "counsellorVerified" to false
        )
        val searchableEntry = mapOf(
            "uid" to user.uid,
            "displayName" to normalizedName,
            "displayNameLower" to normalizedName.lowercase(),
            "counsellorVerified" to false
        )
        try {
            database.runBatch { batch ->
                batch.set(database.collection(USERS).document(user.uid), profile)
                batch.set(database.collection(DIRECTORY).document(code), directoryEntry)
                batch.set(database.collection(MEMBER_DIRECTORY).document(user.uid), searchableEntry)
            }.await()
        } catch (error: Exception) {
            try {
                user.delete().await()
            } catch (cleanupError: Exception) {
                error.addSuppressed(cleanupError)
            }
            throw error
        }
        return ChatProfile(user.uid, normalizedName, code, false, user.email.orEmpty().lowercase())
    }

    suspend fun signIn(email: String, password: String): ChatProfile {
        val credential = requireAuth().signInWithEmailAndPassword(email.trim(), password).await()
        val user = requireNotNull(credential.user) { "Firebase did not return the signed-in account." }
        return getProfile(user.uid)
    }

    suspend fun currentProfile(): ChatProfile? {
        val uid = auth?.currentUser?.uid ?: return null
        return getProfile(uid)
    }

    suspend fun getProfile(uid: String): ChatProfile {
        val document = requireFirestore().collection(USERS).document(uid).get().await()
        if (!document.exists()) throw IllegalStateException("Your account profile is missing. Contact Safer Minds support.")
        val profile = ChatProfile(
            uid = uid,
            displayName = document.getString("displayName").orEmpty(),
            inviteCode = document.getString("inviteCode").orEmpty(),
            counsellorVerified = document.getBoolean("counsellorVerified") == true,
            email = document.getString("email").orEmpty().lowercase()
        )
        syncMemberDirectory(profile)
        return profile
    }

    private suspend fun syncMemberDirectory(profile: ChatProfile) {
        val memberReference = requireFirestore()
            .collection(MEMBER_DIRECTORY)
            .document(profile.uid)
        val existing = memberReference.get().await()
        if (!existing.exists()) {
            memberReference.set(
                mapOf(
                    "uid" to profile.uid,
                    "displayName" to profile.displayName,
                    "displayNameLower" to profile.displayName.lowercase(),
                    "counsellorVerified" to profile.counsellorVerified
                )
            ).await()
            return
        }

        val updates = buildMap<String, Any> {
            if (existing.getString("displayName") != profile.displayName) {
                put("displayName", profile.displayName)
            }
            if (existing.getString("displayNameLower") != profile.displayName.lowercase()) {
                put("displayNameLower", profile.displayName.lowercase())
            }
        }
        if (updates.isNotEmpty()) memberReference.update(updates).await()
    }

    suspend fun updateDisplayName(displayName: String): ChatProfile {
        val normalizedName = displayName.trim()
        require(normalizedName.length in 2..80) { "Your name must be between 2 and 80 characters." }
        val profile = requireCurrentProfile()
        val database = requireFirestore()
        val updatedDirectoryEntry = mapOf(
            "displayName" to normalizedName,
            "displayNameLower" to normalizedName.lowercase()
        )
        database.runBatch { batch ->
            batch.update(database.collection(USERS).document(profile.uid), "displayName", normalizedName)
            batch.update(
                database.collection(DIRECTORY).document(profile.inviteCode),
                "displayName",
                normalizedName
            )
            batch.update(
                database.collection(MEMBER_DIRECTORY).document(profile.uid),
                updatedDirectoryEntry
            )
        }.await()
        return profile.copy(displayName = normalizedName)
    }

    suspend fun searchMembers(displayName: String): List<ChatProfile> {
        val search = displayName.trim().lowercase()
        if (search.length < 2) return emptyList()
        val uid = requireCurrentUid()
        return requireFirestore().collection(MEMBER_DIRECTORY)
            .orderBy("displayNameLower")
            .startAt(search)
            .endAt("$search\uf8ff")
            .limit(20)
            .get().await().documents.mapNotNull { document ->
            val memberUid = document.getString("uid") ?: return@mapNotNull null
            val verified = document.getBoolean("counsellorVerified") == true
            if (memberUid == uid) return@mapNotNull null
            ChatProfile(
                uid = memberUid,
                displayName = document.getString("displayName").orEmpty(),
                inviteCode = "",
                counsellorVerified = verified
            )
        }
    }

    suspend fun findByInviteCode(inviteCode: String): ChatProfile? {
        val code = inviteCode.trim().uppercase()
        if (!code.matches(Regex("[A-Z2-9]{10}"))) return null
        val document = requireFirestore().collection(DIRECTORY).document(code).get().await()
        if (!document.exists()) return null
        return ChatProfile(
            uid = document.getString("uid").orEmpty(),
            displayName = document.getString("displayName").orEmpty(),
            inviteCode = code,
            counsellorVerified = document.getBoolean("counsellorVerified") == true
        )
    }

    suspend fun sendInvitation(targetUid: String) {
        val current = requireCurrentProfile()
        require(targetUid != current.uid) { "You can't invite yourself." }
        val target = requireFirestore().collection(MEMBER_DIRECTORY).document(targetUid).get().await()
        require(target.exists()) { "This member's account is no longer available." }
        requireFirestore().collection(INVITATIONS).add(
            mapOf(
                "fromUid" to current.uid,
                "fromName" to current.displayName,
                "fromCounsellorVerified" to current.counsellorVerified,
                "toUid" to targetUid,
                "relationship" to ChatRelationship.Friend.wireValue,
                "status" to "pending",
                "createdAt" to FieldValue.serverTimestamp()
            )
        ).await()
    }

    suspend fun acceptInvitation(invitationId: String) {
        val database = requireFirestore()
        val current = requireCurrentProfile()
        val invitationReference = database.collection(INVITATIONS).document(invitationId)
        val roomReference = database.collection(ROOMS).document()
        database.runTransaction { transaction ->
            val invitation = transaction.get(invitationReference)
            check(invitation.getString("toUid") == current.uid) { "This invitation is for another account." }
            check(invitation.getString("status") == "pending") { "This invitation is no longer pending." }
            val senderUid = invitation.getString("fromUid")
                ?: error("The invitation is missing its sender.")
            val senderName = invitation.getString("fromName").orEmpty()
            val relationship = invitation.getString("relationship")
                ?: error("The invitation is missing its relationship.")
            val recipientReference = database.collection(USERS).document(current.uid)
            val recipient = transaction.get(recipientReference)
            check(recipient.exists()) { "Your account profile is missing." }
            transaction.set(
                roomReference,
                mapOf(
                    "invitationId" to invitationId,
                    "participants" to listOf(senderUid, current.uid),
                    "participantNames" to mapOf(
                        senderUid to senderName,
                        current.uid to current.displayName
                    ),
                    "participantCounsellorStatus" to mapOf(
                        senderUid to (invitation.getBoolean("fromCounsellorVerified") == true),
                        current.uid to (recipient.getBoolean("counsellorVerified") == true)
                    ),
                    "relationship" to relationship,
                    "createdAt" to FieldValue.serverTimestamp()
                )
            )
            transaction.update(
                invitationReference,
                mapOf(
                    "status" to "accepted",
                    "roomId" to roomReference.id,
                    "acceptedAt" to FieldValue.serverTimestamp()
                )
            )
            roomReference.id
        }.await()
    }

    suspend fun declineInvitation(invitationId: String) {
        val currentUid = requireCurrentUid()
        val database = requireFirestore()
        val reference = database.collection(INVITATIONS).document(invitationId)
        database.runTransaction { transaction ->
            val invitation = transaction.get(reference)
            check(invitation.getString("toUid") == currentUid) { "This invitation is for another account." }
            check(invitation.getString("status") == "pending") { "This invitation is no longer pending." }
            transaction.update(reference, "status", "declined")
        }.await()
    }

    fun observeInvitations(incoming: Boolean): Flow<List<ChatInvitation>> = callbackFlow {
        val uid = requireCurrentUid()
        val field = if (incoming) "toUid" else "fromUid"
        val registration = requireFirestore().collection(INVITATIONS)
            .whereEqualTo(field, uid)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                } else {
                    trySend(
                        snapshot?.documents.orEmpty().mapNotNull { document ->
                            val relationship = relationshipFrom(document.getString("relationship")) ?: return@mapNotNull null
                            ChatInvitation(
                                id = document.id,
                                senderUid = document.getString("fromUid").orEmpty(),
                                senderName = document.getString("fromName").orEmpty(),
                                relationship = relationship,
                                status = document.getString("status").orEmpty()
                            )
                        }.sortedByDescending { it.id }
                    )
                }
            }
        awaitClose { registration.remove() }
    }

    fun observeRooms(): Flow<List<ChatRoom>> = callbackFlow {
        val uid = requireCurrentUid()
        val registration = requireFirestore().collection(ROOMS)
            .whereArrayContains("participants", uid)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                } else {
                    trySend(
                        snapshot?.documents.orEmpty().mapNotNull { document ->
                            val participants = document.get("participants") as? List<*> ?: return@mapNotNull null
                            val otherUid = participants.filterIsInstance<String>().firstOrNull { it != uid }
                                ?: return@mapNotNull null
                            val relationship = relationshipFrom(document.getString("relationship")) ?: return@mapNotNull null
                            val names = document.get("participantNames") as? Map<*, *>
                            val counsellorStatus = document.get("participantCounsellorStatus") as? Map<*, *>
                            ChatRoom(
                                id = document.id,
                                otherUid = otherUid,
                                otherName = names?.get(otherUid) as? String ?: "Safer Minds member",
                                relationship = relationship,
                                counsellorVerified = counsellorStatus?.get(otherUid) == true
                            )
                        }.sortedBy { it.otherName.lowercase() }
                    )
                }
            }
        awaitClose { registration.remove() }
    }

    fun observeMessages(roomId: String): Flow<List<ChatMessage>> = callbackFlow {
        val uid = requireCurrentUid()
        val roomReference = requireFirestore().collection(ROOMS).document(roomId)
        val registration = roomReference.collection(MESSAGES)
            .orderBy("createdAt", Query.Direction.ASCENDING)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                } else {
                    trySend(
                        snapshot?.documents.orEmpty().map { document ->
                            ChatMessage(
                                id = document.id,
                                senderUid = document.getString("senderUid").orEmpty(),
                                senderName = document.getString("senderName").orEmpty(),
                                text = document.getString("text").orEmpty(),
                                sentAtEpochMillis = document.getTimestamp("createdAt")?.toDate()?.time ?: 0L
                            )
                        }
                    )
                }
            }
        awaitClose { registration.remove() }
    }

    fun observeTyping(roomId: String, memberUid: String): Flow<Boolean> = callbackFlow {
        var expirationJob: Job? = null
        val registration = requireFirestore()
            .collection(ROOMS)
            .document(roomId)
            .collection(TYPING_USERS)
            .document(memberUid)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                    return@addSnapshotListener
                }
                expirationJob?.cancel()
                val isTyping = snapshot?.getBoolean("isTyping") == true
                if (!isTyping) {
                    trySend(false)
                    return@addSnapshotListener
                }
                val updatedAt = snapshot.getTimestamp("updatedAt") ?: Timestamp.now()
                val remainingMillis =
                    (updatedAt.toDate().time + TYPING_EXPIRY_MILLIS - System.currentTimeMillis())
                        .coerceAtLeast(0L)
                trySend(remainingMillis > 0L)
                if (remainingMillis > 0L) {
                    expirationJob = launch {
                        delay(remainingMillis)
                        trySend(false)
                    }
                }
            }
        awaitClose {
            expirationJob?.cancel()
            registration.remove()
        }
    }

    suspend fun setTyping(roomId: String, isTyping: Boolean) {
        val uid = requireCurrentUid()
        val reference = requireFirestore()
            .collection(ROOMS)
            .document(roomId)
            .collection(TYPING_USERS)
            .document(uid)
        if (isTyping) {
            reference.set(
                mapOf(
                    "isTyping" to true,
                    "updatedAt" to FieldValue.serverTimestamp()
                )
            ).await()
        } else {
            reference.delete().await()
        }
    }

    suspend fun registerPushToken(token: String) {
        ChatPushTokenStore.register(firebaseApp, requireCurrentUid(), token).await()
    }

    suspend fun unregisterPushToken(token: String) {
        ChatPushTokenStore.delete(firebaseApp, requireCurrentUid(), token).await()
    }

    suspend fun sendMessage(roomId: String, text: String) {
        val message = text.trim()
        require(message.isNotEmpty()) { "Write a message before sending." }
        require(message.length <= MAX_MESSAGE_LENGTH) { "Messages must be $MAX_MESSAGE_LENGTH characters or fewer." }
        val profile = requireCurrentProfile()
        requireFirestore().collection(ROOMS).document(roomId).collection(MESSAGES).add(
            mapOf(
                "senderUid" to profile.uid,
                "senderName" to profile.displayName,
                "text" to message,
                "createdAt" to FieldValue.serverTimestamp()
            )
        ).await()
    }

    fun signOut() {
        requireAuth().signOut()
    }

    private suspend fun requireCurrentProfile(): ChatProfile =
        getProfile(requireCurrentUid())

    private fun requireCurrentUid(): String =
        auth?.currentUser?.uid ?: throw IllegalStateException("Sign in again to use community chat.")

    private fun requireAuth(): FirebaseAuth =
        auth ?: throw firebaseConfigurationError()

    private fun requireFirestore(): FirebaseFirestore =
        firestore ?: throw firebaseConfigurationError()

    private fun firebaseConfigurationError() = IllegalStateException(
        "Community chat requires Firebase. Configure firebaseApiKey, firebaseApplicationId, firebaseProjectId, and firebaseProjectNumber in your private Gradle properties."
    )

    private fun relationshipFrom(value: String?): ChatRelationship? =
        ChatRelationship.entries.firstOrNull { it.wireValue == value }

    private fun generateInviteCode(): String {
        val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val random = SecureRandom()
        return buildString(10) {
            repeat(10) { append(alphabet[random.nextInt(alphabet.length)]) }
        }
    }

    private companion object {
        const val USERS = "users"
        const val DIRECTORY = "inviteDirectory"
        const val MEMBER_DIRECTORY = "memberDirectory"
        const val INVITATIONS = "chatInvitations"
        const val ROOMS = "chatRooms"
        const val MESSAGES = "messages"
        const val TYPING_USERS = "typingUsers"
        const val TYPING_EXPIRY_MILLIS = 10_000L
        const val MAX_MESSAGE_LENGTH = 2_000
    }
}

object ChatPushTokenStore {
    fun register(firebaseApp: FirebaseApp?, uid: String, token: String) =
        tokenReference(firebaseApp, uid, token).set(
            mapOf(
                "token" to token,
                "updatedAt" to FieldValue.serverTimestamp()
            )
        )

    fun delete(firebaseApp: FirebaseApp?, uid: String, token: String) =
        tokenReference(firebaseApp, uid, token).delete()

    private fun tokenReference(firebaseApp: FirebaseApp?, uid: String, token: String) =
        requireNotNull(firebaseApp) {
            "Community chat requires Firebase configuration."
        }.let(FirebaseFirestore::getInstance)
            .collection("users")
            .document(uid)
            .collection("chatPushTokens")
            .document(MessageDigest.getInstance("SHA-256")
                .digest(token.toByteArray())
                .joinToString("") { byte -> "%02x".format(byte) })
}
