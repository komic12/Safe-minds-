# Remote analysis security checklist

The Android app is configured to call only a first-party HTTPS proxy. The provider API key belongs exclusively in the proxy's server-side secret manager.

## Client controls included

- Build-time proxy URL and remote enable flag
- HTTPS-only URL validation
- EncryptedSharedPreferences backed by Android Keystore for the user access token
- Authorization header added only to the analysis request
- Idempotency key per analysis request
- Short connection/read/write/call timeouts
- No HTTP body logging interceptor
- Client-side message count and body-size bounds
- DTO keep annotations for release shrinking
- No raw message persistence in Room

## Authentication integration

After login and token refresh, the authentication layer should call:

```kotlin
(application as SaferMindsApplication)
    .container
    .accessTokenStore
    .replaceAccessToken(shortLivedAccessToken)
```

On logout, call `clearAccessToken()`. Use short-lived access tokens and refresh them through the authenticated session layer; never use an LLM provider key as the mobile access token.

## Proxy controls required

The server must validate the bearer token, confirm analysis consent, enforce per-user rate limits, validate the request schema, deduplicate `Idempotency-Key`, redact content from logs, and keep provider credentials server-side. It should use a constrained JSON-schema prompt, validate the LLM response, apply a provider timeout, and return only the allowlisted risk/confidence values and safe supportive text.

## Release build

```bash
./gradlew :app:assembleRelease \
  -PanalysisRemoteEnabled=true \
  -PanalysisProxyBaseUrl=https://api.your-campus.example/
```

Do not use an HTTP URL. The sample default is a non-routable placeholder and remote analysis is disabled unless explicitly enabled.
