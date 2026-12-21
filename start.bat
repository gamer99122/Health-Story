@echo off
rem Start Health-Story locally. Closing this window (or Ctrl+C) stops the server; closing the web page does not.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
    echo Node.js is required: https://nodejs.org/
    pause
    exit /b 1
)
node tools\local-server.mjs 8080
if errorlevel 1 pause
