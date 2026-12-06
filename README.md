# Safer Minds — Website and Android application

This repository contains the vanilla-JavaScript Safer Minds website and its
Jetpack Compose Android application.

## Website backend migration

The vanilla-JavaScript website backend uses Node.js 24, Express, Mongoose,
and MongoDB. The Android app remains on its existing Firebase backend;
website and Android accounts and conversations are separate. MongoDB Atlas
must be provisioned separately from the Render web service.

### Local development

From PowerShell in the repository:

```powershell
cd C:\Users\HP\Desktop\Safe-minds-
npm ci
npm test
```

The automated API tests use Mongoose with a temporary in-memory MongoDB replica set and do
not require a production database. The first test run downloads a local
MongoDB test binary. To run the website server, install MongoDB locally or
use a MongoDB Atlas connection URI, copy `.env.example` to `.env` only if you
do not already have an `.env`, and set `MONGODB_URI`, a random `JWT_SECRET`
of at least 32 characters, and working SMTP settings. Email verification and
password reset cannot be completed without an SMTP provider.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run db:migrate
npm start
```

`npm run db:migrate` creates the MongoDB collections and indexes for the
current Mongoose models. It does not import Firebase records.

`npm start` builds the local Socket.IO browser module and serves the website
and API at `http://localhost:3000`. If you use VS Code Live Server instead,
run `npm run build:site` first and open its `http://localhost:5500` page; the
frontend connects to the API on port 3000. The approved local origins are
already listed in `.env.example`.

Once MongoDB and SMTP are configured, test manually by registering with an
email inbox you control, following the verification link, signing in, and
requesting/completing a password reset. The verified `komic102@gmail.com`
account can perform the one-time first-admin bootstrap. From the admin
dashboard, assign a verified account the counsellor role, then sign in as
that account to check counsellor access. Use member search to send an
invitation, accept it from the recipient account, exchange chat messages,
check typing presence in two browsers, sign out, and check the dashboards at
mobile width. Those SMTP-backed/browser flows still require manual verification.

Do not run `npm run db:migrate` against a live database until its contents,
backup and import plan have been reviewed. The migration command only creates
the new schema; it does not copy Firebase records.

### Render preparation

[`render.yaml`](render.yaml) defines a Node 24.19.0 web service with
`npm ci`, `npm start`, and `/api/health`; it does not provision a database.
The Express service serves site pages at clean paths such as `/about` and
permanently redirects their legacy `.html` URLs while keeping static assets
available at their existing paths.
Create a MongoDB Atlas cluster separately, set its `MONGODB_URI` as a secret
on Render, set `MONGODB_DB_NAME`, `PUBLIC_APP_URL`, `CORS_ORIGINS`, and SMTP
environment values, then run `npm run db:migrate` against that database.
The health check remains unavailable until the database is connected. No
deployment, DNS change or production data operation was performed.

### SafeSocial: first Safe Minds 2.0 feature slice

The verified-member SafeSocial feed is implemented as a tested vertical slice:

- Text posts with cursor pagination, owner-only editing and soft deletion.
- Comments and one-level replies, with comment ownership checks.
- Encouraging reactions; a member may keep one reaction per post and toggle it off.
- Sharing links to an individual post.
- Private reports for posts/comments; administrators can review, hide, remove,
  restore moderated content, and resolve or reject reports. Moderation actions
  are recorded separately from private conversations and wellbeing data.
- In-app notifications for comments/reactions and authenticated live feed
  refreshes through the existing Socket.IO service.

The feature uses the existing cookie/JWT session, CSRF, email-verification,
Mongoose, notification and Socket.IO infrastructure. Its API routes are:

- `GET|POST /api/community/posts`; `GET|PATCH|DELETE /api/community/posts/:postId`
- `GET|POST /api/community/posts/:postId/comments`
- `DELETE /api/community/comments/:commentId`
- `POST /api/community/posts/:postId/reactions` (posting the selected reaction
  again removes it)
