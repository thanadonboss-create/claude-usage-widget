# Claude desktop credential fallback — Design

Date: 2026-07-15
Project: claude-usage-widget

## Goal

Make the widget show usage when logged in via **either** Claude Code **or** the
Claude desktop app (not only Claude Code).

## Findings (feasibility, verified)

- Claude desktop app is an Electron app. On Windows it stores its OAuth token in
  `config.json` under keys `oauth:tokenCacheV2` (and older `oauth:tokenCache`),
  encrypted with Chromium os_crypt / Electron safeStorage: an AES-256 key kept
  in `Local State` → `os_crypt.encrypted_key` (DPAPI-protected, `CurrentUser`),
  and each value = `v10` + 12-byte nonce + ciphertext + 16-byte GCM tag.
- Decrypted, `oauth:tokenCacheV2` is a map:
  `"<clientId>:<accountId>:https://api.anthropic.com:<scopes>" -> { token, refreshToken, expiresAt, subscriptionType, rateLimitTier }`.
- One entry uses the **same client id** as `claude-usage.js`
  (`9d1c250a-e61b-44d9-88ed-5944d1962f5e`) with `user:inference` scope on
  `api.anthropic.com` — usable directly against the `/api/oauth/usage` endpoint.
- Decryption confirmed working on the same Windows user (DPAPI unprotect via
  .NET `ProtectedData` + Node AES-256-GCM).

## Design

### New module: `desktop-usage.js`

`readDesktopCredential()` → `{ o: { accessToken, refreshToken, expiresAt,
rateLimitTier, subscriptionType } }` or `null`.

1. **Locate store** — first existing of:
   - Store (MSIX): `%LOCALAPPDATA%\Packages\<Claude_*>\LocalCache\Roaming\Claude\`
   - Direct install: `%APPDATA%\Claude\`
   Require both `config.json` and `Local State` present.
2. **Get AES key** — read `Local State` → `os_crypt.encrypted_key` (base64),
   strip 5-byte `DPAPI` prefix, DPAPI-unprotect via PowerShell
   (`[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser')`).
   PowerShell ships with every Windows; no new dependency.
3. **Decrypt** `oauth:tokenCacheV2` (fallback `oauth:tokenCache`) with
   AES-256-GCM.
4. **Pick entry** — prefer a key containing both `user:inference` and
   `api.anthropic.com`, preferring the one with client id `9d1c250a…`; else any
   entry with a `token`. Map `.token` → `accessToken`.
5. Any failure (not installed, decrypt error, no PowerShell) → return `null`
   (never throw).

Windows-only by nature (DPAPI); the whole widget is Windows-only already.

### `claude-usage.js` changes

- Source selection in `main`:
  1. `readCredentialBlob()` (Claude Code) → `source = 'code'`.
  2. else `readDesktopCredential()` → `source = 'desktop'`.
  3. else → `emitStale('no_token')` as today.
- `refreshIfNeeded(cred, canPersist)`: only `writeCredentialBlob` when
  `canPersist` (i.e. `source === 'code'`). Desktop token refresh (same
  `CLIENT_ID` + `REFRESH_ENDPOINT`) is in-memory only — never write back into the
  desktop app's encrypted store.
- `planLabel(cred.o)` unchanged (desktop entry has `rateLimitTier` /
  `subscriptionType`).

### Packaging

- Add `desktop-usage.js` to `build.files` in `package.json` so it ships in the
  installer.

## Behavior / limits (intended)

- Logged in via Code **or** desktop → Session + Weekly rows work.
- **Context window** row stays Code-only (reads Claude Code transcripts); with
  desktop-only login it shows "ไม่มีแชทที่กำลังทำงาน". Session/Weekly still work.
- Reading the user's own token from their own installed app on their own machine
  and user account — same-user DPAPI scope; not portable to other users/machines.

## Verification

- With Claude Code logged in: unchanged behaviour (Code path taken).
- Simulate desktop-only by pointing the reader at the desktop store while Code
  creds are temporarily bypassed: confirm Session/Weekly populate from the
  desktop token and the plan badge is correct.
- Rebuild installer; confirm `desktop-usage.js` is bundled.
