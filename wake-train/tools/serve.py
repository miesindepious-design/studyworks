#!/usr/bin/env python3
"""Local recorder + bench server.

  http://localhost:8770/         recorder — click a tab, say the phrase, repeat
  http://localhost:8770/test.html  live bench — mic in, both scores out

Clips land straight in data/<label>/ as 16 kHz mono wav, ready for train.py.
Nothing leaves the machine.

    python tools/serve.py [--port 8770]
"""
import argparse
import http.server
import json
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

ROOT = C.PKG


def labels(cfg):
    return cfg["positives"] + cfg["negatives"]


class Handler(http.server.SimpleHTTPRequestHandler):
    cfg = None

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass

    def _json(self, obj):
        body = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/config.json"):
            return self._json({k: v for k, v in self.cfg.items() if not k.startswith("_")})
        if self.path.startswith("/stats"):
            out = {}
            for lb in labels(self.cfg):
                d = os.path.join(ROOT, "data", lb)
                out[lb] = len([f for f in os.listdir(d) if f.endswith(".wav")]) if os.path.isdir(d) else 0
            return self._json(out)
        if self.path in ("/", ""):
            self.path = "/web/index.html"
        elif self.path.startswith("/test"):
            self.path = "/web/test.html"
        return super().do_GET()

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        label = q.get("label", ["clip"])[0]
        if label not in labels(self.cfg):
            self.send_error(400, "bad label")
            return
        n = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(n)
        if len(body) < 1000:
            self.send_error(400, "too small")
            return
        d = os.path.join(ROOT, "data", label)
        os.makedirs(d, exist_ok=True)
        idx = len([f for f in os.listdir(d) if f.endswith(".wav")])
        with open(os.path.join(d, f"{idx:04d}.wav"), "wb") as f:
            f.write(body)
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8770)
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    Handler.cfg = C.load_config(args.config)
    with http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as srv:
        print(f"recorder  http://localhost:{args.port}/")
        print(f"bench     http://localhost:{args.port}/test")
        print("ctrl-c to stop")
        srv.serve_forever()


if __name__ == "__main__":
    main()
