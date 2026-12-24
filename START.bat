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

rem Initialize the Visual Studio C++ environment so link.exe and Windows SDK
rem tools are available even when START.bat is launched by double-clicking.
call :init_msvc
if errorlevel 1 goto :msvc_missing

where link.exe >nul 2>&1
if errorlevel 1 goto :linker_missing
for /f "delims=" %%L in ('where link.exe') do (
  echo [OK] MSVC linker: %%L
  goto :linker_found
)
:linker_found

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

:init_msvc
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VSINSTALL="
if exist "%VSWHERE%" (
  for /f "usebackq tokens=*" %%I in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSINSTALL=%%I"
)

if defined VSINSTALL if exist "%VSINSTALL%\Common7\Tools\VsDevCmd.bat" (
  echo [SETUP] Initializing Visual Studio C++ build environment...
  call "%VSINSTALL%\Common7\Tools\VsDevCmd.bat" -no_logo -arch=x64 -host_arch=x64 >nul
  if errorlevel 1 exit /b 1
  exit /b 0
)

rem Fallback locations for common Visual Studio / Build Tools installations.
for %%V in (18 2026 17 2022 16 2019) do (
  for %%E in (BuildTools Community Professional Enterprise) do (
    for %%D in ("%ProgramFiles%\Microsoft Visual Studio\%%V\%%E" "%ProgramFiles(x86)%\Microsoft Visual Studio\%%V\%%E") do (
      if exist "%%~D\Common7\Tools\VsDevCmd.bat" (
        echo [SETUP] Initializing Visual Studio C++ build environment...
        call "%%~D\Common7\Tools\VsDevCmd.bat" -no_logo -arch=x64 -host_arch=x64 >nul
        if not errorlevel 1 exit /b 0
      )
    )
  )
)
exit /b 1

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

:msvc_missing
echo.
echo [ERROR] Visual Studio C++ Build Tools were not detected.
echo Install Visual Studio Build Tools from:
echo https://visualstudio.microsoft.com/visual-cpp-build-tools/
echo In the installer, select: Desktop development with C++
echo Ensure MSVC x64/x86 build tools and a Windows 10/11 SDK are selected.
echo Then restart Windows and run START.bat again.
goto :fail

:linker_missing
echo.
echo [ERROR] MSVC linker link.exe is still not available.
echo The C++ workload may be incomplete. Open Visual Studio Installer,
echo choose Modify, and install Desktop development with C++ plus MSVC x64/x86
echo build tools and a Windows SDK.
echo Then restart Windows and run START.bat again.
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