- `POST /api/community/reports`
- `GET /api/admin/community/reports?status=pending|under_review|resolved|rejected|all`
- `PATCH /api/admin/community/reports/:reportId` with a review status,
  optional `contentAction` (`keep`, `hide`, `remove`, `restore`), and an audit note

Authenticated Socket.IO clients join the `community:feed` room on connection;
the server emits `community:changed` after a committed public feed change.

This is not the complete Safe Minds 2.0 scope. Image upload/storage, relevance
sorting, profile pages/links, nested discussion spaces, public chatrooms,
events, challenges, mentorship, skill exchange, volunteering, study groups,
polls, blocking/muting, notification preferences, and voice rooms remain
unimplemented. Image and voice features require selecting and configuring
external services; no fake upload or voice controls are presented.

### Platform-wide search

Search is connected to the website's real authenticated MongoDB data:

- The global search on the student, counsellor, admin and SafeSocial pages
  returns categorized results for verified members and published SafeSocial
  text posts. It is debounced, supports category filters, clear/loading/error
  states and incremental results.
- Discover People searches verified members by display-name prefix and supports
  debouncing, clear, empty/error states and pagination.
- The Messages area searches only the signed-in member's own conversation list
  by the other participant's name. It never searches or returns private message
  bodies.
- SafeSocial searches published post text and matching member display names;
  results are paginated and hidden/removed posts are excluded.
- Search terms are not saved as recent searches because queries may contain
  sensitive wellbeing information.

API endpoints:

- `GET /api/search?q=...&page=1&limit=5` — global people and public-post results.
- `GET /api/users/search?name=...&page=1&limit=20` — Discover People results.
- `GET /api/community/search?q=...&page=1&limit=10` — SafeSocial post/member results.
- `GET /api/conversations/search?q=...&page=1&limit=20` — only the caller's
  conversations, matched against the other participant's display name.

Search requires a signed-in, email-verified member, validates terms and limits,
and is rate limited. Member results omit email and account details. Global
search does not query conversations, messages, private journals or private
wellbeing records. MongoDB uses the existing display-name index and a text
index on SafeSocial post bodies; `npm run db:migrate` must create the new text
index before deployment.

This repository does not yet have persistent models/routes for usernames,
interests/skills, Open Chats, Support Circles, events, challenges, mentoring,
volunteering, study groups or Resource Centre materials. Those categories are
therefore not shown as empty/mock search results. Search covers only existing
implemented data and does not search SafeSocial comments or topics (neither
has a dedicated searchable field). Add those modules and their privacy rules
before extending global search to them.

### Migration status and data compatibility

- Implemented in code: Express API, Mongoose models and indexes, health endpoint,
  cookie/JWT authentication, bcrypt password hashing, email verification and
  password reset, role checks and audit, first-admin bootstrap, website profile
  search, invitations, conversations, messages, typing indicators, and the
  SafeSocial slice above.
- Atlas connectivity and the original model/index setup were verified using
  supplied local credentials. The new SafeSocial models have only been tested
  against the isolated in-memory replica set; their Atlas migration and all
  SMTP/browser production flows remain unverified. No deployment was performed.
- Not migrated: existing Firebase website accounts, invitations or chat
  history. Firebase passwords are not bcrypt hashes and cannot be copied as
  usable passwords. A data export/import and password-reset plan requires
  explicit review before any production data is read or changed.
- The moderation interface currently covers only SafeSocial post/comment
  reports; broader user, room, event, and cross-platform moderation is not
  implemented. The Android app and its Firebase configuration remain untouched.

## GitHub Pages and Android download

GitHub Actions builds a debug APK from the `main` branch and publishes it as
an Android download on GitHub Pages. This is a test build, not a Play Store
release. GitHub Pages cannot host the MongoDB-backed website API; use the
manual Render setup described above after provisioning and reviewing the
database.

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
