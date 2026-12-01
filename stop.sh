#!/bin/bash
cd "$(dirname "$0")"
if [ -f bridge.pid ]; then kill "$(cat bridge.pid)" 2>/dev/null; fi
OLD=$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null)
if [ -n "$OLD" ]; then kill $OLD 2>/dev/null; fi
rm -f bridge.pid
echo "bridge stopped"
