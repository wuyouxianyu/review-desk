@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "NODE=node"
set "DESK34_PORT=17334"
"%NODE%" -e "require('node:sqlite')" >nul 2>&1
if errorlevel 1 (
  echo 请使用支持 node:sqlite 的 Node.js 24 或更新版本。
  pause
  exit /b 1
)
"%NODE%" server.mjs --open
if errorlevel 1 pause
