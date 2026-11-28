@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Balance Guard
node src\index.mjs
pause
