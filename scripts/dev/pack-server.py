"""Serves an offline pack folder (graph.bin, terrain.bin) with CORS, for the junction view audit."""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    folder = sys.argv[1]
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 5200
    ThreadingHTTPServer(('127.0.0.1', port), partial(Handler, directory=folder)).serve_forever()
