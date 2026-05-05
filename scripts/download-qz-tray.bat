@echo off
setlocal
cd /d "%~dp0"
set "OUT=%~dp0qz-tray-installer.exe"
echo Downloading official QZ Tray Windows installer...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://qz.io/download/' -UseBasicParsing | Out-File qz-download.html -Encoding utf8; $html = Get-Content qz-download.html -Raw; $m = [regex]::Match($html, 'https://github.com/qzind/tray/releases/download/[^\"\'']+\.exe'); if(-not $m.Success){ throw 'Installer link not found'; } Invoke-WebRequest -Uri $m.Value -OutFile 'qz-tray-installer.exe'; Write-Host 'Downloaded to qz-tray-installer.exe'; exit 0 } catch { Write-Host $_.Exception.Message; exit 1 }"
if exist "%OUT%" (
  echo Running QZ Tray installer silently...
  start /wait "" "%OUT%" /S
) else (
  echo Failed to download QZ Tray installer.
  exit /b 1
)
