# Secure Message Analysis Proxy Contract

The Android app must call a first-party HTTPS proxy. It must never call OpenAI or another LLM provider directly and must never contain a provider API key.

## Endpoint

```http
POST /v1/message-analysis
Authorization: Bearer <short-lived user access token>
Idempotency-Key: <UUID>
Content-Type: application/json
```

## Request

```json
{
  "requestId": "uuid",
  "clientVersion": "android-1.0",
  "consentVersion": "2026-10-07",
  "messages": [
    {
      "id": "provider-message-id",
      "body": "approved message text",
      "receivedAtEpochMillis": 1760000000000
    }
  ]
}
```

The proxy must validate the authenticated user, confirm that message-analysis consent is active, enforce a maximum of 50 messages and 2,000 characters per message, rate-limit requests, deduplicate the idempotency key, and reject oversized or malformed payloads. It should minimize provider retention and avoid logging request bodies.

## Response

```json
{
  "riskLevel": "None",
  "confidence": "Medium",
  "detectedPatterns": ["stress or overload"],
  "summary": "We noticed a possible wellbeing pattern. A short check-in may help.",
  "analyzedMessageCount": 1
}
```

Allowed `riskLevel` values are `None`, `Mild`, `Moderate`, and `Immediate`. Allowed `confidence` values are `Low`, `Medium`, and `High`.

## Proxy-to-LLM requirements

The proxy owns the provider API key in a server-side secret manager. It should send a constrained system prompt that requires JSON-schema output, prohibits diagnosis, returns supportive non-alarming language, and escalates immediate safety concerns to human/emergency support guidance. Validate the provider response against the same allowlist before returning it to Android.

The proxy should use a server-side request ID for tracing, redact message content from logs, apply a short provider timeout, avoid automatic duplicate retries for non-idempotent provider calls, and return stable errors such as `401`, `403`, `413`, `429`, and `503`.

## Build configuration

```bash
./gradlew :app:assembleRelease \
  -PanalysisRemoteEnabled=true \
  -PanalysisProxyBaseUrl=https://api.your-campus.example/
```

The base URL must be HTTPS and end in `/`. `analysisRemoteEnabled` defaults to `false` in the sample project so the app does not accidentally call a placeholder host.
