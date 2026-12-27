import http.client
import json
import os
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import server


class DownloadHandoff(unittest.TestCase):
    def test_only_published_windows_archives_are_offloaded(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {
                "ACCOUNT_RELEASE_ROOT": tmp, "ACCOUNT_NGINX_DOWNLOADS": "1"}):
            root = Path(tmp)
            manifest = {"schemaVersion": 2, "version": "2.0.0", "history": [{"version": "1.0.0"}]}
            (root / "windows-release.json").write_text(json.dumps(manifest))
            for version in ("1.0.0", "2.0.0", "3.0.0"):
                (root / f"Interview-Assistant-Windows-{version}.zip").write_bytes(b"archive")
            with ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as httpd:
                threading.Thread(target=httpd.serve_forever, daemon=True).start()
                try:
                    def request(path, method="GET", **headers):
                        conn = http.client.HTTPConnection(*httpd.server_address, timeout=5)
                        try:
                            conn.request(method, path, headers=headers)
                            res = conn.getresponse()
                            return res.status, res.headers, res.read()
                        finally:
                            conn.close()

                    key = 'a' * 64
                    (root / ('windows-map-' + key + '.gz')).write_bytes(b'map')
                    self.assertEqual(request('/release/windows-map/' + key)[2], b'map')
                    self.assertEqual(request('/release/windows-map/' + 'b' * 64)[0], 404)
                    for suffix, version, name in [("", "2.0.0", "x64"), ("-1.0.0", "1.0.0", "1.0.0")]:
                        for method in ("GET", "HEAD"):
                            status, headers, body = request("/downloads/windows" + suffix, method)
                            self.assertEqual((status, body), (200, b""))
                            self.assertEqual(headers["X-Accel-Redirect"], f"/_windows/Interview-Assistant-Windows-{version}.zip")
                            self.assertIn(f"Windows-{name}.zip", headers["Content-Disposition"])
                    for path in ("/downloads/windows-3.0.0", "/downloads/windows-../accounts.sqlite3"):
                        status, headers, _ = request(path, "HEAD")
                        self.assertEqual(status, 404)
                        self.assertNotIn("X-Accel-Redirect", headers)
                    bridge = root / "windows-bridge.json"
                    bridge.write_text(json.dumps({"version": "1.0.0", "schemaVersion": 2, "history": []}))
                    self.assertEqual(json.loads(request("/release/windows")[2])["version"], "1.0.0")
                    self.assertEqual(json.loads(request("/release/windows-current")[2])["version"], "2.0.0")
                    self.assertTrue(request("/downloads/windows")[1]["X-Accel-Redirect"].endswith("-1.0.0.zip"))
                    self.assertTrue(request("/downloads/windows-2.0.0")[1]["X-Accel-Redirect"].endswith("-2.0.0.zip"))
                    bridge.unlink()
                    self.assertEqual(json.loads(request("/release/windows")[2])["version"], "2.0.0")
                    os.environ["ACCOUNT_NGINX_DOWNLOADS"] = "0"
                    self.assertEqual(request("/downloads/windows")[2], b"archive")
                    head = request("/downloads/windows", "HEAD")[1]
                    self.assertEqual(head["Content-Length"], "7")
                    self.assertEqual(head["Accept-Ranges"], "bytes")
                    for value, expected in [("1-3", b"rch"), ("3-", b"hive"), ("-2", b"ve"), ("5-99", b"ve")]:
                        status, headers, body = request("/downloads/windows-2.0.0", Range="bytes=" + value,
                                                        **{"If-Range": head["ETag"]})
                        self.assertEqual((status, body), (206, expected))
                        self.assertEqual(int(headers["Content-Length"]), len(body))
                    self.assertEqual(request("/downloads/windows", Range="bytes=7-")[0], 416)
                    stale = request("/downloads/windows", Range="bytes=3-", **{"If-Range": '"old"'})
                    self.assertEqual((stale[0], stale[2]), (200, b"archive"))
                finally:
                    httpd.shutdown()
