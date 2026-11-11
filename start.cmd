@echo off
rem Keep this file pure ASCII: cmd.exe reads .cmd with the system code page.
rem Chinese characters here break the whole script on a zh-CN machine.
title Heshilao Local Server - close this window to stop
cd /d "%~dp0"

set "URL=http://127.0.0.1:8787/"
set "LOG=%~dp0server\server.log"

if not exist "server\index.mjs" (
  echo.
  echo   ERROR: server\index.mjs not found under %~dp0
  echo   Check the package is complete.
  pause
  exit /b 1
)

rem 1) already running? then just open the page and quit
powershell -NoProfile -Command "try{ if((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8787/api/health' -TimeoutSec 2).StatusCode -eq 200){ exit 0 } else { exit 1 } }catch{ exit 1 }"
if %errorlevel%==0 (
  echo.
  echo   Server is already running. Opening the page...
  start "" "%URL%"
  exit /b 0
)

echo.
echo   ============================================
echo    Heshilao - local mediation assistant
echo    Starting server, KEEP THIS WINDOW OPEN
echo   ============================================
echo.
echo    Page:  %URL%
echo    Demo:  %URL%?demo=1   auto to follow-up page
echo           %URL%?demo=2   auto to full report
echo    Log:   server\server.log
echo.

rem 2) background watchdog: open the browser only after the service answers
if "%HESHILAO_NO_BROWSER%"=="1" goto :run
start "" powershell -NoProfile -WindowStyle Hidden -Command "$u='http://127.0.0.1:8787/api/health'; for($i=0;$i -lt 60;$i++){ try{ if((Invoke-WebRequest -UseBasicParsing $u -TimeoutSec 2).StatusCode -eq 200){ Start-Process 'http://127.0.0.1:8787/'; exit 0 } }catch{}; Start-Sleep -Milliseconds 500 }; exit 1"
:run

rem 3) run the server in the foreground
node server\index.mjs

echo.
echo   Server stopped. Check %LOG% for details.
pause >nul
