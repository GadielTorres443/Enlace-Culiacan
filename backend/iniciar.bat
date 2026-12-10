@echo off
cd /d "%~dp0"
set "DB_PATH=C:\EnlaceData\enlace_culiacan.db"
node --no-warnings server.mjs
