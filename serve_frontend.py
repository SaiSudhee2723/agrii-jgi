import http.server
import http.client
import socket
import os
import gzip
import mimetypes
import urllib.parse

PORT = 8080
BACKEND_HOST = "127.0.0.1"
BACKEND_PORT = 8001
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

PROXY_PREFIXES = ("/api/", "/predict-npk", "/health", "/docs", "/redoc", "/openapi.json")
HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "host",
}


def get_lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


class ThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class GeosenseHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        if not getattr(self, "_proxied", False):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        super().end_headers()

    def _should_proxy(self):
        parsed_path = self.path.split("?")[0]
        return any(parsed_path == p or parsed_path.startswith(p) for p in PROXY_PREFIXES)

    def _proxy_request(self, method):
        self._proxied = True
        length = int(self.headers.get("Content-Length", "0") or 0)
        body = self.rfile.read(length) if length > 0 else None

        fwd_headers = {}
        for k, v in self.headers.items():
            if k.lower() not in HOP_BY_HOP_HEADERS:
                fwd_headers[k] = v
        fwd_headers["Host"] = f"{BACKEND_HOST}:{BACKEND_PORT}"

        conn = None
        try:
            conn = http.client.HTTPConnection(BACKEND_HOST, BACKEND_PORT, timeout=90)
            conn.request(method, self.path, body=body, headers=fwd_headers)
            resp = conn.getresponse()
            resp_body = resp.read()

            self.send_response(resp.status, resp.reason)
            for k, v in resp.getheaders():
                if k.lower() not in HOP_BY_HOP_HEADERS and k.lower() != "content-length":
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(resp_body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if method != "HEAD" and resp_body:
                self.wfile.write(resp_body)
        except Exception as exc:
            err_payload = f'{{"detail":"Backend proxy error: {str(exc)}"}}'.encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(err_payload)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if method != "HEAD":
                self.wfile.write(err_payload)
        finally:
            if conn:
                try:
                    conn.close()
                except Exception:
                    pass

    def do_GET(self):
        if self._should_proxy():
            return self._proxy_request("GET")

        parsed_path = self.path.split("?")[0].rstrip("/")
        if parsed_path == "/favicon.ico" and not os.path.exists(os.path.join(DIRECTORY, "favicon.ico")):
            self.send_response(204)
            self.end_headers()
            return
        if parsed_path == "":
            self.path = "/index.html"
        elif parsed_path == "/login":
            self.path = "/login.html"
        elif parsed_path == "/register":
            self.path = "/register.html"
        elif parsed_path == "/dashboard":
            self.path = "/dashboard.html"
        elif parsed_path == "/auth/callback":
            self.path = "/auth/callback.html"
        elif not os.path.splitext(parsed_path)[1]:
            potential_html = os.path.join(DIRECTORY, parsed_path.lstrip("/") + ".html")
            if os.path.exists(potential_html):
                self.path = parsed_path + ".html"

        clean_path = self.path.split("?")[0].lstrip("/")
        full_path = os.path.realpath(os.path.join(DIRECTORY, clean_path))
        accept_enc = self.headers.get("Accept-Encoding", "")
        ext = os.path.splitext(full_path)[1].lower()
        compressible = ext in (".html", ".css", ".js", ".json", ".svg", ".txt", ".xml")

        if (
            "gzip" in accept_enc
            and compressible
            and full_path.startswith(os.path.realpath(DIRECTORY))
            and os.path.isfile(full_path)
        ):
            try:
                with open(full_path, "rb") as f:
                    raw = f.read()
                if len(raw) >= 1024:
                    compressed = gzip.compress(raw, compresslevel=6)
                    ctype, _ = mimetypes.guess_type(full_path)
                    self.send_response(200)
                    self.send_header("Content-Type", ctype or "application/octet-stream")
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Vary", "Accept-Encoding")
                    self.send_header("Content-Length", str(len(compressed)))
                    self.end_headers()
                    self.wfile.write(compressed)
                    return
            except Exception:
                pass

        return super().do_GET()

    def do_POST(self):
        if self._should_proxy():
            return self._proxy_request("POST")
        self.send_error(405, "Method Not Allowed")

    def do_PUT(self):
        if self._should_proxy():
            return self._proxy_request("PUT")
        self.send_error(405, "Method Not Allowed")

    def do_PATCH(self):
        if self._should_proxy():
            return self._proxy_request("PATCH")
        self.send_error(405, "Method Not Allowed")

    def do_DELETE(self):
        if self._should_proxy():
            return self._proxy_request("DELETE")
        self.send_error(405, "Method Not Allowed")

    def do_OPTIONS(self):
        if self._should_proxy():
            return self._proxy_request("OPTIONS")
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.end_headers()


if __name__ == "__main__":
    lan_ip = get_lan_ip()
    with ThreadingHTTPServer(("0.0.0.0", PORT), GeosenseHandler) as httpd:
        print(f"Geosense Frontend running at http://localhost:{PORT}")
        print(f"Geosense Mobile / LAN URL:   http://{lan_ip}:{PORT}")
        httpd.serve_forever()
