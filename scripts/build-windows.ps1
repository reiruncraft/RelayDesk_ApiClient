$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host '== RelayDesk Phase 2: Windows build ==' -ForegroundColor Cyan
& (Join-Path $PSScriptRoot 'bootstrap-windows.ps1')
if (-not $?) { throw 'Prerequisite check script failed.' }

foreach ($Command in @('node', 'npm', 'rustc', 'cargo')) {
  if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) { throw "Missing required command: $Command" }
}
$NodeVersion = node --version
if ($NodeVersion -notmatch '^v(22\.(1[6-9]|[2-9][0-9])|2[3-9]\.)') { throw "Node.js 22.16+ required; found $NodeVersion" }

Write-Host 'Installing frontend dependencies...'
npm install
if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }

Write-Host 'Running runtime tests...'
npm run runtime:test
if ($LASTEXITCODE -ne 0) { throw 'Runtime tests failed.' }

Write-Host 'Type-checking frontend...'
npm run check
if ($LASTEXITCODE -ne 0) { throw 'TypeScript check failed.' }

Write-Host 'Preparing bundled Node runtime...'
& (Join-Path $PSScriptRoot 'prepare-runtime.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Runtime preparation failed.' }

Write-Host 'Building the Windows desktop installer...'
npm run tauri:build
if ($LASTEXITCODE -ne 0) { throw 'Tauri build failed.' }

Write-Host 'Build completed. Check src-tauri\target\release\bundle for installers.' -ForegroundColor Green
