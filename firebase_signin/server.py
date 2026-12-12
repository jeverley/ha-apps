"""Tiny static server for the Firebase sign-in prototype app.

Serves the sign-in page for any GET (so it works at the ingress root or a
direct port), and accepts the resulting refresh token on POST ./token. The
token is printed to the app log and written to /share for convenience.
"""

import http.server
import json
import os

WWW = os.environ.get("POD_WWW", "/opt/www")
PORT = int(os.environ.get("POD_PORT", "8099"))
SHARE_FILE = "/share/firebase_refresh_token.txt"


class Handler(http.server.BaseHTTPRequestHandler):
    def _send(self, code, body, content_type):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        with open(os.path.join(WWW, "index.html"), "rb") as handle:
            self._send(200, handle.read(), "text/html; charset=utf-8")

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length else b""
        token = ""
        try:
            token = json.loads(raw).get("refreshToken", "")
        except Exception:  # noqa: BLE001 - prototype, any bad body is just ignored
            token = ""
        if token:
            print("FIREBASE_REFRESH_TOKEN:", token, flush=True)
            try:
                with open(SHARE_FILE, "w") as handle:
                    handle.write(token)
                print("Wrote", SHARE_FILE, flush=True)
            except Exception as err:  # noqa: BLE001
                print("Could not write /share:", err, flush=True)
        self._send(200, b'{"ok":true}', "application/json")

    def log_message(self, *args):  # keep the app log quiet
        pass


if __name__ == "__main__":
    print(f"Firebase sign-in prototype listening on {PORT}", flush=True)
    http.server.HTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
