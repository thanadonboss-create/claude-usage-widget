# setup.ps1 — one-time setup for the Claude Usage Widget on a new machine.
# Run it via setup.cmd (double-click) or:  powershell -ExecutionPolicy Bypass -File setup.ps1
#
# It: checks Node.js -> installs dependencies (npm install) -> enables
# auto-start on login -> launches the widget. Safe to run again anytime.

$root = $PSScriptRoot
Write-Host ""
Write-Host "=== Claude Usage Widget - setup ===" -ForegroundColor Cyan
Write-Host "Folder: $root"
Write-Host ""

# 1) Node.js must be present (the widget spawns `node claude-usage.js`)
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "[X] Node.js not found." -ForegroundColor Red
  Write-Host "    Install the LTS build from https://nodejs.org/ then run this again."
  Write-Host ""
  exit 1
}
Write-Host "[OK] Node.js $(node -v)" -ForegroundColor Green

# 2) Install dependencies (pulls the correct Electron for this OS)
Write-Host "[..] Running 'npm install' (first time may take a minute)..."
Push-Location $root
npm install
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) {
  Write-Host "[X] npm install failed (exit $code). Check your internet connection and retry." -ForegroundColor Red
  Write-Host ""
  exit 1
}
Write-Host "[OK] Dependencies installed." -ForegroundColor Green

# 3) Sanity check: the Electron binary actually landed
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) {
  Write-Host "[!] node_modules\electron\dist\electron.exe is missing." -ForegroundColor Yellow
  Write-Host "    Try running 'npm install' again."
}

# 4) Enable auto-start on login (shortcut in the Startup folder)
$vbs = Join-Path $root 'start-widget.vbs'
if (Test-Path $vbs) {
  $startup = [Environment]::GetFolderPath('Startup')
  $lnk = Join-Path $startup 'Claude Usage Widget.lnk'
  $wsh = New-Object -ComObject WScript.Shell
  $sc = $wsh.CreateShortcut($lnk)
  $sc.TargetPath = $vbs
  $sc.WorkingDirectory = $root
  $sc.Description = 'Claude Usage floating widget'
  $sc.Save()
  Write-Host "[OK] Auto-start on login enabled." -ForegroundColor Green
  Write-Host "     To turn it off later, delete: $lnk"
} else {
  Write-Host "[!] start-widget.vbs not found - skipped auto-start." -ForegroundColor Yellow
}

# 5) Heads-up if Claude Code isn't logged in on this machine (data source)
$cred = Join-Path $env:USERPROFILE '.claude\.credentials.json'
if (-not (Test-Path $cred)) {
  Write-Host "[!] Claude Code credentials not found (~/.claude/.credentials.json)." -ForegroundColor Yellow
  Write-Host "    The widget will open, but usage/context stay empty until you log in to Claude Code on this machine."
}

# 6) Launch it now
Write-Host ""
Write-Host "Setup done. Launching the widget..." -ForegroundColor Cyan
if (Test-Path $vbs) { & wscript.exe $vbs }
Write-Host "Tip: double-click 'start-widget.vbs' to open it anytime."
Write-Host ""
