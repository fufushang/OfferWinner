"""Serve both real releases on loopback. Interrupt exactly one update response."""
import os
import sys
import threading
from pathlib import Path
from http.server import ThreadingHTTPServer

old, new, root = map(Path, sys.argv[1:])
repo = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(repo/"backend"))
os.environ.update(ACCOUNT_DB=str(root/"accounts.sqlite3"), ACCOUNT_PUBLIC_ORIGIN="", ACCOUNT_WEB_ROOT=str(repo))
import server
import windows_releases

releases = root/"releases"
server.initialize_database()
windows_releases.publish(old,releases)
cut = threading.Event()


class FixtureHandler(server.Handler):
    def do_GET(self):
        if self.path in ("/release/windows","/downloads/windows"):
            print("UPDATE "+self.path,flush=True)
        if self.path == "/downloads/windows" and cut.is_set():
            cut.clear()
            self.send_response(200)
            self.send_header("Content-Length",str(new.stat().st_size))
            self.end_headers()
            with new.open("rb") as source:
                chunk = source.read(1024*1024)
                self.wfile.write(chunk)
                self.wfile.flush()
            self.close_connection = True
            print("CUT "+str(len(chunk)),flush=True)
            return
        super().do_GET()


with ThreadingHTTPServer(("127.0.0.1",0),FixtureHandler) as httpd:
    threading.Thread(target=httpd.serve_forever,daemon=True).start()
    print("READY http://127.0.0.1:"+str(httpd.server_port),flush=True)
    for line in sys.stdin:
        if line.strip()=="publish":
            release = windows_releases.publish(new,releases)
            cut.set()
            print("PUBLISHED "+release["sha256"],flush=True)
        if line.strip()=="stop":
            break
    httpd.shutdown()
