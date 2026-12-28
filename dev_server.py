#!/usr/bin/env python3
"""Zero-dependency local dev server for Voxel Scout.

Usage:
  python3 dev_server.py [--port 4173] [--no-enemies]
"""

import argparse
import http.server
import json
import os
import socketserver
from urllib.parse import urlsplit

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
SCRIPT_MARKER = '<script type="module" src="./src/main.js"></script>'


class ReusableTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True


def make_handler(no_enemies: bool):
    dev_config_json = json.dumps({"noEnemies": bool(no_enemies)})

    class DevHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=ROOT_DIR, **kwargs)

        def do_GET(self):
            path = urlsplit(self.path).path
            if path in ("/", "/index.html"):
                index_path = os.path.join(ROOT_DIR, "index.html")
                with open(index_path, "r", encoding="utf-8") as f:
                    html = f.read()

                if no_enemies and SCRIPT_MARKER in html:
                    inject = f"<script>window.__DEV_CONFIG__ = {dev_config_json};</script>\n  {SCRIPT_MARKER}"
                    html = html.replace(SCRIPT_MARKER, inject, 1)

                payload = html.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(payload)
                return

            super().do_GET()

    return DevHandler


def main():
    parser = argparse.ArgumentParser(description="Start Voxel Scout local dev server.")
    parser.add_argument(
        "port_pos",
        nargs="?",
        type=int,
        help="Optional positional port number (default: 4173).",
    )
    parser.add_argument(
        "--port",
        "-p",
        type=int,
        default=None,
        help="Port to listen on (default: 4173).",
    )
    parser.add_argument(
        "--no-enemies",
        action="store_true",
        help="Start with all patrolling enemy NPCs disabled for easier testing.",
    )
    args = parser.parse_args()
    port = args.port if args.port is not None else (args.port_pos if args.port_pos is not None else 4173)

    handler = make_handler(no_enemies=args.no_enemies)
    mode_note = " [DEV: no enemies]" if args.no_enemies else ""
    with ReusableTCPServer(("0.0.0.0", port), handler) as httpd:
        print(f"Serving Voxel Scout on http://localhost:{port}/{mode_note}", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
