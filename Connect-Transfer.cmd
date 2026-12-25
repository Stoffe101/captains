@echo off
setlocal
node.exe --no-warnings "%~dp0companion.mjs"
if errorlevel 1 pause
