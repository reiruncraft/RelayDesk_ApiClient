$ErrorActionPreference = 'Continue'
Write-Host 'RelayDesk — Windows development prerequisite check' -ForegroundColor Cyan
Write-Host ''

function Check-Command($Name, $Command) {
  $Found = Get-Command $Command -ErrorAction SilentlyContinue
  if ($Found) { Write-Host "[OK] $Name : $(& $Command --version 2>$null | Select-Object -First 1)" -ForegroundColor Green }
  else { Write-Host "[MISSING] $Name" -ForegroundColor Yellow }
}

Check-Command 'Node.js 22.16+' 'node'
Check-Command 'npm' 'npm'
Check-Command 'Rust compiler' 'rustc'
Check-Command 'Cargo' 'cargo'
Check-Command 'Git' 'git'

Write-Host '[CHECK] Ensure Microsoft Edge WebView2 Runtime is installed (Windows 10/11 usually includes it).' -ForegroundColor Yellow

Write-Host ''
Write-Host 'Required Windows components:'
Write-Host ' - Visual Studio Build Tools: Desktop development with C++ workload'
Write-Host ' - Windows 10/11 SDK'
Write-Host ' - Microsoft Edge WebView2 Runtime'
Write-Host ' - Rust stable (MSVC target): https://rustup.rs/'
Write-Host ' - Build Tools: https://visualstudio.microsoft.com/visual-cpp-build-tools/'
Write-Host ' - Tauri prerequisites: https://v2.tauri.app/start/prerequisites/'
Write-Host ''
Write-Host 'This script only checks prerequisites. It does not silently install system-wide software.'
