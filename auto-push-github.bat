@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Auto Push ke GitHub

cd /d "%~dp0"

where git >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Git tidak ditemukan di PATH. Install Git for Windows terlebih dahulu.
    pause
    exit /b 1
)

echo ==================================================
echo            AUTO PUSH KE GITHUB
echo ==================================================
echo Folder repo utama: %cd%
echo.

:: Ambil konfigurasi Git jika sudah tersimpan sebelumnya
set "DEF_USER="
set "DEF_EMAIL="
for /f "delims=" %%U in ('git config user.name 2^>nul') do set "DEF_USER=%%U"
for /f "delims=" %%E in ('git config user.email 2^>nul') do set "DEF_EMAIL=%%E"

:INPUT_USER
if defined DEF_USER (
    set "GIT_USER=%DEF_USER%"
    set /p "GIT_USER=Masukkan Git username [Enter untuk '%DEF_USER%']: "
) else (
    set "GIT_USER="
    set /p "GIT_USER=Masukkan Git username (user.name): "
)
if "%GIT_USER%"=="" (
    echo Username tidak boleh kosong.
    goto INPUT_USER
)

:INPUT_EMAIL
if defined DEF_EMAIL (
    set "GIT_EMAIL=%DEF_EMAIL%"
    set /p "GIT_EMAIL=Masukkan Git email [Enter untuk '%DEF_EMAIL%']: "
) else (
    set "GIT_EMAIL="
    set /p "GIT_EMAIL=Masukkan Git email (user.email): "
)
if "%GIT_EMAIL%"=="" (
    echo Email tidak boleh kosong.
    goto INPUT_EMAIL
)

echo.
echo Pilih jenis commit:
echo   [1] First Commit (inisialisasi repo baru / atur remote origin)
echo   [2] New Commit   (commit perubahan langsung di folder repo ini)
echo   [3] Sync Ekstrak (timpa isi repo dari folder ekstrak baru, .git tetap aman)
set "COMMIT_MODE="
set /p "COMMIT_MODE=Pilih (1, 2, atau 3): "

if "%COMMIT_MODE%"=="1" goto FIRST_COMMIT
if "%COMMIT_MODE%"=="2" goto NEW_COMMIT
if "%COMMIT_MODE%"=="3" goto SYNC_EXTRACT
echo Pilihan tidak valid. Ketik 1, 2, atau 3.
pause
exit /b 1

:FIRST_COMMIT
if not exist ".git" (
    git init
    if errorlevel 1 goto GIT_ERROR
)
git config user.name "%GIT_USER%"
git config user.email "%GIT_EMAIL%"
git branch -M main

set "CUR_REMOTE="
for /f "delims=" %%R in ('git remote get-url origin 2^>nul') do set "CUR_REMOTE=%%R"
if defined CUR_REMOTE goto UPDATE_REMOTE
goto ASK_URL

:UPDATE_REMOTE
echo Remote origin saat ini: %CUR_REMOTE%
set "REPO_URL="
set /p "REPO_URL=URL repo GitHub baru (kosongkan jika tetap pakai di atas): "
if not "%REPO_URL%"=="" (
    git remote set-url origin "%REPO_URL%"
)
goto DO_COMMIT

:ASK_URL
set "REPO_URL="
set /p "REPO_URL=Masukkan URL repo GitHub (contoh: https://github.com): "
if "%REPO_URL%"=="" (
    echo URL repo tidak boleh kosong untuk First Commit.
    goto ASK_URL
)
git remote add origin "%REPO_URL%"
goto DO_COMMIT

:NEW_COMMIT
if not exist ".git" (
    echo [INFO] Folder ini belum menjadi repo Git. Beralih ke First Commit...
    set "COMMIT_MODE=1"
    goto FIRST_COMMIT
)
git config user.name "%GIT_USER%"
git config user.email "%GIT_EMAIL%"
call :ENSURE_MAIN_BRANCH
goto DO_COMMIT

:SYNC_EXTRACT
if not exist ".git" (
    echo [ERROR] Jalankan skrip ini dari folder repo Git utama yang sudah punya folder .git.
    pause
    exit /b 1
)
git config user.name "%GIT_USER%"
git config user.email "%GIT_EMAIL%"
call :ENSURE_MAIN_BRANCH

:ASK_SRC
echo.
echo Seret (drag ^& drop) folder hasil ekstrak baru ke jendela ini, lalu tekan Enter.
set "SRC_DIR="
set /p "SRC_DIR=Path folder hasil ekstrak: "
if defined SRC_DIR set "SRC_DIR=%SRC_DIR:"=%"
if "%SRC_DIR%"=="" (
    echo Path folder sumber tidak boleh kosong.
    goto ASK_SRC
)
if "%SRC_DIR:~-1%"=="\" set "SRC_DIR=%SRC_DIR:~0,-1%"
if not exist "%SRC_DIR%\*" (
    echo [ERROR] Folder "%SRC_DIR%" tidak ditemukan.
    goto ASK_SRC
)
if /i "%SRC_DIR%"=="%cd%" (
    echo [ERROR] Folder sumber tidak boleh sama dengan folder repo utama.
    goto ASK_SRC
)

