@echo off
chcp 65001 >nul
setlocal
title 从容应队 - 定制智能装备协同 AI Agent（工程评审台最终版）一键部署与启动
cd /d "%~dp0"

echo.
echo ====================================================================
echo   从容应队 · 定制智能装备协同 AI Agent（工程评审台最终版）
echo ====================================================================
echo.

if not exist "%~dp0start.ps1" goto :missing_files
if not exist "%~dp0backend\app\main.py" goto :missing_files

where powershell.exe >nul 2>&1
if errorlevel 1 goto :missing_ps

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" -AutoSetup
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" goto :failed

echo.
echo 服务已安全停止。
pause
exit /b 0

:missing_files
echo [错误] 未找到 start.ps1 或 backend\app\main.py！
echo.
echo 请先将整个 .zip 压缩包完整解压到本地文件夹，
echo 切勿在压缩包预览窗口中直接双击本脚本！
echo.
pause
exit /b 1

:missing_ps
echo [错误] 当前系统未找到 powershell.exe，无法执行启动脚本。
echo.
pause
exit /b 1

:failed
echo.
echo [提示] 启动未完成（错误码：%EXIT_CODE%），请查看上方红色提示信息或截图反馈。
echo.
pause
exit /b %EXIT_CODE%
