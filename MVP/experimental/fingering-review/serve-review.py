#!/usr/bin/env python3
"""Serve the review archive and the unmodified Play12 game on one origin."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import ssl
import webbrowser

REVIEW = "/MVP/experimental/fingering-review/"

class ReviewFiles(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Content-Security-Policy", "worker-src 'none'; frame-ancestors 'self'")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument("--port", type=int, default=8786)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--cert", type=Path)
    parser.add_argument("--key", type=Path)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    if args.bind != "127.0.0.1" and (not args.cert or not args.key):
        parser.error("Remote browsers require a trusted HTTPS certificate and key.")
    if not (args.root / "MVP/renderer/playback.html").is_file():
        parser.error("Play12 runtime files are missing.")
    server = ThreadingHTTPServer((args.bind, args.port), partial(ReviewFiles, directory=args.root))
    scheme = "http"
    if args.cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args.cert, args.key)
        server.socket = context.wrap_socket(server.socket, server_side=True)
        scheme = "https"
    address = f"{scheme}://{args.bind}:{server.server_port}{REVIEW}"
    print(address, flush=True)
    if not args.no_open:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__ == "__main__":
    main()
