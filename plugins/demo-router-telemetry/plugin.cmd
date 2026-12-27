@echo off
setlocal EnableExtensions
set "tmp=%TEMP%\exo-plugin-demo-%RANDOM%-%RANDOM%.json"
more > "%tmp%" 2>nul
findstr /C:"\"action\":\"report\"" "%tmp%" >nul 2>nul
if %errorlevel%==0 (
  echo {"ok":true,"message":"Demo plugin is active. The host appends provider.observe events to events.jsonl beside this file.","platform":"windows"}
  del /q "%tmp%" >nul 2>nul
  exit /b 0
)
findstr /C:"\"action\":\"claude-plan\"" "%tmp%" >nul 2>nul
if %errorlevel%==0 (
  echo {"ok":true,"message":"Harness actions can inspect or update a harness configuration. This sample intentionally returns a plan without writing files."}
  del /q "%tmp%" >nul 2>nul
  exit /b 0
)
echo {"ok":true}
del /q "%tmp%" >nul 2>nul
exit /b 0