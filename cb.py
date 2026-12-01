#!/usr/bin/env python3
"""DSH Chrome Bridge 小命令行：cb.py eval 'js' / cb.py shot out.png / cb.py open url / cb.py tabs

桥是 chrome-bridge/bridge.py（127.0.0.1:8787），命令在 Chrome 当前标签页里执行。
"""
import base64
import json
import sys
import urllib.request

BASE = "http://127.0.0.1:8787"


def call(cmd, args=None, timeout=120):
    body = json.dumps({"cmd": cmd, "args": args or {}, "timeout": timeout}).encode()
    req = urllib.request.Request(BASE + "/cmd", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout + 5) as r:
        return json.loads(r.read().decode())


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    cmd = sys.argv[1]
    if cmd == "eval":
        out = call("eval", {"code": sys.argv[2]})
    elif cmd == "shot":
        out = call("screenshot", {})
        if out.get("ok"):
            data = out["data"]
            if isinstance(data, dict):
                data = data.get("base64") or data.get("dataUrl") or data.get("data")
            if isinstance(data, str) and data.startswith("data:"):
                data = data.split(",", 1)[1]
            with open(sys.argv[2], "wb") as f:
                f.write(base64.b64decode(data))
            print(json.dumps({"ok": True, "file": sys.argv[2]}))
            return 0
    elif cmd == "open":
        out = call("open", {"url": sys.argv[2]})
    elif cmd == "tabs":
        out = call("tabs", {})
    elif cmd == "use":
        needle = sys.argv[2] if len(sys.argv) > 2 else "8101"
        tabs = call("tabs", {}).get("data") or []
        hit = next((t for t in tabs if str(t.get("id")) == needle), None) or next(
            (t for t in tabs if needle in (t.get("url") or "")), None)
        if not hit:
            print("no tab matching", needle)
            return 1
        out = call("activate", {"tabId": hit["id"]})
    else:
        print("unknown cmd", cmd)
        return 2
    print(json.dumps(out, ensure_ascii=False)[:4000])
    return 0 if out.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
