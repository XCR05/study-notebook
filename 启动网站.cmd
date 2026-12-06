@echo off
chcp 65001 >nul
title 学习笔记本 · 线上平台
cd /d "%~dp0"

echo.
echo  学习笔记本 · 线上平台模式
echo  ------------------------------------------------------------
echo   启动前请确认 PostgreSQL 已运行，并且 .env 中 DATABASE_URL 正确。
echo   本地开发可先另开窗口运行：npm run db:start
echo  ------------------------------------------------------------
echo.

where node >nul 2>nul
if %errorlevel%==0 goto run

set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if exist "%NODE_EXE%" goto runbundled

echo  未找到 Node.js，请安装 Node.js 20 或更高版本：https://nodejs.org/
pause
exit /b 1

:run
node server\index.js
goto done

:runbundled
"%NODE_EXE%" server\index.js

:done
echo.
echo 服务已停止。
pause
