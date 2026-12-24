@echo off
setlocal EnableExtensions
chcp 65001 >nul
title RelayDesk - Personal AI Agent
cd /d "%~dp0"

 echo.
echo ============================================================
echo   RelayDesk - Personal AI Agent Desktop
echo ============================================================
echo.

if not exist "package.json" (
  echo [ERROR] package.json was not found.
  echo Extract the complete project ZIP before running START.bat.
  goto :fail
)

where node >nul 2>&1
if errorlevel 1 goto :node_missing

for /f "delims=" %%V in ('node --version') do set "NODE_VERSION=%%V"
node -e "const [a,b,c]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&(b>16||(b===16&&c>=0)))?0:1)" >nul 2>&1
if errorlevel 1 goto :node_old

echo [OK] Node.js %NODE_VERSION%

where npm >nul 2>&1
if errorlevel 1 goto :npm_missing
echo [OK] npm is available.

where rustc >nul 2>&1
if errorlevel 1 goto :rust_missing
where cargo >nul 2>&1
if errorlevel 1 goto :rust_missing
for /f "delims=" %%V in ('rustc --version') do set "RUST_VERSION=%%V"
echo [OK] %RUST_VERSION%

if not exist "node_modules\.bin\tauri.cmd" (
  echo.
  echo [SETUP] Installing project dependencies. This is only needed on first run
  echo         or after project dependencies change.
  call npm install
  if errorlevel 1 goto :install_failed
)

echo.
echo [START] Launching RelayDesk in desktop development mode...
echo         Keep this terminal open while RelayDesk is running.
echo.
call npm run tauri:dev
set "APP_EXIT_CODE=%ERRORLEVEL%"
if not "%APP_EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] RelayDesk stopped with exit code %APP_EXIT_CODE%.
  echo Check the error messages above.
  pause
)
exit /b %APP_EXIT_CODE%

:node_missing
echo [ERROR] Node.js is not installed or is not available in PATH.
echo Install Node.js 22.16 or newer from:
echo https://nodejs.org/
goto :fail

:node_old
echo [ERROR] Detected Node.js %NODE_VERSION%. Version 22.16.0 or newer is required.
echo Update Node.js from https://nodejs.org/ and open START.bat again.
goto :fail

:npm_missing
echo [ERROR] npm was not found. Reinstall Node.js and ensure npm is included in PATH.
goto :fail

:rust_missing
echo [ERROR] Rust/Cargo was not found in PATH.
echo Install Rust stable using https://rustup.rs/ and reopen this window.
echo Tauri also requires Visual Studio Build Tools with the C++ desktop workload,
echo a Windows SDK, and Microsoft Edge WebView2 Runtime.
echo Guide: https://v2.tauri.app/start/prerequisites/
goto :fail

:install_failed
echo.
echo [ERROR] npm could not install the project dependencies.
echo Check your internet connection, then run START.bat again.
goto :fail

:fail
echo.
pause
exit /b 1
