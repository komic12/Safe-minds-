# Firebase account and chat setup

The app uses Firebase Authentication and Cloud Firestore for accounts, invitations, live one-to-one chat, typing presence, and unread state. A Firebase Cloud Function sends new-message notifications through Firebase Cloud Messaging when a recipient is away from the app.

## Current Firebase project

The Android app is configured for the Firebase project named **Safer Minds** (`safer-mindsnds`) and application ID `com.saferminds.app`. The project ID contains a typo but is permanent; do not create a replacement project or change the configured ID without intentionally migrating the app and its data.

- Email/Password authentication is enabled.
- The default Cloud Firestore database uses the Standard edition in `africa-south1` (Johannesburg), in production mode.
- The current Firestore rules and index are deployed to this project. The rules allow per-account device-token storage and per-room typing presence. Older accounts are added to the searchable member directory the next time their owner signs in with the updated app.
- The `notifyChatMessage` Cloud Function is ready in this repository but is **not deployed**: Firebase reports that `safer-mindsnds` is on the Spark plan, while Cloud Functions requires Blaze. The project owner must review the usage/pricing page, upgrade the plan if acceptable, and then deploy the function. Until then, typing presence and unread badges work, but push notifications will not be delivered while the app is closed.
- The `functions/notifyChatMessage` Cloud Function and current Firestore token/typing rules must both be deployed before typing presence and background chat notifications work. Cloud Functions deployment requires the Firebase project to use the Blaze (pay-as-you-go) plan; review current Firebase pricing and quotas before deploying.
- Firebase client configuration is stored in the developer's user-level Gradle properties, not in this repository.
- The Android API key is restricted to `com.saferminds.app` and this development build's signing certificate. Add the release signing certificate's SHA-1 fingerprint to the same key before distributing a release build.
- Firebase Console confirms the Gemini Developer API is **Enabled** for this project. Peer Pal uses the project-wide Firebase AI Logic configuration and the supported `gemini-3.5-flash` model through the Google AI (Gemini Developer API) backend. Users do not need individual Gemini API keys; all signed-in users share this app/project integration, subject to project availability, quotas, App Check, and store-signing configuration.
- The Android app still needs App Check registration, and Firebase AI Logic App Check is currently **Unenforced**. The debug build uses the debug provider; the release build uses Play Integrity. Register and test the production app with its actual store signing certificate before enabling enforcement or distributing a store build. Do not enforce App Check while production and developer providers are not ready, or valid users may be blocked.
- The app targets Android API 36. Store builds require the API-36-capable Android Gradle Plugin and SDK; the current debug build does not mean a production-signed release is ready.

## Configure a Firebase project

For this existing project, these steps are already complete. For a different project or a clean setup:

1. Create a Firebase project and register an Android app with application ID `com.saferminds.app`.
2. In Firebase Authentication, enable the Email/Password provider.
3. Create a Standard Cloud Firestore database in the intended production region and start in production mode.
4. Add these Firebase project values to your **user-level** Gradle properties file (not this repository):

   ```properties
   firebaseApiKey=your-web-api-key
   firebaseApplicationId=1:123456789:android:abcdef012345
   firebaseProjectId=your-project-id
   firebaseProjectNumber=123456789
   ```

   On Windows, the user-level file is `%USERPROFILE%\.gradle\gradle.properties`. These values configure the Android Firebase client; they are not a substitute for Firebase Authentication, Firestore security rules, or server-side authorization.

5. The current Firestore rules and indexes have already been deployed to the existing project. Cloud Functions deployment was attempted, but Firebase requires the project to be on Blaze. After the project owner reviews pricing and upgrades the plan, deploy the function from the project root:

   ```powershell
   npm --prefix functions install
   firebase deploy --only functions --project safer-mindsnds
   ```

   Cloud Functions requires the Blaze plan and can incur charges outside applicable no-cost quotas. Review Firebase pricing before enabling billing. Background message notifications depend on the deployed function and valid device tokens.
6. In Firebase Console, confirm Firebase AI Logic is configured with the Google AI (Gemini Developer API) provider and that the Gemini Developer API status is **Enabled**. For this project that status is enabled; a project owner must accept Google's API terms if prompted. The Android app still needs App Check registration, and App Check enforcement is currently **Unenforced**. The debug build uses the App Check debug provider and the release build uses Play Integrity. For local testing, register only the debug token generated on the test device under Firebase Console > App Check > Apps > Manage debug tokens. Before release, register the app with the actual store signing certificate and test Play Integrity. Verify live responses using an authenticated account. Do not share or commit debug tokens or a Gemini API key.
7. Create real test accounts on two devices/emulators. Test profile-name changes and search, send a chat invitation, accept it on the other account, then test live room messages from both devices. Send a non-sensitive prompt to Peer Pal and confirm that a streamed answer appears.

