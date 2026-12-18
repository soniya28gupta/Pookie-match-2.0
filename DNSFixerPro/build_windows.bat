@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo Python was not found on PATH. Install Python 3.10+ and add it to PATH.
  exit /b 1
)

python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo Python 3.10 or newer is required.
  exit /b 1
)

if not exist .venv\Scripts\python.exe python -m venv .venv
if errorlevel 1 exit /b %errorlevel%

.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 exit /b %errorlevel%

.venv\Scripts\python.exe -m PyInstaller --noconfirm --clean --onefile --windowed --name DNSFixerPro --collect-all PySide6 main.py
if errorlevel 1 exit /b %errorlevel%

echo Build complete: dist\DNSFixerPro.exe
endlocal
