@echo off
REM Windows : lance tradingdata.fr (voir start.py). Double-cliquez ou tapez start.bat
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (py -3 start.py %*) else (python start.py %*)
pause
