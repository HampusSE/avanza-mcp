@echo off
setlocal
cd /d "%~dp0"
title Avanza MCP - lokalt lastest
if not exist "node_modules\playwright-core\package.json" (
  echo Installera forst med npm ci --ignore-scripts
  pause
  exit /b 13
)
node.exe src\check-bankid.ts
set "result=%errorlevel%"
if %result% GEQ 12 pause
exit /b %result%
