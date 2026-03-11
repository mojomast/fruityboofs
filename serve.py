#!/usr/bin/env python3
"""
Simple HTTPS server for Fruity Boofs.
AudioWorklet requires a secure context (HTTPS or localhost).
Uses self-signed cert -- accept the browser warning on first visit.

Usage:
    python3 serve.py [port]
    Default port: 8460
"""

import http.server
import ssl
import sys
import os

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8460
BIND = "0.0.0.0"
CERTFILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cert.pem")
KEYFILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "key.pem")

os.chdir(os.path.dirname(os.path.abspath(__file__)))

context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(CERTFILE, KEYFILE)

server = http.server.HTTPServer((BIND, PORT), http.server.SimpleHTTPRequestHandler)
server.socket = context.wrap_socket(server.socket, server_side=True)

print(f"Serving Fruity Boofs over HTTPS on port {PORT}")
print(f"  Local:     https://localhost:{PORT}")
print(f"  Tailscale: https://100.72.41.9:{PORT}")
print(f"  (Accept the self-signed cert warning in your browser)")
print()

try:
    server.serve_forever()
except KeyboardInterrupt:
    print("\nShutting down.")
    server.shutdown()
