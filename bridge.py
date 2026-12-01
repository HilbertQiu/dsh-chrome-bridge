#!/usr/bin/env python3
# DSH Chrome Bridge - relays commands from DeepSeek Harness to the Chrome extension.
# Stdlib only. The extension long-polls /poll, executes, and POSTs back to /result.
import json
import os
import queue
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

HOST = "127.0.0.1"
PORT = int(os.environ.get("DSH_BRIDGE_PORT", "8787"))

_lock = threading.Lock()
_pending = queue.Queue()
_results = {}
_events = {}
_state = {"last_poll": 0.0, "last_result": 0.0, "polls": 0, "commands": 0, "started": time.time()}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "DSHBridge/1.0"

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, obj):
        body = b"" if obj is None else json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            return {}

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        p = urlparse(self.path)
        q = parse_qs(p.query)
        if p.path == "/health":
            with _lock:
                st = dict(_state)
            st["ok"] = True
            st["ext_age_ms"] = int((time.time() - st["last_poll"]) * 1000) if st["last_poll"] else None
            st["uptime_s"] = int(time.time() - st["started"])
            self._send(200, st)
            return
        if p.path == "/poll":
            wait = float((q.get("wait") or ["25"])[0])
            with _lock:
                _state["last_poll"] = time.time()
                _state["polls"] += 1
            try:
                job = _pending.get(timeout=wait)
            except queue.Empty:
                self._send(204, None)
                return
            self._send(200, job)
            return
        self._send(404, {"error": "not found"})

    def do_POST(self):
        p = urlparse(self.path)
        body = self._body()
        if p.path == "/cmd":
            cmd = body.get("cmd")
            args = body.get("args") or {}
            timeout = float(body.get("timeout") or 120)
            if not cmd:
                self._send(400, {"ok": False, "error": "missing cmd"})
                return
            jid = uuid.uuid4().hex[:12]
            ev = threading.Event()
            with _lock:
                _events[jid] = ev
                _state["commands"] += 1
            _pending.put({"id": jid, "cmd": cmd, "args": args})
            got = ev.wait(timeout)
            with _lock:
                res = _results.pop(jid, None)
                _events.pop(jid, None)
            if not got or res is None:
                self._send(504, {
                    "ok": False,
                    "id": jid,
                    "error": "timeout: no reply from Chrome extension. Check that Chrome is running and the extension is enabled.",
                })
                return
            res["id"] = jid
            self._send(200, res)
            return
        if p.path == "/result":
            jid = body.get("id")
            with _lock:
                _results[jid] = {
                    "ok": bool(body.get("ok")),
                    "data": body.get("data"),
                    "error": body.get("error"),
                }
                _state["last_result"] = time.time()
                ev = _events.get(jid)
            if ev:
                ev.set()
            self._send(200, {"received": True})
            return
        self._send(404, {"error": "not found"})


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    print("DSH Chrome Bridge listening on http://%s:%d" % (HOST, PORT), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