For Android API-key application restrictions, include the package name and SHA-1 signing-certificate fingerprint for every signing certificate used by the app. The development key restriction does not automatically include a future release or Play App Signing certificate.

Without these Gradle properties, the app can still build, but account registration/sign-in and chat report that Firebase must be configured.

## Store release build

The app is configured for API 36 and uses Play Integrity for release App Check. An upload keystore has been generated locally at `%USERPROFILE%\safer-minds-signing\safer-minds-upload.jks`; its password and Gradle signing values are in `%USERPROFILE%\.gradle\gradle.properties`. Both are outside this repository. The release bundle builds successfully with this key. Keep a secure, tested backup of the keystore and password; losing them can prevent future uploads signed with this upload key.

The project intentionally does not contain the signing key or passwords. If signing properties are absent, the release artifact is unsigned and cannot be uploaded. Configure Play App Signing in Play Console and register this certificate as the upload key. Keep the upload key backed up and do not rotate it casually. Samsung Seller Portal may have different signing requirements; verify its current policy before submission rather than assuming the Google Play upload key is also the final Samsung signer.

To rebuild the signed bundle and run release tests, use `gradlew.bat :app:bundleRelease :app:testReleaseUnitTest` on Windows. The upload-key fingerprint is not necessarily the certificate on an installed Play build: after enabling Play App Signing, use the **Play app-signing certificate** fingerprint for Firebase Android API-key restrictions and Firebase App Check/Play Integrity registration. Register the actual store signing certificate separately for each other store as required. Before submission, test member search against the deployed Firestore rules/indexes, verify live Firebase AI Logic on a store-signed build, and complete each store's privacy, permission, content-rating, data-safety, and testing declarations.

This codebase currently has no account-deletion flow or published privacy-policy/account-deletion URL. Those are release blockers for an app that creates accounts; implement authenticated deletion across Firebase Authentication, Firestore, local data, and associated chat records, and publish the corresponding user-facing URLs before submitting. Do not claim deletion support in a store listing until deletion is actually operational.

Declare audio-library access (`READ_MEDIA_AUDIO`), notification-listener access, exact alarms, and Do Not Disturb access accurately in each store's permission review. These are optional user-controlled capabilities; only request/enable them when the corresponding feature is used and explain their purpose in the listing and in-app disclosures. Provide real store artwork, support contact details, a privacy policy URL, Data safety answers that account for Firebase chat and Gemini prompt processing, and screenshots captured from the production build.

## Chat member roles

Community chat treats every account as a regular member. Members can search for one another and send an invitation; a private chat room is created only after the recipient accepts. The app does not collect counsellor verification requests, assign counsellor labels, or verify professional credentials. Do not represent chat users as qualified counsellors based on their account or profile.

Some old Firestore documents may still contain `counsellorVerified`, `relationship: "counsellor"`, or verification-request data. These are retained only for compatibility with existing records; the current app does not use them to assign chat roles or gate regular-member invitations. New invitations are always regular-member invitations.

## Data and release requirements

Room messages are delivered and stored in Cloud Firestore and are readable by the two room members; they are not end-to-end encrypted. Firebase processes account and chat data to provide the service. Do not invite someone without their agreement or share crisis/medical details in chat. The app does not monitor chats for emergencies. Define retention/deletion, account deletion, abuse reporting/blocking, child-safety, regional privacy, and incident-response procedures before production deployment.

Peer Pal uses Firebase AI Logic with Gemini for live replies. Conversation prompts and the active chat context are sent to Google for processing; transcripts are saved only in app-private local preferences on the device, keyed by signed-in account, and are not saved to Firestore. App data is not backed up. The app displays this processing disclosure and routes typed urgent crisis phrases to a local response rather than submitting those prompts to Gemini. That phrase check is not comprehensive crisis detection or emergency monitoring. Users should avoid entering identifying, sensitive, or emergency information and should use local emergency or qualified professional services when needed.

The Firestore rules deny directory listing, restrict profile reads to the profile owner, restrict rooms/messages to their two members, validate invitation transitions, and cap messages at 2,000 characters. Legacy verification fields remain protected against client updates but do not gate current regular-member invitations. Enable Firebase App Check and deploy suitable abuse/rate controls before public release. Review and test the rules in the Firebase Emulator Suite before deploying policy changes.
