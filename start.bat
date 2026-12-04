@powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Location -LiteralPath '%~dp0'; & '%~dp0scripts\update-npm-tools.ps1'" || exit /b
start "" /D "%~dp0" "%~dp0tools\node-v26.13.1-win-x64\node.exe" "server\scripts\main.js"
start "" "http://localhost:3000"
