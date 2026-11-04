#!/bin/sh
# 서버와 실행 중인 직원 프로세스 종료
cd "$(dirname "$0")" && node server/launcher.js stop
