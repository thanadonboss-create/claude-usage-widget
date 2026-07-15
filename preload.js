// preload.js — expose a small, safe API to widget.html via contextBridge.
//
// widget.html expects: window.claudeUsageAPI.{ getUsage, close, lockDisplay }
// The heavy lifting (spawning claude-usage.js, quitting, locking to a display)
// runs in the main process; here we just forward calls over IPC. This keeps
// the renderer sandboxed while giving it exactly the three methods it needs.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('claudeUsageAPI', {
  // Runs `node claude-usage.js --json` in main and returns the parsed object.
  // On any failure returns { _status: 'error', _error: '...' } so the widget
  // can render its error state instead of throwing.
  getUsage: () => ipcRenderer.invoke('usage:get'),

  // Close / quit the widget.
  close: () => ipcRenderer.invoke('window:close'),

  // Lock the widget to the display it is currently on (no-op if single display).
  lockDisplay: () => ipcRenderer.invoke('window:lock-display'),

  // Settings: card color + chosen mascot. getSettings returns {} if unset;
  // saveSettings merges the patch and persists, returning the merged object.
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  // List available mascots ([{ id, file, kind, cols?, rows?, src }]).
  listMascots: () => ipcRenderer.invoke('mascots:list'),

  // Pick PNG(s) and copy them into the user's mascots folder. Returns
  // { mascots, added } so the widget can refresh and select the new one.
  addMascot: () => ipcRenderer.invoke('mascots:add'),

  // Delete a user-added mascot by id. Returns the refreshed mascot list.
  deleteMascot: (id) => ipcRenderer.invoke('mascots:delete', id),

  // Re-measure the card and resize the window to fit (after the panel opens or
  // the mascot changes the card's height).
  refit: () => ipcRenderer.invoke('window:refit'),
});
