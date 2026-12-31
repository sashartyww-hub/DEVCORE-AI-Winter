@echo off
chcp 65001 >nul
cd /d "%~dp0"
title DEVCORE AI - WINTER 2027
where python >nul 2>nul
if errorlevel 1 (
  echo [DEVCORE] Python не знайдено. Встанови Python 3.11+ та увімкни Add Python to PATH.
  pause
  exit /b 1
)
echo.
echo  ==============================================
echo       DEVCORE AI  /  WINTER 2027
echo  ==============================================
echo.
echo  Запуск локального сайту...
echo  Вікно не закриється автоматично.
echo.
python -u server.py
if errorlevel 1 (
 echo.
 echo [DEVCORE] Сервер завершився з помилкою. Скопіюй текст вище.
 pause
)
