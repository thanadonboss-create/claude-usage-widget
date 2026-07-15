// gen-icon.js — build the app icon (build/icon.png 256x256 + build/icon.ico)
// from the capybara sprite on an orange rounded tile, using bundled Electron.
// Run with:  npm run gen-icon
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const CAPY = path.join(ROOT, 'mascots', 'capybeats.png');

// Wrap a 256x256 PNG in a single-image .ico (PNG-compressed entry, valid on
// Windows Vista+). Avoids any external converter.
function pngToIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // image count
  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0); // width 0 => 256
  entry.writeUInt8(0, 1); // height 0 => 256
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8); // image size
  entry.writeUInt32LE(6 + 16, 12); // offset to image data
  return Buffer.concat([header, entry, png]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 256, height: 256, show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<!doctype html><meta charset="utf-8"><body></body>');

  const capyDataUrl = 'data:image/png;base64,' + fs.readFileSync(CAPY).toString('base64');
  const dataUrl = await win.webContents.executeJavaScript(`(async () => {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const x = c.getContext('2d');

    // orange rounded tile
    const g = x.createLinearGradient(0, 0, S, S);
    g.addColorStop(0, '#f6b46a');
    g.addColorStop(1, '#e8843f');
    x.fillStyle = g;
    x.beginPath();
    x.roundRect(0, 0, S, S, 56);
    x.fill();

    // capybara: first frame of the 8x9 sheet (192x208 px), drawn large & centered
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.src = ${JSON.stringify(capyDataUrl)}; });
    const fw = 192, fh = 208;
    const dw = 176, dh = dw * fh / fw;
    x.imageSmoothingEnabled = false;
    x.drawImage(img, 0, 0, fw, fh, (S - dw) / 2, (S - dh) / 2 + 18, dw, dh);

    return c.toDataURL('image/png');
  })()`);

  const png = Buffer.from(dataUrl.split(',')[1], 'base64');
  fs.mkdirSync(BUILD, { recursive: true });
  fs.writeFileSync(path.join(BUILD, 'icon.png'), png);
  fs.writeFileSync(path.join(BUILD, 'icon.ico'), pngToIco(png));
  console.log('wrote build/icon.png + build/icon.ico');

  win.destroy();
  app.quit();
});
