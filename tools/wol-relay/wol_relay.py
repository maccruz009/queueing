"""
MMG Queue — Wake-on-LAN relay (runs on the Windows host).

Why: the queue app runs inside Docker Desktop, whose containers sit on a
private network. Broadcast "magic packets" sent from there never reach the
LAN. This tiny relay runs on Windows (which IS on the LAN) and sends the
packet on the app's behalf.

    POST http://127.0.0.1:8025/wake   {"mac": "3C:7C:3F:12:AB:9E", "ip": "192.168.30.61"}
    header X-Relay-Token: <token from wol_relay.token>
    GET  http://127.0.0.1:8025/health

Only listens on 127.0.0.1 (the app reaches it through Docker Desktop's
host.docker.internal), and every request needs the shared token.
Standard library only; start it with start-wol-relay.bat.
"""

import ipaddress
import json
import logging
import os
import re
import secrets
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
TOKEN_FILE = os.path.join(HERE, "wol_relay.token")
LOG_FILE = os.path.join(HERE, "wol_relay.log")
HOST = os.environ.get("WOL_RELAY_HOST", "127.0.0.1")
PORT = int(os.environ.get("WOL_RELAY_PORT", "8025"))
WOL_PORTS = (9, 7)

logging.basicConfig(filename=LOG_FILE, level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("wol-relay")


def load_token() -> str:
    if not os.path.exists(TOKEN_FILE):
        with open(TOKEN_FILE, "w", encoding="ascii") as f:
            f.write(secrets.token_hex(24))
    with open(TOKEN_FILE, encoding="ascii") as f:
        return f.read().strip()


def magic_packet(mac: str) -> bytes:
    hexmac = re.sub(r"[^0-9A-Fa-f]", "", mac)
    if len(hexmac) != 12:
        raise ValueError("MAC address must have 12 hex digits")
    return b"\xff" * 6 + bytes.fromhex(hexmac) * 16


def local_ipv4s() -> list:
    addrs = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            addrs.add(info[4][0])
    except OSError:
        pass
    return sorted(a for a in addrs if not a.startswith("127."))


def send(mac: str, ip: str | None) -> list:
    """Send from every local address in the TV's /24 (so it leaves the right NIC),
    to that subnet's broadcast and to 255.255.255.255, on UDP 9 and 7."""
    packet = magic_packet(mac)
    net = ipaddress.ip_network(f"{ip}/24", strict=False) if ip else None
    sources = [a for a in local_ipv4s() if net and ipaddress.ip_address(a) in net] or local_ipv4s() or [""]
    targets = ([str(net.broadcast_address)] if net else []) + ["255.255.255.255"]
    sent = []
    for src in sources:
        for dst in targets:
            for port in WOL_PORTS:
                s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                try:
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                    s.bind((src, 0))
                    s.sendto(packet, (dst, port))
                    sent.append(f"{src or '*'}->{dst}:{port}")
                except OSError as e:
                    log.warning("send %s->%s:%s failed: %s", src, dst, port, e)
                finally:
                    s.close()
    return sent


class Handler(BaseHTTPRequestHandler):
    server_version = "MMGWolRelay/1.0"

    def _json(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _authorized(self) -> bool:
        return secrets.compare_digest(self.headers.get("X-Relay-Token", ""), self.server.token)

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True, "addresses": local_ipv4s()})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/wake":
            return self._json(404, {"error": "not found"})
        if not self._authorized():
            log.warning("rejected request without a valid token from %s", self.client_address[0])
            return self._json(401, {"error": "bad token"})
        try:
            length = min(int(self.headers.get("Content-Length", "0")), 4096)
            body = json.loads(self.rfile.read(length) or b"{}")
            sent = send(str(body.get("mac", "")), body.get("ip") or None)
        except (ValueError, json.JSONDecodeError) as e:
            return self._json(422, {"error": str(e)})
        log.info("wake %s (ip %s) -> %s", body.get("mac"), body.get("ip"), ", ".join(sent))
        self._json(200 if sent else 502, {"sent": sent})

    def log_message(self, fmt, *args):  # keep stdout quiet; we log to the file
        pass


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.token = load_token()
    log.info("listening on %s:%s, local addresses %s", HOST, PORT, local_ipv4s())
    print(f"MMG WoL relay listening on http://{HOST}:{PORT} (token in {TOKEN_FILE})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
