# AI for Safer Minds — Compose onboarding and dashboard

A self-contained Jetpack Compose starter implementing the onboarding flow and dashboard from the reference UI.

## GitHub Pages and Android download

The public landing page is deployed from [`site/`](site/) to
https://komic12.github.io/Safe-minds-/. GitHub Actions builds a debug APK from
the `main` branch and publishes it as the page's Android download. This is a
test build, not a Play Store release.

To enable Firebase-backed sign-in, chat, and AI features in the published APK,
add these repository Actions secrets under **Settings → Secrets and variables
→ Actions**: `FIREBASE_API_KEY`, `FIREBASE_APPLICATION_ID`,
`FIREBASE_PROJECT_ID`, and `FIREBASE_PROJECT_NUMBER`. If they are not set, the
app still builds, but Firebase features are unavailable.

## Included

- Material 3 theme with navy/cyan/aqua visual system
- Persistent light/dark appearance switch on the profile tab
- Welcome screen
- Registration screen with validation
- Privacy and consent screen
- Mobile campus-wellness dashboard based on the supplied reference, including mood selection, a daily check-in, and a wellbeing summary
- Room-backed check-in history and dashboard navigation
- Guided daily check-in with mood, selectable emotions, possible causes, and a supportive close; only mood and aggregate/safety indicators are stored
- Local event planner with dated reminders, reboot restoration, optional precise-alarm access, and audible alarm playback for a song selected in Play Music
- Daily morning alarm that reads saved plans aloud, then optionally plays the selected alarm song
- Phone music player with a permission-gated library, genre filters, editable playlists, playback controls, and foreground playback that continues after leaving the screen
- Explicit opt-in Do Not Disturb status as an uncertain quiet/rest hint; DND is not treated as evidence of sleep
- Four guided breathing methods: equal 5-in/5-out, box breathing, 4-in/6-out, and 4-7-8
- On-device extraction of text-based PDF timetables into editable weekly class reminders, delivered 30 minutes before class with course and venue details
- Functional dashboard destinations for breathing exercises, recommendations, resources, peer support, counselling guidance, trusted people, emergency dialing, notifications, and privacy
- Firebase account sign-in, searchable member directory, consent-based invitations, and one-to-one chat rooms with typing presence, unread badges, and Firebase Cloud Messaging integration
- AI Peer Pal one-on-one text chat in the counselling flow, with streamed Gemini replies
- `OnboardingViewModel` and `DashboardViewModel`
- Room database with profile, privacy consent, check-in, planned-event, and timetable data
- DAO interfaces, repository contract, Room repository implementation, and application container
- Returning-user startup gate that skips onboarding when local setup is complete
- Compose Navigation between onboarding and dashboard

## Open in Android Studio

1. Open this folder: `/home/ubuntu/safer-minds-compose`
2. Allow Gradle to sync.
3. Run the `app` configuration on an Android emulator or device.

The project uses Kotlin 2.0.21, Compose BOM 2024.10.01, compile/target SDK 36, minimum SDK 26, and is version 1.4 (version code 5).

## Main source files

- `app/src/main/java/com/saferminds/app/MainActivity.kt`
- `app/src/main/java/com/saferminds/app/core/designsystem/Theme.kt`
- `app/src/main/java/com/saferminds/app/core/navigation/AppNavigation.kt`
- `app/src/main/java/com/saferminds/app/feature/onboarding/OnboardingScreen.kt`
- `app/src/main/java/com/saferminds/app/feature/onboarding/OnboardingViewModel.kt`
- `app/src/main/java/com/saferminds/app/feature/dashboard/DashboardScreen.kt`
- `app/src/main/java/com/saferminds/app/feature/dashboard/DashboardViewModel.kt`

## Production follow-up

The local wellbeing ViewModels use Room-backed repository dependencies. Passwords are handled by Firebase Authentication and are not stored in Room. Community chat requires Firebase configuration, deployed Firestore security rules, and the chat-notification Cloud Function; see [`firebase-chat-setup.md`](firebase-chat-setup.md). Chat members are treated equally; the app does not assign or verify counsellor roles in community chat.

