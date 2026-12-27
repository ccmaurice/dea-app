"""Launch the local IB MYP Design ePortfolio Studio (stdlib only, no installs).

Usage:
    python start_app.py
"""

from __future__ import annotations

import functools
import http.server
import socket
import socketserver
import webbrowser
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent / "app"


def find_free_port(preferred: int = 8000) -> int:
    for port in (preferred, *range(8001, 8020)):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    return preferred


def main() -> int:
    port = find_free_port(8000)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(APP_DIR))
    socketserver.TCPServer.allow_reuse_address = True

    url = f"http://localhost:{port}"
    print(f"IB Design ePortfolio Studio running at: {url}")
    print("Press Ctrl+C to stop.")
    print("\nTip for Local Ollama AI mode (Windows PowerShell):")
    print('  $env:OLLAMA_ORIGINS="http://localhost:' + str(port) + '"; ollama serve')

    try:
        with socketserver.TCPServer(("127.0.0.1", port), handler) as httpd:
            webbrowser.open(url)
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
