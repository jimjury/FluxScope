@echo off
setlocal
cd /d "%~dp0"
if not "%~1"=="" goto custom
if exist "F:\Anaconda\envs\torch_env\python.exe" (
  "F:\Anaconda\envs\torch_env\python.exe" -B main.py serve
  goto done
)
py -3 --version >nul 2>nul
if not errorlevel 1 (
  py -3 -B main.py serve
  goto done
)
python --version >nul 2>nul
if not errorlevel 1 (
  python -B main.py serve
  goto done
)
echo Python 3.8+ was not found.
echo Drag a python.exe onto this launcher, or run: python main.py serve
goto done
:custom
"%~1" -B main.py serve
:done
if errorlevel 1 pause
endlocal
