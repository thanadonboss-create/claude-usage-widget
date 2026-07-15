# Widget Settings: Card Color + Mascot Picker — Design

Date: 2026-07-15
Project: claude-usage-widget (Electron floating usage widget)

## Goal

Add a small **settings** button next to the refresh button. Opening it reveals
an in-card panel where the user can:

1. **Pick the card color** with a free color picker (auto-toned so it always
   stays readable).
2. **Pick the mascot** from a row of images, including the existing animated
   capybara.

Settings persist across launches.

## Non-goals (YAGNI)

- No full theming system (fonts, layout, opacity sliders).
- No per-row bar color customization.
- No mascot upload UI — the user drops PNGs into a folder; no in-app import.
- No `.exe` packaging changes (still runs via `npm start` / `.vbs`).

## Current state (baseline)

- `widget.html` — single card, fixed brown gradient background
  (`background: linear-gradient(155deg, rgba(46,36,30,.88), rgba(28,22,18,.92))`),
  purple progress bars, cream text `#f4efe9`. Footer `.actions` holds the
  refresh + lock icon buttons. Capybara is a 72-frame `capybeats.png` sprite
  animated purely in CSS (`--capy-scale`).
- `main.js` — frameless/transparent/always-on-top window. `fitToCard()` measures
  the card + capybara once on `did-finish-load` and sizes the window to fit.
  Persists window position to `window-state.json` in `userData`. IPC handlers:
  `usage:get`, `window:close`, `window:lock-display`.
- `preload.js` — exposes `claudeUsageAPI.{ getUsage, close, lockDisplay }`.

## Design

### 1. Settings button + expanding in-card panel

- Add a **gear icon button** (`#settings-btn`) to `.actions`, left of refresh,
  same `.icon-btn` styling.
- Add a hidden panel `#settings-panel` inside the card, after the footer.
  Toggling `#settings-btn` shows/hides it (a `hidden`/`open` class). The card
  grows taller when open.
- Because the transparent window is sized to the card, **every height change
  must trigger a re-fit**. Add IPC `window:refit` → calls existing
  `fitToCard()`. The renderer calls `claudeUsageAPI.refit()` after: opening or
  closing the panel, and changing the mascot (mascot height varies).
  - `fitToCard()` currently re-anchors to the top-right only when
    `usedDefaultPosition`. Keep that behavior; a user-moved window grows
    downward/rightward from its current top-left, which is fine.

### 2. Card color picker (auto-toned)

- Panel contains a labeled `<input type="color" id="card-color">` and a
  **"คืนค่าเดิม" (reset)** button.
- The picked color is a single **base tint**. The card gradient is *derived*
  from it so any hue stays dark enough for the cream text to read:
  - Set a CSS variable `--card-tint` to the picked hex on `:root`.
  - Card background becomes:
    ```css
    background: linear-gradient(
      155deg,
      color-mix(in srgb, var(--card-tint) 22%, rgba(28, 22, 18, 0.92)),
      color-mix(in srgb, var(--card-tint) 12%, rgba(20, 16, 13, 0.94))
    );
    ```
    i.e. the tint is blended into the existing dark base at low percentages, so
    a bright pick just warms/cools the dark card rather than replacing it.
    (`color-mix` is supported in the Electron/Chromium runtime this app ships.)
- **Default:** no tint stored → fall back to the original brown gradient. Reset
  clears the stored color and restores the original gradient (tint = null).
- Progress-bar colors are **left unchanged** (purple/warn/danger stay as-is) to
  keep scope tight and preserve the warn/danger semantics.

### 3. Mascot picker

- New folder `mascots/` at project root. `capybeats.png` moves here; the
  `.capy` `background-image` path in `widget.html` updates to
  `mascots/capybeats.png`.
- **Two mascot kinds:**
  - **Sprite** — only `capybeats.png`. Special-cased: 8×9 = 72 frames, keeps the
    existing two-axis `steps()` animation. Identified by a small built-in
    manifest entry (filename + cols/rows), not by guessing.
  - **Static** — every other PNG in `mascots/`. Rendered as a single image in
    `.capy` sized by `--capy-scale`, animated with a CSS **bob**: translateY
    up/down + a few degrees of rotation, looping (`@keyframes capy-bob`). No
    sprite math.
