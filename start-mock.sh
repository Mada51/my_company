#!/bin/sh
# MOCK 모드(가짜 직원)로 실행
cd "$(dirname "$0")" && node server/launcher.js start --mock "$@"
