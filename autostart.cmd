@echo off
rem ASCII only. Starts the server silently at logon; does not open a browser.
cd /d "%~dp0"
powershell -NoProfile -Command "try{ if((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8787/api/health' -TimeoutSec 2).StatusCode -eq 200){ exit 0 } else { exit 1 } }catch{ exit 1 }"
if %errorlevel%==0 exit /b 0
start "Heshilao Server" /min node server\index.mjs
exit /b 0
