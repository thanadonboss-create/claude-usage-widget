// main.js — Electron shell around widget.html
//
// Frameless, transparent, always-on-top card that floats in a screen corner.
// - Remembers its position in a JSON file under app userData.
// - Runs `node claude-usage.js --json` on demand and feeds the result to the UI.
// - Adds a system tray icon with Show / Hide / Refresh / Exit.

const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { readContextUsage } = require('./context-usage');

// ── window geometry ──────────────────────────────────────────────────
// Initial size is just a placeholder; on load we measure the card and shrink
// the window to fit it exactly (card size + the body padding that leaves room
// for its drop shadow), so there is never a scrollbar or empty margin.
// Keep these in sync with `body { padding: ... }` in widget.html.
const PAD = { top: 6, right: 18, bottom: 30, left: 18 };
let WIN_W = 372; // ~ card 336 + left/right padding; refined at runtime
let WIN_H = 240;
const EDGE_MARGIN = 16; // gap from the screen edge for the default corner

let usedDefaultPosition = false;

// Where we persist the last window position between launches.
const STATE_FILE = path.join(app.getPath('userData'), 'window-state.json');
// Where we persist user settings (card color + chosen mascot).
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
// Mascot folders. Bundled ones ship with the app (capybeats.png is the animated
// sprite; every other .png is a static image the widget bobs on its own). User
// ones live under userData so they survive app updates and users can add their
// own — via the "add mascot" button or by dropping PNGs into the folder.
const MASCOTS_DIR = path.join(__dirname, 'mascots');
const USER_MASCOTS_DIR = path.join(app.getPath('userData'), 'mascots');
// The one sprite-sheet mascot: 8 columns x 9 rows = 72 frames.
const SPRITE_MASCOTS = { 'capybeats.png': { cols: 8, rows: 9 } };

let win = null;
let tray = null;
// Display id the widget is "locked" to (set via lockDisplay). null = unlocked.
let lockedDisplayId = null;

// Tray icon: a 16x16 orange rounded square with a white star, embedded as a
// base64 PNG so there is no separate asset file to ship or lose.
const TRAY_ICON_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAuElEQVR4nJ3T3wYCQRQG8O/NIiIRERGRiOg5IrqIiOgiIqKLiB6q2mr7t91+OcusaTLHNsOPmTnnO1czgLXe+z7zgLuSXY8hsgGvbZch0vBz06GGSaTW8Vi3qZEBWh33VYs2Cfxzxm3ZpEuahNm7dzbEiwZ9TEj4ehDP6/T5GuDpwXVWo8uEzN69s+EyrdImTf+ccZ5UqJGAVkc0LlMjA7R6+hpPoxJDZH/hOCwyxM+vPAwKzMPOfABYxr8w1q9ihAAAAABJRU5ErkJggg==';

// ── position persistence ─────────────────────────────────────────────
function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function saveState() {
  if (!win) return;
  try {
    const [x, y] = win.getPosition();
    fs.writeFileSync(STATE_FILE, JSON.stringify({ x, y }));
  } catch {
    /* best effort — a lost position just means we fall back to the corner */
  }
}

// ── settings persistence (card color + mascot) ───────────────────────
function readSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...(patch || {}) };
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next));
  } catch {
    /* best effort — a lost setting just means we fall back to defaults */
  }
  return next;
}

// Read one mascot folder into entries. `toSrc(file)` yields the image URL the
// renderer uses (a relative path for bundled files, a data: URL for user files
// that live outside the app and can't be referenced relatively).
function readMascotDir(dir, origin, toSrc) {
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /\.png$/i.test(f));
  } catch {
    return out; // folder missing
  }
  for (const file of files) {
    const sprite = SPRITE_MASCOTS[file.toLowerCase()];
    const src = toSrc(file);
    if (!src) continue;
    out.push({
      id: file.replace(/\.png$/i, ''),
      file,
      kind: sprite ? 'sprite' : 'static',
      origin, // 'bundled' (ships with app) or 'user' (deletable)
      ...(sprite || {}),
      src,
    });
  }
  return out;
}

// List available mascots: the bundled set plus any the user added under
// userData/mascots. Always returns at least the capybara so the widget has a
// mascot even if every folder is missing.
function listMascots() {
  const bundled = readMascotDir(MASCOTS_DIR, 'bundled', (file) => 'mascots/' + encodeURIComponent(file));
  const user = readMascotDir(USER_MASCOTS_DIR, 'user', (file) => {
    try {
      return 'data:image/png;base64,' + fs.readFileSync(path.join(USER_MASCOTS_DIR, file)).toString('base64');
    } catch {
      return '';
    }
  });

  // Merge, de-duplicating by id (bundled wins so the capybara sprite stays).
  const byId = new Map();
  for (const m of [...bundled, ...user]) if (!byId.has(m.id)) byId.set(m.id, m);
  const all = [...byId.values()];

  if (!all.some((m) => m.kind === 'sprite')) {
    all.unshift({ id: 'capybeats', file: 'capybeats.png', kind: 'sprite', origin: 'bundled', cols: 8, rows: 9, src: 'mascots/capybeats.png' });
  } else {
    all.sort((a, b) => (a.kind === 'sprite' ? -1 : b.kind === 'sprite' ? 1 : 0));
  }
  return all;
}