- **Discovery:** `main.js` scans `mascots/` for `*.png` and returns a list via
  IPC `mascots:list`. Each entry: `{ id, file, kind }` where `kind` is
  `'sprite'` for the manifest-listed capybara, else `'static'`. Dropping a new
  PNG into `mascots/` makes it appear automatically (as a static, bobbing
  mascot) with no code change.
- **UI:** panel shows a horizontal row of small clickable thumbnails (the mascot
  images themselves at ~28px). The selected one is highlighted. Clicking swaps
  the live mascot immediately and re-fits the window.
- **Starter set:** generated PNGs rendered from emoji (see §5): e.g. cat 🐱,
  dog 🐶, fox 🦊, penguin 🐧, hamster 🐹, frog 🐸 — plus the real capybara
  sprite as the first, default option.

### 4. Persistence

- New file `settings.json` in `app.getPath('userData')`, same read/write
  pattern as `window-state.json` (best-effort try/catch, safe defaults).
- Shape: `{ "cardColor": "#rrggbb" | null, "mascot": "<id>" | null }`.
  - `cardColor: null` → original brown gradient.
  - `mascot: null` → default to the capybara sprite.
- IPC: `settings:get` (returns the object, `{}` if missing) and `settings:set`
  (merges + writes). Renderer applies settings on load and saves on every
  change.

### 5. Emoji → PNG generation

- Script `scripts/gen-mascots.js`, run via `npm run gen-mascots`.
- Uses the **already-installed Electron** runtime: opens a hidden
  `BrowserWindow`, loads an in-memory HTML that draws each emoji onto a
  `<canvas>` (large font, transparent background), reads `canvas.toDataURL()`,
  and writes each PNG into `mascots/`. No new npm dependency.
- Idempotent: overwrites the generated PNGs; never touches `capybeats.png`.
- Run once during implementation to produce the starter set; committed so end
  users don't need to run it.

## API surface (preload additions)

```
claudeUsageAPI.getSettings()      -> Promise<{cardColor, mascot}>
claudeUsageAPI.saveSettings(obj)  -> Promise<void>   // merge + persist
claudeUsageAPI.listMascots()      -> Promise<[{id,file,kind}]>
claudeUsageAPI.refit()            -> Promise<void>   // re-run fitToCard()
```

Existing `getUsage / close / lockDisplay` are unchanged.

## Data flow

1. On load, renderer calls `listMascots()` + `getSettings()`.
2. Applies `cardColor` (set `--card-tint` or leave default) and selects the
   mascot (sprite vs static rendering).
3. User opens panel → `refit()`. User changes color → apply + `saveSettings`.
   User picks mascot → swap render + `saveSettings` + `refit()`.

## Error handling

- Missing/corrupt `settings.json` → treat as empty, use defaults (no crash).
- `mascots/` missing or empty → still return the built-in capybara entry so the
  widget always has a mascot.
- Stored `mascot` id no longer present (file deleted) → fall back to capybara.
- `color-mix` / color input edge cases → invalid stored color is ignored,
  default gradient used.

## Files touched

- `widget.html` — gear button, settings panel markup/CSS/JS, tint variables,
  static-mascot bob animation, updated capy image path.
- `main.js` — `settings.json` read/write, IPC `settings:get/set`,
  `mascots:list`, `window:refit`.
- `preload.js` — expose the four new methods.
- `package.json` — `gen-mascots` script.
- New: `mascots/` (with `capybeats.png` moved in + generated emoji PNGs),
  `scripts/gen-mascots.js`.

## Testing / verification

- Launch widget: panel opens/closes and the window resizes without clipping the
  shadow or capybara.
- Pick several colors (incl. a bright one) → card stays readable; reset restores
  brown.
- Switch mascots → capybara animates as sprite; others bob; window refits.
- Drop an extra PNG into `mascots/`, relaunch → it appears as a selectable
  bobbing mascot.
- Restart the app → last color + mascot persist.
