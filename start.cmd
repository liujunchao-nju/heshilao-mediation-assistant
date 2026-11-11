@echo off
rem Keep this file pure ASCII: cmd.exe reads .cmd with the system code page.
rem Paths come from %~dp0, so no Chinese literals are needed here.
chcp 437 >nul
title Heshilao Local Server - close this window to stop
cd /d "%~dp0"

echo.
echo   ============================================
echo    Heshilao - local mediation assistant
echo    Starting local server, keep this window open
echo   ============================================
echo.
echo    Page:  http://127.0.0.1:8787/
echo    Demo:  http://127.0.0.1:8787/?demo=1   (auto to follow-up page)
echo           http://127.0.0.1:8787/?demo=2   (auto to full report)
echo.
echo    Close this window to stop the server.
echo.

if not exist "server\index.mjs" (
  echo   ERROR: server\index.mjs not found in %~dp0
  pause
  exit /b 1
)

if "%HESHILAO_NO_BROWSER%"=="1" goto :run
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://127.0.0.1:8787/'"
:run
node server\index.mjs

echo.
echo   Server stopped. Press any key to close.
pause >nul
