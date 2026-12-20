#!/usr/bin/env python3
"""Navigation – kleiner Server für den Mini-PC im Auto.

Liefert die Oberfläche aus und reicht die Position einer USB-GPS-Maus (über gpsd)
unter /gps weiter. Nur Python-Standardbibliothek.

  python3 server.py          # nur auf diesem Gerät erreichbar: http://localhost:8080
  python3 server.py --lan    # auch für andere Geräte im Netz (der Standort ist dann dort abrufbar)
  python3 server.py --allow-host karten.example.org   # eigenen Server zusätzlich erlauben (mehrfach möglich)
  chromium --kiosk --app=http://localhost:8080
"""
import json
import os
import re
import socket
import sys
import threading
import time
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = 8080
GPSD = ("127.0.0.1", 2947)
LAN = "--lan" in sys.argv
# Server, die die Oberfläche erreichen darf. Eigene Server zusätzlich mit --allow-host NAME freigeben.
HOSTS = ["tiles.openfreemap.org", "photon.komoot.io", "valhalla1.openstreetmap.de", "overpass-api.de", "nominatim.openstreetmap.org", "s3.amazonaws.com"]
for i, arg in enumerate(sys.argv):
    if arg == "--allow-host" and i + 1 < len(sys.argv) and re.fullmatch(r"[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?", sys.argv[i + 1]):
        HOSTS.append(sys.argv[i + 1])
SOURCES = " ".join("https://" + h for h in HOSTS)
CSP = f"connect-src 'self' {SOURCES}; img-src 'self' data: blob: {SOURCES}; webrtc 'block'"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)
AUTOBAHN = re.compile(r"^/autobahn/(A\d{1,3})/services/(warning|closure|roadworks)$")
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
    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", CSP)   # ergänzt die Regel in navi.html um die feste Serverliste
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if not LAN and host not in ("localhost", "127.0.0.1"):
            self.send_error(403)   # fremder Hostname: Schutz vor DNS-Rebinding
            return
        path = self.path.split("?")[0]
        if path == "/gps":
            age = time.time() - fix["ts"] if fix else 1e9
            fresh = age < 30   # die Oberfläche entscheidet anhand des Alters
            body = json.dumps({**fix, "age": int(age * 1000), "t": fix["ts"]}).encode() if fresh else b""
            self.send_response(200 if fresh else 204)
            self.send_header("X-Nav-GPS", "1")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        m = AUTOBAHN.match(path)
        if m:
            # Feste Zieladresse, nur diese drei Listen: kein offener Proxy
            url = f"https://verkehr.autobahn.de/o/autobahn/{m.group(1)}/services/{m.group(2)}"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Navigation", "Accept": "application/json"})
                with OPENER.open(req, timeout=8) as r:
                    body = r.read(4_000_000)
            except Exception:
                self.send_error(502)
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path in ("/", ""):
            self.path = "/navi.html"
        elif not path.endswith((".html", ".js", ".css", ".woff2")) or "/." in path:
            self.send_error(404)   # nur die Dateien der Oberfläche, nichts anderes aus dem Ordner
            return
        super().do_GET()

    def list_directory(self, path):
        self.send_error(404)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    host = "0.0.0.0" if LAN else "127.0.0.1"
    threading.Thread(target=gpsd_reader, daemon=True).start()
    print(f"Navigation läuft auf http://localhost:{PORT}" + (" (im Netz erreichbar)" if host != "127.0.0.1" else ""))
    ThreadingHTTPServer((host, PORT), Handler).serve_forever()
