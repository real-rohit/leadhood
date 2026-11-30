# Static server for the GLB check pages + PUT /thumbs/<name>.webp saves a rendered thumbnail.
import http.server, os, sys, re
ROOT, OUT = sys.argv[1], sys.argv[2]
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def do_PUT(self):
        m = re.fullmatch(r'/thumbs/([a-zA-Z0-9_-]+\.webp)', self.path)
        if not m: self.send_response(400); self.end_headers(); return
        data = self.rfile.read(int(self.headers['Content-Length']))
        open(os.path.join(OUT, m.group(1)), 'wb').write(data)
        self.send_response(204); self.end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 8766), H).serve_forever()
