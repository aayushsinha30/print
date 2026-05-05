@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
set "ROOT=%~dp0"
set "SHORTCUT=%USERPROFILE%\Desktop\Printyan.lnk"
title Printyan Installer
echo ==========================================
echo           PRINTYAN COMPLETE SETUP
echo ==========================================
where node >nul 2>nul
if errorlevel 1 (
  where winget >nul 2>nul
  if errorlevel 1 (
    echo Node.js not found and winget unavailable. Install Node.js LTS and rerun.
    pause
    exit /b 1
  )
  winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
)
where npm >nul 2>nul
if errorlevel 1 (
  echo npm unavailable after Node setup. Rerun this installer once.
  pause
  exit /b 1
)
if not exist "%ROOT%.env" if exist "%ROOT%.env.example" copy "%ROOT%.env.example" "%ROOT%.env" >nul
call "%ROOT%scripts\download-qz-tray.bat"
cd /d "%ROOT%backend"
call npm install
if errorlevel 1 goto :fail
cd /d "%ROOT%desktop"
call npm install
if errorlevel 1 goto :fail
cd /d "%ROOT%"
> "%ROOT%run-printyan.bat" echo @echo off
>> "%ROOT%run-printyan.bat" echo setlocal
>> "%ROOT%run-printyan.bat" echo cd /d "%%~dp0backend"
>> "%ROOT%run-printyan.bat" echo start "Printyan Backend" cmd /k npm start
>> "%ROOT%run-printyan.bat" echo timeout /t 5 ^>nul
>> "%ROOT%run-printyan.bat" echo cd /d "%%~dp0desktop"
>> "%ROOT%run-printyan.bat" echo start "Printyan Desktop" cmd /k npm start
>> "%ROOT%run-printyan.bat" echo exit /b 0
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $sc=$ws.CreateShortcut('%SHORTCUT%'); $sc.TargetPath='%ROOT%run-printyan.bat'; $sc.WorkingDirectory='%ROOT%'; $sc.IconLocation='%SystemRoot%\System32\SHELL32.dll,220'; $sc.Save()"
call "%ROOT%run-printyan.bat"
exit /b 0
:fail
echo Installation failed.
pause
exit /b 1
