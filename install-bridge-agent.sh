#!/bin/bash
# install-bridge-agent.sh —— 把 chrome-bridge 装成 macOS launchd 常驻服务
#
# launchd 启动的进程读 ~/Documents 会被 macOS 目录隐私保护拒绝，
# 所以 bridge.py 先复制到 ~/.local/bin 再跑。
#
# 用法：bash install-bridge-agent.sh
set -eu

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="$HOME/.local/bin"
DEST="$DEST_DIR/chrome-bridge.py"
PLIST_DST="$HOME/Library/LaunchAgents/local.chrome-bridge.plist"
LABEL="local.chrome-bridge"
PY="$(command -v python3 || true)"

if [ -z "$PY" ]; then
  echo "error: 找不到 python3" >&2
  exit 1
fi

mkdir -p "$DEST_DIR" "$HOME/Library/LaunchAgents"
install -m 755 "$HERE/bridge.py" "$DEST"

cat > "$PLIST_DST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PY</string>
    <string>$DEST</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>/tmp/chrome-bridge.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/chrome-bridge.err</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ -f "$HERE/bridge.pid" ]; then
  kill "$(cat "$HERE/bridge.pid")" 2>/dev/null || true
fi
OLD=$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null || true)
if [ -n "$OLD" ]; then
  kill $OLD 2>/dev/null || true
  sleep 0.5
fi

launchctl bootstrap "gui/$(id -u)" "$PLIST_DST"
launchctl enable "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl kickstart -k "gui/$(id -u)/$LABEL" 2>/dev/null || true

sleep 2
echo "--- health ---"
curl -s --max-time 3 http://127.0.0.1:8787/health || echo "8787 没起来 —— 看 /tmp/chrome-bridge.err"
echo
