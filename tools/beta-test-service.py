"""Disposable loopback account service and TLS SMTP receiver for packaged QA."""
import email
import hashlib
import json
import os
import re
import secrets
import shutil
import socketserver
import ssl
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from urllib.request import urlopen
import time

repo = Path(__file__).resolve().parents[1]
archive, work, openssl = map(Path, sys.argv[1:])


class Receiver(socketserver.StreamRequestHandler):
    def handle(self):
        tls = False
        self.wfile.write(b"220 localhost test receiver\r\n")
        while line := self.rfile.readline(8192):
            cmd = line.split(maxsplit=1)[0].upper()
            if cmd == b"EHLO":
                answer = b"250 localhost" if tls else b"250-localhost\r\n250 STARTTLS"
            elif cmd == b"STARTTLS" and not tls:
                self.wfile.write(b"220 Begin TLS\r\n")
                self.connection = context.wrap_socket(self.connection, server_side=True)
                self.rfile = self.connection.makefile("rb")
                self.wfile = self.connection.makefile("wb", buffering=0)
                tls = True
                continue
            elif tls and cmd in (b"MAIL", b"RCPT"):
                answer = b"250 OK"
            elif tls and cmd == b"DATA":
                self.wfile.write(b"354 End with dot\r\n")
                data = []
                while chunk := self.rfile.readline(8192):
                    if chunk == b".\r\n":
                        break
                    data.append(chunk)
                else:
                    return
                body = b"".join(data)
                msg = email.message_from_bytes(body)
                assert msg["To"] == recipient and msg["Subject"] == "Reset your Interview Assistant password"
                code = re.search(rb"\n([A-Za-z0-9_-]{32})\r?\n",msg.get_payload(decode=True))[1]
                # Private pipe to QA driver; the driver never prints the code.
                print("MAIL " + code.decode(), flush=True)
                answer = b"250 Accepted"
            elif cmd == b"QUIT":
                self.wfile.write(b"221 Goodbye\r\n")
                break
            else:
                answer = b"530 STARTTLS required"
            self.wfile.write(answer+b"\r\n")


with tempfile.TemporaryDirectory(dir=work) as tmp:
    root = Path(tmp)
    cert, key = root/"cert.pem", root/"key.pem"
    subprocess.run([str(openssl), "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                    "-keyout", str(key), "-out", str(cert)], check=True, stderr=subprocess.DEVNULL)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert,key)
    recipient = "qa-"+secrets.token_hex(8)+"@example.invalid"
    with socketserver.ThreadingTCPServer(("127.0.0.1",0),Receiver) as smtp:
        threading.Thread(target=smtp.serve_forever,daemon=True).start()
        releases = root/"releases"
        releases.mkdir()
        download = releases/"Interview-Assistant-Windows-x64.zip"
        try:
            os.link(archive,download)
        except OSError:
            shutil.copyfile(archive,download)
        with download.open("rb") as stream:
            digest = hashlib.file_digest(stream,"sha256").hexdigest()
        def publish(version):
            (releases/"windows-release.json").write_text(json.dumps({"version":version,"sha256":digest}))
        publish("1.4.99")
        with socketserver.TCPServer(("127.0.0.1",0),socketserver.BaseRequestHandler) as pick:
            port = pick.server_address[1]
        origin = "http://127.0.0.1:"+str(port)
        env = dict(os.environ, ACCOUNT_DB=str(root/"accounts.sqlite3"), ACCOUNT_PORT=str(port),
                   ACCOUNT_WEB_ROOT=str(repo), ACCOUNT_PUBLIC_ORIGIN="", ACCOUNT_TEST_MAILBOX="",
                   ACCOUNT_SMTP_HOST="localhost", ACCOUNT_SMTP_PORT=str(smtp.server_address[1]),
                   ACCOUNT_SMTP_MODE="starttls", ACCOUNT_SMTP_USER="", ACCOUNT_MAIL_FROM="test@example.invalid",
                   SSL_CERT_FILE=str(cert))
        server = subprocess.Popen([sys.executable,"-B",str(repo/"backend/server.py")],env=env)
        try:
            for _ in range(80):
                try:
                    with urlopen(origin+"/login",timeout=1):
                        break
                except OSError:
                    time.sleep(.1)
            print("READY "+json.dumps([origin,recipient,digest]),flush=True)
            for line in sys.stdin:
                if line.strip()=="publish":
                    publish(json.loads((repo/"package.json").read_text())["version"])
                    print("PUBLISHED",flush=True)
                if line.strip()=="stop":
                    break
        finally:
            server.terminate()
            server.wait()
            smtp.shutdown()
