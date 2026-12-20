#!/usr/bin/env python3
"""Kurs – kleiner Server für den Mini-PC im Auto.

Liefert navi.html aus und reicht die Position einer USB-GPS-Maus (über gpsd)
unter /gps an die Oberfläche weiter. Nur Python-Standardbibliothek.

  sudo dnf install gpsd   (bzw. apt install gpsd)   # GPS-Maus anstecken
  python3 server.py                                  # http://localhost:8080
  chromium --kiosk --app=http://localhost:8080       # Vollbild auf dem Display
"""
import json
import os
import socket
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = 8080
GPSD = ("127.0.0.1", 2947)
fix = {}  # letzte bekannte Position


def gpsd_reader():
    """Hält die Verbindung zu gpsd offen und merkt sich den letzten Fix."""
    while True:
        try:
            with socket.create_connection(GPSD, timeout=10) as s:
                s.sendall(b'?WATCH={"enable":true,"json":true}\n')
                for line in s.makefile("r", encoding="utf-8", errors="replace"):
                    try:
                        m = json.loads(line)
                    except ValueError:
                        continue
                    if m.get("class") == "TPV" and m.get("mode", 0) >= 2 and "lat" in m:
                        fix.update(
                            lat=m["lat"], lon=m["lon"],
                            speed=m.get("speed"),      # m/s
                            heading=m.get("track"),    # Grad
                            acc=m.get("eph", 10), ts=time.time(),
                        )
        except OSError:
            pass
        time.sleep(3)


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] == "/gps":
            fresh = fix and time.time() - fix["ts"] < 5
            body = json.dumps(fix).encode() if fresh else b""
            self.send_response(200 if fresh else 204)
            self.send_header("X-Kurs-GPS", "1")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path in ("/", ""):
            self.path = "/navi.html"
        super().do_GET()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    threading.Thread(target=gpsd_reader, daemon=True).start()
    print(f"Kurs läuft auf http://localhost:{PORT}")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