// Let the user pick PNG(s) and copy them into userData/mascots. Returns the
// refreshed list plus the ids added, so the widget can select the new one.
async function addMascots() {
  const res = await dialog.showOpenDialog(win || undefined, {
    title: 'เพิ่มมาสคอต',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'รูปภาพ PNG', extensions: ['png'] }],
  });
  const added = [];
  if (!res.canceled && res.filePaths.length) {
    try {
      fs.mkdirSync(USER_MASCOTS_DIR, { recursive: true });
    } catch {
      /* best effort */
    }
    for (const src of res.filePaths) {
      try {
        const base = path.basename(src);
        fs.copyFileSync(src, path.join(USER_MASCOTS_DIR, base));
        added.push(base.replace(/\.png$/i, ''));
      } catch {
        /* skip files that can't be copied */
      }
    }
  }
  return { mascots: listMascots(), added };
}

// Delete a user-added mascot (only ever touches userData/mascots — bundled
// mascots can't be removed). Returns the refreshed list.
function deleteMascot(id) {
  try {
    for (const f of fs.readdirSync(USER_MASCOTS_DIR)) {
      if (/\.png$/i.test(f) && f.replace(/\.png$/i, '') === id) {
        fs.unlinkSync(path.join(USER_MASCOTS_DIR, f));
      }
    }
  } catch {
    /* nothing to delete */
  }
  return listMascots();
}

// Default position: top-right corner of the primary display's work area.
function defaultPosition() {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: wa.x + wa.width - WIN_W - EDGE_MARGIN,
    y: wa.y + EDGE_MARGIN,
  };
}

// Is the given top-left point visible on some display? (so we never restore
// the window off-screen after a monitor change)
function isVisibleOn(x, y) {
  return screen.getAllDisplays().some((d) => {
    const b = d.bounds;
    return x >= b.x && y >= b.y && x < b.x + b.width - 40 && y < b.y + b.height - 40;
  });
}

function initialPosition() {
  const s = readState();
  if (s && Number.isFinite(s.x) && Number.isFinite(s.y) && isVisibleOn(s.x, s.y)) {
    usedDefaultPosition = false;
    return { x: s.x, y: s.y };
  }
  usedDefaultPosition = true;
  return defaultPosition();
}

// Measure the card and resize the window to fit it exactly. Re-anchors to the
// top-right corner if we opened at the default position (so growing/shrinking
// doesn't push it off the edge).
async function fitToCard() {
  if (!win) return;
  try {
    // Measure the union of the card and the capybara (which pokes above the
    // card's top edge) so the transparent window includes the whole thing.
    const { w, h } = await win.webContents.executeJavaScript(
      "(()=>{const els=['#card','.capy'].map(s=>document.querySelector(s)).filter(Boolean);" +
        'const r=els.map(e=>e.getBoundingClientRect());' +
        'const l=Math.min(...r.map(x=>x.left)),t=Math.min(...r.map(x=>x.top));' +
        'const rt=Math.max(...r.map(x=>x.right)),b=Math.max(...r.map(x=>x.bottom));' +
        'return {w:Math.ceil(rt-l),h:Math.ceil(b-t)};})()'
    );
    WIN_W = w + PAD.left + PAD.right;
    WIN_H = h + PAD.top + PAD.bottom;
    win.setContentSize(WIN_W, WIN_H);
    if (usedDefaultPosition) {
      const p = defaultPosition();
      win.setPosition(p.x, p.y);
    }
  } catch {
    /* keep the placeholder size if measuring fails */
  }
}

// ── lock-to-display: keep the window inside one display's work area ──
function clampToDisplay(display) {
  if (!win || !display) return;
  const wa = display.workArea;
  let [x, y] = win.getPosition();
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - WIN_W));
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - WIN_H));
  win.setPosition(x, y);
}

function enforceLock() {
  if (lockedDisplayId == null) return;
  const display = screen.getAllDisplays().find((d) => d.id === lockedDisplayId);
  if (display) clampToDisplay(display);
}

