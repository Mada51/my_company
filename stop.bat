@echo off
rem 서버와 실행 중인 직원 프로세스 종료
cd /d "%~dp0"
node server\launcher.js stop
pause
