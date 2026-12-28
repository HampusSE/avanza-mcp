@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || goto :missing
where npm.cmd >nul 2>nul || goto :missing
title Avanza MCP - demo
echo Kontrollerar installationen...
node.exe src\demo-setup.mjs
if errorlevel 2 goto :missing
if errorlevel 1 (
  echo Installerar projektets paket...
  call npm.cmd ci --ignore-scripts --no-fund || goto :failed
)
echo Startar demot med fiktiva pengar...
call npm.cmd run demo -- --open || goto :failed
exit /b 0
:missing
echo Installera Node.js 24.14 eller senare med npm via https://nodejs.org/
echo Starta sedan den har filen igen.
:failed
pause
exit /b 1