echo.
echo Menyinkronkan isi "%SRC_DIR%" ke repo utama...
echo (Folder .git, skrip .bat ini, node_modules, dan target tetap dipertahankan)
robocopy "%SRC_DIR%" "%cd%" /MIR /XD .git node_modules target /XF "%~nx0" /R:1 /W:1 /NFL /NDL /NP
set "RC=%errorlevel%"
if %RC% GEQ 8 (
    echo [ERROR] Robocopy gagal dengan kode %RC%. Cek pesan error di atas.
    pause
    exit /b 1
)
echo [OK] Sinkronisasi selesai (kode %RC%).
goto DO_COMMIT

:ENSURE_MAIN_BRANCH
set "CUR_BRANCH="
for /f "delims=" %%B in ('git branch --show-current 2^>nul') do set "CUR_BRANCH=%%B"
if "%CUR_BRANCH%"=="" (
    echo [INFO] Terdeteksi detached HEAD. Mengaitkan posisi sekarang ke branch main...
    git checkout -B main
)
exit /b 0

:DO_COMMIT
set "COMMIT_MSG="
set /p "COMMIT_MSG=Masukkan nama/pesan commit: "
if "%COMMIT_MSG%"=="" (
    if "%COMMIT_MODE%"=="1" (
        set "COMMIT_MSG=first commit"
    ) else (
        set "COMMIT_MSG=update phase baru"
    )
)

echo.
echo Menambahkan semua perubahan (termasuk file baru dan yang dihapus)...
git add -A
if errorlevel 1 goto GIT_ERROR

git diff --cached --quiet
if errorlevel 1 (
    echo Membuat commit "%COMMIT_MSG%"...
    git commit -m "%COMMIT_MSG%"
    if errorlevel 1 goto GIT_ERROR
) else (
    echo [INFO] Tidak ada perubahan baru untuk di-commit. Melanjutkan ke push...
)

set "TARGET_BRANCH="
for /f "delims=" %%B in ('git branch --show-current 2^>nul') do set "TARGET_BRANCH=%%B"
if "%TARGET_BRANCH%"=="" set "TARGET_BRANCH=main"

:TRY_PUSH
echo.
echo Mengirim ke origin/%TARGET_BRANCH%...
if "%COMMIT_MODE%"=="1" (
    git push -u origin "%TARGET_BRANCH%"
) else (
    git push origin "%TARGET_BRANCH%"
)

if not errorlevel 1 (
    echo.
    echo [SUKSES] Push ke GitHub berhasil!
    pause
    exit /b 0
)

echo.
echo [PERINGATAN] Push gagal. Pilih proses perbaikan:
echo   [1] Pull --rebase dari origin/%TARGET_BRANCH% lalu coba push ulang
echo   [2] Hapus kredensial GitHub lama di Windows lalu login ulang lewat browser/GCM
echo   [3] Login menggunakan Personal Access Token (PAT) GitHub
echo   [4] Coba push ulang tanpa mengubah apa pun
echo   [5] Keluar
set "CRED_OPT="
set /p "CRED_OPT=Pilih (1-5): "

if "%CRED_OPT%"=="1" goto PULL_REBASE
if "%CRED_OPT%"=="2" goto CRED_BROWSER
if "%CRED_OPT%"=="3" goto CRED_TOKEN
if "%CRED_OPT%"=="4" goto TRY_PUSH
exit /b 1

:PULL_REBASE
echo Menarik perubahan terbaru dari origin/%TARGET_BRANCH%...
git pull --rebase origin "%TARGET_BRANCH%"
if errorlevel 1 (
    echo [ERROR] Terjadi konflik saat rebase. Jalankan "git rebase --abort" jika ingin membatalkan.
    pause
    exit /b 1
)
goto TRY_PUSH

:CRED_BROWSER
echo Menghapus kredensial GitHub lama...
cmdkey /delete:git:https://github.com >nul 2>&1
cmdkey /delete:LegacyGeneric:target=git:https://github.com >nul 2>&1
git config --global credential.helper manager
echo Silakan selesaikan login pada jendela GitHub yang muncul saat push...
goto TRY_PUSH

:CRED_TOKEN
set "GH_TOKEN="
set /p "GH_TOKEN=Tempel Personal Access Token (PAT) GitHub: "
if "%GH_TOKEN%"=="" (
    echo Token kosong.
    goto TRY_PUSH
)
cmdkey /delete:git:https://github.com >nul 2>&1
cmdkey /generic:git:https://github.com /user:%GIT_USER% /pass:%GH_TOKEN% >nul 2>&1
echo Kredensial token disimpan ke Windows Credential Manager.
goto TRY_PUSH

:GIT_ERROR
echo.
echo [ERROR] Terjadi kesalahan saat menjalankan perintah Git di atas.
pause
exit /b 1
