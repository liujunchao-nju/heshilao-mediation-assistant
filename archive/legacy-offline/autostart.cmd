@echo off
rem Pure ASCII on purpose. Starts the server only; no browser window.
setlocal
cd /d "%~dp0"
call :resolve_node
if errorlevel 1 exit /b 1

powershell -NoProfile -Command "try{ if((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8787/api/health' -TimeoutSec 2).StatusCode -eq 200){ exit 0 } else { exit 1 } }catch{ exit 1 }"
if %errorlevel%==0 exit /b 0
if not exist "server\index.mjs" exit /b 1
start "Heshilao Server" /min "%NODE_EXE%" server\index.mjs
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
