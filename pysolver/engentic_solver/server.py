"""The local helper: a small web server on this computer that the Engentic page talks to.

It answers only on 127.0.0.1. A request must come from a page of an allowed site (the browser says which in the
Origin header, and a page cannot change it), must name this computer in the Host header (that stops a hostile
site from reaching it through its own name pointing here), and must carry the token that only an allowed site
was given. A refused request gets no data.
"""
from __future__ import annotations

import hmac
import json
import os
import secrets
import re
import threading
from urllib.parse import parse_qs, urlsplit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Iterable, List, Optional

from . import __version__
from . import service
from .service import Sessions, solve_message

DEFAULT_PORT = 8765
DEFAULT_ORIGINS = ["https://engentic.tech", "https://www.engentic.tech", "http://localhost:3000"]
MAX_BODY_BYTES = 512 * 1024 * 1024


def allowed_origins(extra: Optional[Iterable[str]] = None) -> List[str]:
    origins = list(DEFAULT_ORIGINS)
    env = os.environ.get("ENGENTIC_ALLOWED_ORIGINS", "")
    origins += [o.strip().rstrip("/") for o in env.split(",") if o.strip()]
    origins += [o.rstrip("/") for o in (extra or [])]
    return origins


class Helper(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port: int = DEFAULT_PORT, origins: Optional[Iterable[str]] = None):
        self.origins = allowed_origins(origins)
        self.token = secrets.token_urlsafe(32)
        self.sessions = Sessions()
        self.solve_lock = threading.Lock()     # one solve at a time: NumPy work is already using the machine
        self.say = lambda text: None            # serve() sets this to print what is happening
        super().__init__(("127.0.0.1", port), _Handler)

    def handle_error(self, request, client_address):
        # A browser that opens a connection and closes it again is normal: say nothing about it.
        import sys
        if isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            return
        super().handle_error(request, client_address)

    @property
    def port(self) -> int:
        return self.server_address[1]


class _Handler(BaseHTTPRequestHandler):
    server: Helper
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):      # quiet: equations are the user's work
        pass

    # ── checks ───────────────────────────────────────────────────────────────
    def _host_ok(self) -> bool:
        host = (self.headers.get("Host") or "").lower()
        return host in (f"127.0.0.1:{self.server.port}", f"localhost:{self.server.port}")

    def _origin(self) -> Optional[str]:
        origin = self.headers.get("Origin")
        return origin if origin in self.server.origins else None

    def _cors(self, origin: str) -> List[tuple]:
        return [
            ("Access-Control-Allow-Origin", origin),
            ("Vary", "Origin"),
            ("Access-Control-Allow-Methods", "GET, POST, OPTIONS"),
            ("Access-Control-Allow-Headers", "Content-Type, X-Engentic-Token"),
            ("Access-Control-Allow-Private-Network", "true"),
            ("Access-Control-Max-Age", "600"),
        ]

    def _send(self, status: int, body: Optional[dict] = None, origin: Optional[str] = None):
        data = json.dumps(body, allow_nan=False).encode() if body is not None else b""
        self.send_response(status)
        if origin:
            for k, v in self._cors(origin):
                self.send_header(k, v)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _refuse(self, status: int = 403):
        self._send(status, {"error": "refused"})

    # ── requests ─────────────────────────────────────────────────────────────
    def do_OPTIONS(self):
        origin = self._origin()
        if not self._host_ok() or origin is None:
            return self._refuse()
        self._send(204, None, origin)

    def do_GET(self):
        origin = self._origin()
        if not self._host_ok() or origin is None:
            return self._refuse()
        if self.path.split("?")[0] == "/hello":
            page = (parse_qs(urlsplit(self.path).query).get("page") or [""])[0]
            page = re.sub(r"[^\x20-\x7e]", "", page)[:200]
            self.server.say(f"Page opened: {page if page.startswith('/') else '(page not named)'}   [{origin}]")
            self.server.say("Ready.")
            return self._send(200, {"name": "engentic-solver", "version": __version__, "token": self.server.token}, origin)
        self._send(404, {"error": "not found"}, origin)

    def do_POST(self):
        origin = self._origin()
        if not self._host_ok() or origin is None:
            return self._refuse()
        sent = self.headers.get("X-Engentic-Token") or ""
        if not hmac.compare_digest(sent.encode(), self.server.token.encode()):
            return self._refuse()
        if self.path.split("?")[0] != "/solve":
            return self._send(404, {"error": "not found"}, origin)
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return self._send(400, {"error": "bad length"}, origin)
        if length <= 0 or length > MAX_BODY_BYTES:
            return self._send(413 if length > 0 else 400, {"error": "bad size"}, origin)
        try:
            msg = json.loads(self.rfile.read(length))
        except ValueError:
            return self._send(400, {"error": "bad json"}, origin)
        try:
            with self.server.solve_lock:
                answer = solve_message(msg, self.server.sessions)
        except MemoryError:
            answer = {"type": "ERROR", "message": "The solver ran out of memory on this computer."}
        except Exception as err:             # a bug here must not look like an answer: the page falls back to the browser
            answer = {"type": "ERROR", "message": f"The Python solver failed: {type(err).__name__}: {err}"}
        self._send(200, _json_safe(answer), origin)


def _json_safe(x):
    """JSON has no NaN or Infinity: they are sent as the words the page already understands."""
    if isinstance(x, float):
        if x != x:
            return "NaN"
        if x in (float("inf"), float("-inf")):
            return "Infinity" if x > 0 else "-Infinity"
        return x
    if isinstance(x, dict):
        return {k: _json_safe(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_json_safe(v) for v in x]
    return x


def serve(port: int = DEFAULT_PORT, origins: Optional[Iterable[str]] = None) -> None:
    helper = Helper(port, origins)
    print(f"Engentic solver {__version__} is running on 127.0.0.1:{helper.port}.")
    print("Leave this window open. In Engentic, open a document, then Document > Properties, and check that the")
    print("Equation Solver is \"Python on Your Computer\" (or \"Automatic\", which uses this solver when it is running).")
    print("Allowed sites: " + ", ".join(helper.origins))
    helper.say = lambda text: print(text, flush=True)
    service.log = helper.say
    try:
        helper.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        helper.server_close()
