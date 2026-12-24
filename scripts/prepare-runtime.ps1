$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $Root 'src-tauri\resources\runtime'
New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null

Write-Host '[1/2] Compiling and copying the TypeScript runtime...'
npm run prepare:runtime
if ($LASTEXITCODE -ne 0) { throw 'Could not compile or prepare runtime files.' }

Write-Host '[2/2] Checking the official Node.js 22 runtime and checksum...'
$NodeExe = Join-Path $RuntimeDir 'node.exe'
$Checksums = Invoke-RestMethod -Uri 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt'
$ChecksumLine = ($Checksums -split "`n" | Where-Object { $_ -match '\swin-x64/node\.exe$' } | Select-Object -First 1)
if (-not $ChecksumLine) { throw 'Could not find the official checksum for win-x64/node.exe.' }
$ExpectedHash = ($ChecksumLine -split '\s+')[0].ToLowerInvariant()
$NeedsDownload = -not (Test-Path $NodeExe)
if (-not $NeedsDownload) {
  $ExistingHash = (Get-FileHash -Path $NodeExe -Algorithm SHA256).Hash.ToLowerInvariant()
  $NeedsDownload = $ExistingHash -ne $ExpectedHash
}
if ($NeedsDownload) {
  if (Test-Path $NodeExe) { Remove-Item $NodeExe -Force }
  Invoke-WebRequest -Uri 'https://nodejs.org/dist/latest-v22.x/win-x64/node.exe' -OutFile $NodeExe
}
$ActualHash = (Get-FileHash -Path $NodeExe -Algorithm SHA256).Hash.ToLowerInvariant()
if ($ExpectedHash -ne $ActualHash) { Remove-Item $NodeExe -Force; throw 'Node.js runtime checksum verification failed.' }

$Version = & $NodeExe --version
if ($LASTEXITCODE -ne 0 -or $Version -notmatch '^v22\.') {
  throw "Bundled runtime must be Node.js 22.x; detected: $Version"
}
Write-Host "Bundled runtime ready: $Version (SHA-256 verified)"
