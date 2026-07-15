// desktop-usage.js — read the Claude desktop app's OAuth token as a fallback
// credential source (Windows only), so the widget works when the user is logged
// in via the Claude desktop app instead of Claude Code.
//
// The desktop app stores its token in config.json under `oauth:tokenCacheV2`
// (older: `oauth:tokenCache`), encrypted with Chromium os_crypt / Electron
// safeStorage: an AES-256 key sits in `Local State` -> os_crypt.encrypted_key
// (DPAPI-protected for the current user), and each value is
//   "v10" + 12-byte nonce + ciphertext + 16-byte GCM tag.
//
// We DPAPI-unprotect the key via PowerShell (.NET ProtectedData — present on
// every Windows, no extra dependency), then AES-256-GCM decrypt in Node.
//
// readDesktopCredential() returns { o: { accessToken, refreshToken, expiresAt,
// rateLimitTier, subscriptionType } } or null. It never throws.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// Same OAuth client id Claude Code / this widget use for the usage endpoint;
// the desktop token cache contains an entry issued to it.
const USAGE_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';

// ── locate the desktop app's data folder ─────────────────────────────
function candidateDirs() {
  const dirs = [];
  const local = process.env.LOCALAPPDATA;
  const roaming = process.env.APPDATA;

  // Store (MSIX) install: %LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude
  if (local) {
    const pkgRoot = path.join(local, 'Packages');
    try {
      for (const name of fs.readdirSync(pkgRoot)) {
        if (/^Claude_/i.test(name)) {
          dirs.push(path.join(pkgRoot, name, 'LocalCache', 'Roaming', 'Claude'));
        }
      }
    } catch {
      /* no Packages dir */
    }
  }
  // Direct (Squirrel) install: %APPDATA%\Claude
  if (roaming) dirs.push(path.join(roaming, 'Claude'));

  return dirs.filter((d) => {
    try {
      return fs.existsSync(path.join(d, 'config.json')) && fs.existsSync(path.join(d, 'Local State'));
    } catch {
      return false;
    }
  });
}

// ── DPAPI-unprotect the os_crypt AES key (Windows current user) ───────
function unprotectKey(dir) {
  const localState = JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8'));
  const b64 = localState && localState.os_crypt && localState.os_crypt.encrypted_key;
  if (!b64) return null;
  let blob = Buffer.from(b64, 'base64');
  if (blob.slice(0, 5).toString('latin1') === 'DPAPI') blob = blob.slice(5);

  const ps =
    'Add-Type -AssemblyName System.Security; ' +
    "$b=[Convert]::FromBase64String('" + blob.toString('base64') + "'); " +
    "$k=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); " +
    '[Convert]::ToBase64String($k)';
  const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    windowsHide: true,
    timeout: 10000,
  })
    .toString()
    .trim();
  const key = Buffer.from(out, 'base64');
  return key.length === 32 ? key : null;
}

// ── AES-256-GCM decrypt a "v10"-prefixed os_crypt blob ───────────────
function decryptBlob(key, b64Value) {
  const blob = Buffer.from(b64Value, 'base64');
  if (blob.slice(0, 3).toString('latin1') !== 'v10') return null;
  const nonce = blob.slice(3, 15);
  const tag = blob.slice(blob.length - 16);
  const ct = blob.slice(15, blob.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

// ── pick the token entry usable against the usage endpoint ───────────
function pickEntry(cache) {
  const entries = Object.entries(cache); // [key, {token, refreshToken, ...}]
  const usable = entries.filter(
    ([, v]) => v && typeof v === 'object' && v.token
  );
  const score = (k) =>
    (k.includes('user:inference') ? 2 : 0) +
    (k.includes('api.anthropic.com') ? 1 : 0) +
    (k.includes(USAGE_CLIENT_ID) ? 4 : 0);
  usable.sort((a, b) => score(b[0]) - score(a[0]));
  return usable.length ? usable[0][1] : null;
}

function readDesktopCredential() {
  if (os.platform() !== 'win32') return null;
  for (const dir of candidateDirs()) {
    try {
      const key = unprotectKey(dir);
      if (!key) continue;
      const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
      for (const field of ['oauth:tokenCacheV2', 'oauth:tokenCache']) {
        if (!cfg[field]) continue;
        const plain = decryptBlob(key, cfg[field]);
        if (!plain) continue;
        let cache;
        try {
          cache = JSON.parse(plain);
        } catch {
          continue;
        }
        const entry = pickEntry(cache);
        if (!entry) continue;
        return {
          source: 'desktop',
          o: {
            accessToken: entry.token,
            refreshToken: entry.refreshToken,
            expiresAt: entry.expiresAt,
            rateLimitTier: entry.rateLimitTier,
            subscriptionType: entry.subscriptionType,
          },
        };
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

module.exports = { readDesktopCredential };
