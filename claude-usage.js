#!/usr/bin/env node
/**
 * claude-usage.js — Windows port ของ claude-usage.sh (ต้นฉบับ: PanithanNanti)
 *
 * ดึงข้อมูล usage (session / weekly / per-model) ของ Claude
 * ผ่าน OAuth token ที่ Claude Code เก็บไว้ (endpoint เดียวกับคำสั่ง /usage)
 *
 * ใช้งาน:
 *   node claude-usage.js            # แสดงผลอ่านง่ายใน terminal (ดีบั๊ก)
 *   node claude-usage.js --json     # พ่น JSON (สำหรับ widget/UI เอาไปใช้ต่อ)
 *
 * ไม่ต้องใส่อะไรเอง — อ่าน credential ที่ Claude Code เขียนไว้แล้ว (และต่ออายุให้เอง)
 * ยิงที่ api.anthropic.com/api/oauth/usage (endpoint ทางการของ Anthropic เท่านั้น
 * ไม่มีการส่งข้อมูลไปที่อื่น)
 *
 * Windows: credential ของ Claude Code อยู่ที่ %USERPROFILE%\.claude\.credentials.json
 * เป็น plaintext JSON (ยืนยันจากเอกสารทางการของ Claude Code) — ไม่ต้องพึ่ง Keychain
 * แบบ Mac เลย จึงอ่านตรงๆ ได้ง่ายกว่าฝั่ง Mac ด้วยซ้ำ
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { readDesktopCredential } = require('./desktop-usage');

const HOME = os.homedir();
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const CRED_FILE = path.join(CONFIG_DIR, '.credentials.json');
const CACHE_FILE = path.join(CONFIG_DIR, 'usage-cache.json');

// client_id เดียวกับที่ตัว Claude Code CLI ใช้ตอนขอ refresh token
const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const REFRESH_ENDPOINT = 'https://platform.claude.com/v1/oauth/token';
const USAGE_ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';

const mode = process.argv[2] === '--json' ? 'json' : 'pretty';

// ── helper: HTTPS request แบบ Promise (ไม่ต้องพึ่ง package เสริม) ──────
function request(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      u,
      { method, headers, timeout: 15000 },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => resolve({ statusCode: res.statusCode, body: raw }));
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (body) req.write(body);
    req.end();
  });
}

// ── 1) อ่าน credential blob จากไฟล์ ──────────────────────────────────
function readCredentialBlob() {
  if (!fs.existsSync(CRED_FILE)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(CRED_FILE, 'utf8'));
    const wrapped = typeof data === 'object' && data !== null && 'claudeAiOauth' in data;
    const o = wrapped ? data.claudeAiOauth : data;
    if (!o || !o.accessToken) return null;
    return { data, o, wrapped };
  } catch {
    return null;
  }
}

function writeCredentialBlob({ data, o, wrapped }) {
  try {
    const out = wrapped ? { ...data, claudeAiOauth: o } : o;
    const tmp = CRED_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, CRED_FILE);
  } catch {
    // เขียนไม่สำเร็จก็ปล่อยผ่าน (ครั้งหน้ามาต่ออายุใหม่)
  }
}

// ── 2) ต่ออายุ accessToken ด้วย refreshToken ─────────────────────────
async function refreshIfNeeded(cred, canPersist = true) {
  const { o } = cred;
  const expMs = o.expiresAt || 0;
  const nearExpiry = expMs - Date.now() < 15 * 60 * 1000; // buffer 15 นาที
  if (!nearExpiry) return cred;
  if (!o.refreshToken) return cred; // ไม่มี refresh token ก็ปล่อยผ่าน ให้ token เดิมลองยิงดู

  const body = JSON.stringify({
    grant_type: 'refresh_token',
    refresh_token: o.refreshToken,
    client_id: CLIENT_ID,
  });

  try {
    const res = await request(REFRESH_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body,
    });
    const tok = JSON.parse(res.body);
    if (!tok.access_token) return cred; // refresh ล้มเหลว → ใช้ของเดิมไปก่อน

    o.accessToken = tok.access_token;
    if (tok.refresh_token) o.refreshToken = tok.refresh_token;
    if (tok.expires_in) o.expiresAt = Date.now() + tok.expires_in * 1000;

    // เขียนกลับเฉพาะตอน refresh สำเร็จ และเฉพาะ credential ของ Claude Code
    // (ไม่เขียนทับ token store ที่เข้ารหัสของ Claude desktop)
    if (canPersist) writeCredentialBlob(cred);
    return cred;
  } catch {
    return cred; // network พัง ก็ใช้ token เดิมไปก่อน (อาจยังไม่หมดอายุจริง)
  }
}

// ── ป้าย plan (Max 20x / Max 5x / Pro / ...) ─────────────────────────
function planLabel(o) {
  const tier = (o.rateLimitTier || '').toLowerCase();
  const sub = (o.subscriptionType || '').toLowerCase();
  const map = {
    default_claude_max_20x: 'Max (20×)',
    default_claude_max_5x: 'Max (5×)',
  };
  if (map[tier]) return map[tier];
  if (tier.includes('pro') || sub === 'pro') return 'Pro';
  if (tier.includes('max') || sub === 'max') return 'Max';
  if (sub) return sub[0].toUpperCase() + sub.slice(1);
  return 'Claude';
}

// ── cache: ไว้โชว์ค่าเดิมตอนดึงสดไม่ได้ (token หมดอายุ/เน็ตล่ม) ───────
function readCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch {
    return null;
  }
}
function writeCache(obj) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    const tmp = CACHE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, CACHE_FILE);
  } catch {
    /* ignore */
  }
}
function emitStale(reason) {
  const cached = readCache();
  if (cached) {
    cached._status = 'stale';
    cached._error = reason;
    return cached;
  }
  return { _status: 'error', _error: reason };
}