// ── window ───────────────────────────────────────────────────────────
function createWindow() {
  const pos = initialPosition();

  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    x: pos.x,
    y: pos.y,
    show: false, // shown after we fit the window to the card (no size flash)
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false, // the card draws its own shadow
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Sit above normal always-on-top windows too.
  win.setAlwaysOnTop(true, 'floating');

  win.loadFile('widget.html');

  win.webContents.on('did-finish-load', async () => {
    await fitToCard();
    if (win) win.show();
  });

  win.on('moved', () => {
    usedDefaultPosition = false; // user moved it — respect their spot from now on
    enforceLock();
    saveState();
  });
  win.on('close', saveState);
  win.on('closed', () => {
    win = null;
  });
}

// ── usage backend: run claude-usage.js --json and parse it ───────────
function runUsageScript() {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let child;
    try {
      // Run claude-usage.js with Electron's own bundled Node (via
      // ELECTRON_RUN_AS_NODE) rather than a separate `node.exe` on PATH, so the
      // packaged app works on machines that don't have Node installed.
      child = spawn(process.execPath, [path.join(__dirname, 'claude-usage.js'), '--json'], {
        cwd: __dirname,
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
    } catch (e) {
      return resolve({ _status: 'error', _error: 'spawn_failed' });
    }

    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', () => resolve({ _status: 'error', _error: 'node_not_found' }));
    child.on('close', () => {
      // claude-usage.js prints one JSON line; take the last non-empty line.
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop();
      if (!line) {
        return resolve({ _status: 'error', _error: (err.trim().slice(0, 80)) || 'no_output' });
      }
      try {
        resolve(JSON.parse(line));
      } catch {
        resolve({ _status: 'error', _error: 'bad_json' });
      }
    });
  });
}

// ── IPC (called from preload) ────────────────────────────────────────
ipcMain.handle('usage:get', async () => {
  const data = await runUsageScript();
  try {
    data._context = readContextUsage(); // current Claude Code chat context fill
  } catch {
    /* leave _context undefined — the widget handles its absence */
  }
  return data;
});
ipcMain.handle('window:close', () => app.quit());
ipcMain.handle('settings:get', () => readSettings());
ipcMain.handle('settings:set', (_e, patch) => writeSettings(patch));
ipcMain.handle('mascots:list', () => listMascots());
ipcMain.handle('mascots:add', () => addMascots());
ipcMain.handle('mascots:delete', (_e, id) => deleteMascot(id));
ipcMain.handle('window:refit', () => fitToCard());
ipcMain.handle('window:lock-display', () => {
  if (!win) return { locked: false, single: true };
  const displays = screen.getAllDisplays();
  if (displays.length <= 1) {
    lockedDisplayId = null; // nothing to lock to
    return { locked: false, single: true };
  }
  const current = screen.getDisplayMatching(win.getBounds());
  lockedDisplayId = current.id;
  clampToDisplay(current);
  return { locked: true, single: false, displayId: current.id };
});

// ── tray ─────────────────────────────────────────────────────────────
function toggleVisible() {
  if (!win) return;
  if (win.isVisible()) win.hide();
  else win.show();
  buildTrayMenu();
}

function refreshWidget() {
  if (!win) return;
  // Trigger the widget's own refresh button (spins the icon + re-fetches).
  win.webContents
    .executeJavaScript("document.getElementById('refresh-btn')?.click();", true)
    .catch(() => {});
}

function buildTrayMenu() {
  if (!tray) return;
  const visible = win && win.isVisible();
  const menu = Menu.buildFromTemplate([
    { label: visible ? 'Hide' : 'Show', click: toggleVisible },
    { label: 'Refresh', click: refreshWidget },
    { type: 'separator' },
    { label: 'Exit', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

// ── auto-update (GitHub Releases via electron-updater) ───────────────
// The installed app quietly checks GitHub for a newer release, downloads it in
// the background, and installs it the next time the app quits. Dev runs and
// offline/no-release states are ignored.
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', () => {
    /* offline, or no release published yet — nothing to do */
  });
  const check = () => autoUpdater.checkForUpdatesAndNotify().catch(() => {});
  check(); // on startup
  setInterval(check, 6 * 60 * 60 * 1000); // and every 6 hours
}

function createTray() {
  const icon = nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_PNG}`);
  tray = new Tray(icon);
  tray.setToolTip('Claude Usage');
  buildTrayMenu();
  // Left-click toggles visibility (Windows-friendly quick action).
  tray.on('click', toggleVisible);
}

// ── app lifecycle ────────────────────────────────────────────────────
// Single instance: a second launch just focuses/shows the existing widget.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();
    createTray();
    setupAutoUpdate();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // Keep running in the tray when the window is closed/hidden.
  app.on('window-all-closed', () => {
    // Intentionally do not quit on Windows/Linux — tray keeps it alive.
    // Use tray → Exit (or claudeUsageAPI.close) to fully quit.
  });
}
