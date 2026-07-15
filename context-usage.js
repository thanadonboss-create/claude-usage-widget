// context-usage.js — how full is the current Claude Code chat's context window?
//
// Claude Code writes every session to ~/.claude/projects/<hash>/<id>.jsonl,
// one JSON object per line. Assistant turns carry a `message.usage` block; the
// tokens the model actually saw that turn are:
//     input_tokens + cache_read_input_tokens + cache_creation_input_tokens
// We take the most-recently-modified transcript across all projects (the chat
// you're actively using) and read its last real assistant turn.

const fs = require('fs');
const os = require('os');
const path = require('path');

const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CONFIG_DIR, 'projects');
const DEFAULT_LIMIT = 200000; // Claude Code's standard context window

function listTranscripts(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listTranscripts(p));
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

function latestTranscript() {
  let best = null;
  let bestMtime = -1;
  for (const f of listTranscripts(PROJECTS_DIR)) {
    try {
      const m = fs.statSync(f).mtimeMs;
      if (m > bestMtime) {
        bestMtime = m;
        best = { file: f, mtimeMs: m };
      }
    } catch {
      /* skip unreadable */
    }
  }
  return best;
}

// Returns { used, limit, percent, model, updated_at } or null if nothing found.
function readContextUsage() {
  try {
    const latest = latestTranscript();
    if (!latest) return null;

    const lines = fs.readFileSync(latest.file, 'utf8').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line || line.indexOf('"usage"') === -1) continue;

      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.isSidechain) continue; // skip subagent conversations — not the main chat

      const msg = o.message;
      if (!msg || msg.role !== 'assistant' || !msg.usage) continue;

      const u = msg.usage;
      const used =
        (u.input_tokens || 0) +
        (u.cache_read_input_tokens || 0) +
        (u.cache_creation_input_tokens || 0);
      if (!used) continue;

      // Auto-bump to the 1M window if the chat is clearly using it.
      const limit = used > DEFAULT_LIMIT ? 1000000 : DEFAULT_LIMIT;
      const percent = Math.min(100, (used / limit) * 100);

      return {
        used,
        limit,
        percent,
        model: msg.model || null,
        updated_at: new Date(latest.mtimeMs).toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

module.exports = { readContextUsage };