// ── pretty-print (โหมด debug ใน terminal) ────────────────────────────
function bar(pct, width = 24) {
  pct = Math.max(0, Math.min(100, Math.round(pct)));
  const filled = Math.floor((pct * width) / 100);
  return `[${'#'.repeat(filled)}${'·'.repeat(width - filled)}] ${pct}%`;
}
function fmtRel(iso) {
  if (!iso) return '';
  const diff = Math.max(0, (new Date(iso) - new Date()) / 1000);
  return `รีเซ็ตใน ${Math.floor(diff / 3600)}h ${Math.floor((diff % 3600) / 60)}m`;
}
function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `รีเซ็ต ${d.toLocaleDateString('th-TH')} ${d.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}
function printPretty(d, plan) {
  const rows = [];
  const limits = d.limits || [];
  if (limits.length) {
    for (const lim of limits) {
      if (lim.kind === 'session') rows.push(['Current session', lim.percent || 0, fmtRel(lim.resets_at)]);
      else if (lim.kind === 'weekly_all') rows.push(['Current week', lim.percent || 0, fmtWhen(lim.resets_at)]);
      else if (lim.kind === 'weekly_scoped') {
        const name = lim.scope?.model?.display_name || 'scoped';
        rows.push([`Weekly · ${name}`, lim.percent || 0, fmtWhen(lim.resets_at)]);
      }
    }
  } else {
    const fh = d.five_hour || {};
    const sd = d.seven_day || {};
    rows.push(['Current session', fh.utilization || 0, fmtRel(fh.resets_at)]);
    rows.push(['Current week', sd.utilization || 0, fmtWhen(sd.resets_at)]);
  }
  console.log('');
  console.log(` ✳ Claude Usage · ${plan}`);
  console.log(' ' + '─'.repeat(44));
  for (const [label, pct, sub] of rows) {
    console.log(` ${label.padEnd(16)} ${bar(pct)}`);
    if (sub) console.log(` ${''.padEnd(16)} ${sub}`);
  }
  console.log(' ' + '─'.repeat(44));
  console.log(` อัปเดต ${new Date().toLocaleString('th-TH')}`);
  console.log('');
}

// ── main ───────────────────────────────────────────────────────────
(async () => {
  // แหล่ง credential: ลอง Claude Code ก่อน (มี logic refresh + เขียนกลับ);
  // ถ้าไม่มี ค่อย fallback ไปอ่าน token ของ Claude desktop app (Windows)
  let cred = readCredentialBlob();
  let source = 'code';
  if (!cred) {
    try {
      cred = readDesktopCredential();
    } catch {
      cred = null;
    }
    source = 'desktop';
  }

  if (!cred) {
    if (mode === 'json') return console.log(JSON.stringify(emitStale('no_token')));
    console.log('❌ หา OAuth credential ของ Claude ไม่เจอ');
    console.log('   ล็อกอิน Claude Code (พิมพ์ claude) หรือเปิดแอป Claude desktop สักครั้ง แล้วรันใหม่');
    return;
  }

  // desktop token: refresh ได้แต่ห้ามเขียนกลับเข้า store ที่เข้ารหัสของแอป
  cred = await refreshIfNeeded(cred, source === 'code');
  const plan = planLabel(cred.o);

  let res;
  try {
    res = await request(USAGE_ENDPOINT, {
      headers: { Authorization: `Bearer ${cred.o.accessToken}`, 'Content-Type': 'application/json' },
    });
  } catch {
    const out = emitStale('network');
    if (mode === 'json') return console.log(JSON.stringify(out));
    console.log('📡 ต่อ API ไม่ได้ — เช็กอินเทอร์เน็ต');
    return;
  }

  if (res.statusCode !== 200 || !res.body.includes('utilization')) {
    const reason =
      res.statusCode === 401 || res.statusCode === 403
        ? 'auth'
        : res.statusCode === 429
        ? 'rate_limit'
        : `http_${res.statusCode}`;
    const out = emitStale(reason);
    if (mode === 'json') return console.log(JSON.stringify(out));
    if (reason === 'auth') console.log('❌ token หมดอายุ/ถูกปฏิเสธ — เปิด Claude Code (claude) เพื่อรีเฟรช token');
    else if (reason === 'rate_limit') console.log('⏳ โดน rate limit (429) — รออีกสักครู่แล้วลองใหม่');
    else console.log(`❌ ดึงข้อมูลไม่ได้ (HTTP ${res.statusCode})`);
    return;
  }

  const d = JSON.parse(res.body);
  d._status = 'live';
  d._plan = plan;
  d._fetched_at = new Date().toISOString();
  writeCache(d);

  if (mode === 'json') console.log(JSON.stringify(d));
  else printPretty(d, plan);
})();
