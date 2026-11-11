@echo off
rem Keep this file pure ASCII: cmd.exe reads .cmd with the system code page.
rem Chinese characters here break the whole script on a zh-CN machine.
rem This script exits by itself. The server keeps running in its own window.
cd /d "%~dp0"

set "URL=http://127.0.0.1:8787/"
set "LOG=%~dp0server\server.log"

rem 1) already running? just open the page
powershell -NoProfile -Command "try{ if((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8787/api/health' -TimeoutSec 2).StatusCode -eq 200){ exit 0 } else { exit 1 } }catch{ exit 1 }"
if %errorlevel%==0 (
  start "" "%URL%"
  exit /b 0
)

if not exist "server\index.mjs" (
  echo.
  echo   ERROR: server\index.mjs not found under %~dp0
  pause
  exit /b 1
)

rem 2) start the server in its own minimised window; it outlives this script
start "Heshilao Server" /min node server\index.mjs

rem 3) wait until it answers, then open the page
powershell -NoProfile -Command "$u='http://127.0.0.1:8787/api/health'; for($i=0;$i -lt 40;$i++){ try{ if((Invoke-WebRequest -UseBasicParsing $u -TimeoutSec 2).StatusCode -eq 200){ Start-Process 'http://127.0.0.1:8787/'; exit 0 } }catch{}; Start-Sleep -Milliseconds 500 }; exit 1"

if errorlevel 1 (
  echo.
  echo   The server did not come up within 20 seconds.
  echo   Check the log: %LOG%
  pause
)
exit /b 0
