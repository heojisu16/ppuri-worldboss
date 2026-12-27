#!/bin/sh
# 사용법 페이지(guide.html, guide/)를 지금 화면 기준으로 다시 만든다.
cd "$(dirname "$0")/.."
pkill -f tests/devserver.mjs 2>/dev/null
node --experimental-strip-types tests/devserver.mjs > /tmp/dev.log 2>&1 &
sleep 2
/usr/bin/python3 tests/make_guide.py
pkill -f tests/devserver.mjs 2>/dev/null
