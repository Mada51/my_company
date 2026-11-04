#!/bin/sh
# 서버를 백그라운드로 실행 (macOS / Linux)
cd "$(dirname "$0")" && node server/launcher.js start "$@"
