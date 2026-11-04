@echo off
rem MOCK 모드(가짜 직원)로 실행
cd /d "%~dp0"
node server\launcher.js start --mock
