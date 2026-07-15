// gen-mascots.js — render emoji into PNG mascots using the bundled Electron
// runtime (no extra dependency). Run once with:  npm run gen-mascots
//
// Each emoji is drawn onto a transparent canvas and written to ../mascots/<id>.png.
// The real animated capybara sprite (capybeats.png) is never touched.

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

// id -> emoji. The id becomes the filename and the picker's stable key.
const MASCOTS = {
  cat: '🐱',
  dog: '🐶',
  fox: '🦊',
  penguin: '🐧',
  hamster: '🐹',
  frog: '🐸',
  bear: '🐻',
  chick: '🐤',
};

const OUT_DIR = path.join(__dirname, '..', 'mascots');
const SIZE = 208; // matches the capybara frame height so scales line up

function pageHtml() {
  // A blank page; we draw per-emoji from the main process via executeJavaScript.
  return 'data:text/html,<!doctype html><meta charset="utf-8"><body></body>';
}

async function renderOne(win, emoji) {
  return win.webContents.executeJavaScript(`(() => {
    const S = ${SIZE};
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Slightly under full size so the glyph isn't clipped by its bounding box.
    ctx.font = Math.round(S * 0.82) + 'px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.fillText(${JSON.stringify(emoji)}, S / 2, S / 2 + S * 0.04);
    return c.toDataURL('image/png');
  })()`);
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    webPreferences: { offscreen: true },
  });
  await win.loadURL(pageHtml());

  for (const [id, emoji] of Object.entries(MASCOTS)) {
    const dataUrl = await renderOne(win, emoji);
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    const file = path.join(OUT_DIR, `${id}.png`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    console.log('wrote', path.relative(path.join(__dirname, '..'), file));
  }

  win.destroy();
  app.quit();
});
