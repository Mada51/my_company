@echo off
rem 서버를 백그라운드로 실행. 창은 바로 닫힘
cd /d "%~dp0"
node server\launcher.js start %*
