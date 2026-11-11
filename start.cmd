@echo off
rem Pure ASCII on purpose: cmd.exe parses .cmd with the active code page.
setlocal
cd /d "%~dp0"
call :resolve_node
if errorlevel 1 (
  echo.
  echo   ERROR: Node.js was not found.
  echo   Put node.exe in: %~dp0runtime
  echo   Or set HESHILAO_NODE to the full path of node.exe.
  echo.
  pause
  exit /b 1
)
set "URL=http://127.0.0.1:8787/"
set "LOG=%CD%\server\server.log"

rem 1) already running? just open the page
powershell -NoProfile -Command "try{ if((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8787/api/health' -TimeoutSec 2).StatusCode -eq 200){ exit 0 } else { exit 1 } }catch{ exit 1 }"
if %errorlevel%==0 (
  start "" "%URL%"
  exit /b 0
)

if not exist "server\index.mjs" (
  echo.
  echo   ERROR: server\index.mjs not found under %CD%
  echo.
  pause
  exit /b 1
)

rem 2) start the server in its own minimised window; it outlives this script
start "Heshilao Server" /min "%NODE_EXE%" server\index.mjs

rem 3) wait until health answers, then open the browser
powershell -NoProfile -Command "$u='http://127.0.0.1:8787/api/health'; for($i=0;$i -lt 40;$i++){ try{ if((Invoke-WebRequest -UseBasicParsing $u -TimeoutSec 2).StatusCode -eq 200){ Start-Process 'http://127.0.0.1:8787/'; exit 0 } }catch{}; Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 (
  echo.
  echo   Server did not come up in 20 seconds.
  echo   Node : %NODE_EXE%
  echo   Log  : %LOG%
  echo.
  pause
)
exit /b 0

:resolve_node
set "NODE_EXE="
set "NODE_VER="
if defined HESHILAO_NODE (
  if exist "%HESHILAO_NODE%" (
    set "NODE_EXE=%HESHILAO_NODE%"
    exit /b 0
  )
)
if exist "%~dp0runtime\node.exe" (
  set "NODE_EXE=%~dp0runtime\node.exe"
  exit /b 0
)
set "VER_FILE=%USERPROFILE%\.workbuddy\binaries\node\versions\current"
if exist "%VER_FILE%" (
  for /f "usebackq tokens=*" %%V in ("%VER_FILE%") do set "NODE_VER=%%V"
  if defined NODE_VER (
    if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\%NODE_VER%\node.exe" (
      set "NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\%NODE_VER%\node.exe"
      exit /b 0
    )
  )
)
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
  if exist "%%~fD\node.exe" set "NODE_EXE=%%~fD\node.exe"
)
if defined NODE_EXE exit /b 0
for /f "delims=" %%P in ('where node 2^>nul') do (
  if not defined NODE_EXE set "NODE_EXE=%%P"
)
if defined NODE_EXE exit /b 0
exit /b 1