Counselling can prepare an appointment-request email or open a user-entered therapist number in the dialer; users review and send/place calls themselves. Contact details are stored locally only when explicitly saved. The Peer Support information page is informational; the separate Chat rooms feature provides Firebase-backed one-to-one messaging with accepted members. Users search registered members by display name, then invite them to chat; the recipient must accept before a private room opens. Older accounts are added to the searchable directory when they sign in with the updated app. Chat does not verify or label members as counsellors, so users must not treat a chat profile as proof of professional qualifications. Chat rooms show sent/received message bubbles, timestamps, a live typing indicator, and locally stored unread badges. The app shows local notifications for messages received while a chat is open. Firebase Cloud Messaging background notifications are prepared but require the Cloud Function to be deployed; that currently requires moving the Firebase project to the Blaze plan. Android notification permission is required. See [`firebase-chat-setup.md`](firebase-chat-setup.md) for the deployment status and steps. Emergency dialing opens the phone dialer only after the user enters a local number. Message-monitoring and routine notifications require Android permissions. Routine reminders use exact alarms only when the user grants Android's special access; otherwise Android's battery-friendly alarm may be delayed. The optional daily morning alarm reads the saved message and today's plans aloud, then can play the selected music-library song. Do Not Disturb is only an optional status hint; it cannot determine whether a person is sleeping.

AI Peer Pal uses Firebase AI Logic with the Gemini Developer API for live text replies. Conversation transcripts are saved locally on the device, separately for each signed-in account; prompts are also sent to Google for processing. Peer Pal is text-only, is not a counsellor, and does not provide emergency monitoring. The app routes typed urgent crisis phrases to a local response, but that phrase check is not comprehensive. The separate community rooms are Firebase-backed and share messages with accepted room members.

Study Support can extract a text-based PDF timetable on-device. The student reviews and can edit weekday, time, course, and venue for each class before saving; imported classes repeat weekly and produce a reminder 30 minutes before class. Scanned/image-only PDFs are not OCR-processed. Notification permission is required for reminder alerts, while Android exact-alarm access may be needed to prevent reminder delays.

Incoming message notification scanning is handled by Android's bound notification-listener service after the user enables access in Android Settings. The Message monitoring screen opens the Safer Minds listener settings when Android supports it. It runs while the app UI is closed, checks only message notification previews that Android exposes, and does not read the SMS inbox. Android may disconnect and rebind listener services; Safer Minds requests rebinding after a disconnect. Scanning still requires this explicit system permission and does not cover message previews hidden by the source app. Play Music requests Android's audio-library permission for the phone music library. Android notification-channel settings may affect reminder notifications.

The Play Music screen requests Android's `READ_MEDIA_AUDIO` permission (or legacy `READ_EXTERNAL_STORAGE` on older Android versions) to scan and organize shared audio tracks on the phone. Android displays and controls this permission; the app cannot silently grant itself access. If granted, music is categorized using available genre metadata, and users can create playlists and choose which songs each playlist contains. A foreground playback service with notification controls keeps music playing after the music screen closes. Users can select a library track as their alarm song; scheduled alarms start that track through the playback service instead of using it as notification audio. Morning alarms speak a short greeting using the saved display name, then start the selected song automatically when that option is enabled.

Trusted-person names and phone numbers are saved in app-private local preferences on this device and are not uploaded to Firebase. They remain available after closing and reopening the app and can be removed from the Trusted people screen.

AI Peer Pal recognizes a small set of local commands before sending other messages to Gemini: play a song from the local library, open an existing accepted chat by member name, add a weekly class entry, or create a dated reminder. Music and chat requests stay on-device; opening a chat does not send a message. Timetable and reminder requests display their parsed details and require confirmation, and Android notification permission is required before creating reminder-bearing entries. Commands not matching the supported formats remain ordinary AI chat messages; this is not general device control.
