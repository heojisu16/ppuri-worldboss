#!/bin/sh
# 화면 검증 한 번 돌리기: 로컬 서버를 새로 띄우고(저장 내용 초기화) 브라우저 검증을 실행한다.
cd "$(dirname "$0")/.."
pkill -f tests/devserver.mjs 2>/dev/null
node --experimental-strip-types tests/devserver.mjs > /tmp/dev.log 2>&1 &
sleep 2
/usr/bin/python3 tests/ui_test.py 2>&1 | grep -v "^    \|^  File\|^  - \|^Call log\|^Traceback"
