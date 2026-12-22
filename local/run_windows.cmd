@echo off
setlocal
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv || goto failed
)
set "PY=.venv\Scripts\python.exe"
if not exist ".venv\accentmirror-ready" (
  echo Installing speech packages and downloading the models for local use.
  "%PY%" -m pip install -r local/requirements-asr.txt -r local/requirements-voice.txt || goto failed
  "%PY%" local/transcribe.py --download || goto failed
  "%PY%" local/render.py --download || goto failed
)
"%PY%" local/server.py --check || goto failed
if not exist ".venv\accentmirror-ready" type nul > ".venv\accentmirror-ready"
"%PY%" local/server.py
if errorlevel 1 goto failed
exit /b
:failed
echo Please check the message above. See local\LOCAL_SPEECH.md for manual setup with Python 3.12.
pause
exit /b 1
