#!/bin/bash
# Start the DSH Chrome Bridge (idempotent).
cd "$(dirname "$0")"

if [ -f bridge.pid ]; then
  kill "$(cat bridge.pid)" 2>/dev/null
  sleep 0.3
fi
OLD=$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null)
if [ -n "$OLD" ]; then
  kill $OLD 2>/dev/null
  sleep 0.4
fi

nohup python3 bridge.py > bridge.log 2>&1 &
echo $! > bridge.pid
sleep 0.8
echo "pid $(cat bridge.pid):"
curl -s --max-time 2 http://127.0.0.1:8787/health
echo
