@echo off
cd /d "%~dp0.."
rem Si no hay un PostgreSQL escuchando en el puerto 5432, levanta el local de desarrollo.
rem Con una base externa (DATABASE_URL en .env) este paso no hace falta; no pasa nada si se ejecuta.
netstat -ano | findstr /R /C:":5432 .*LISTENING" >nul || (
  start "PostgreSQL local (no cerrar)" /min cmd /c npm run bd:local
  timeout /t 12 /nobreak >nul
)
npm start
