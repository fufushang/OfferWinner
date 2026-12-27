import base64
import gzip
import hashlib
import io
import json
import zlib
import secrets
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path

import support
from windows_releases import PREFIX, download_name, publish


class ReleaseCatalog(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.releases = self.root/"releases"

    def build(self, version, content="test"):
        path = self.root/(secrets.token_hex(4)+".zip")
        with zipfile.ZipFile(path,"w") as archive:
            archive.writestr("resources/app/package.json",json.dumps({"version":version}))
            archive.writestr("fixture",content)
        return path

    def test_migrate_sort_and_repeat(self):
        self.releases.mkdir()
        self.build("1.8.0").rename(self.releases/(PREFIX+"1.8.0.zip"))
        self.build("1.9.0").rename(self.releases/(PREFIX+"x64.zip"))
        new = self.build("1.10.0")
        result = publish(new,self.releases)
        self.assertEqual([item["version"] for item in result["history"]],["1.9.0","1.8.0"])
        self.assertEqual(publish(new,self.releases),result)
        self.assertEqual(download_name(self.releases,"/downloads/windows"),PREFIX+"1.10.0.zip")
        self.assertEqual(download_name(self.releases,"/downloads/windows-1.9.0"),PREFIX+"1.9.0.zip")
        for path in ("/downloads/windows-1.11.0","/downloads/windows-../accounts.sqlite3","/downloads/windows-01.9.0"):
            self.assertIsNone(download_name(self.releases,path))

    def test_reject_replacement_and_downgrade(self):
        current = publish(self.build("2.0.0"),self.releases)
        for version in ("2.0.0","1.9.0"):
            with self.assertRaises(ValueError):
                publish(self.build(version,"different"),self.releases)
            self.assertEqual(json.loads((self.releases/"windows-release.json").read_bytes()),current)
        self.assertFalse((self.releases/(PREFIX+"1.9.0.zip")).exists())


    def test_update_map_rebuilds_the_exact_installer_archive(self):
        path = self.build("2.4.0")
        with zipfile.ZipFile(path, 'a', compression=zipfile.ZIP_DEFLATED) as source:
            source.writestr('resources/说明.txt', 'example' * 4000)
        info = publish(path, self.releases)['delta']
        data = (self.releases / ('windows-map-' + info['sha256'] + '.gz')).read_bytes()
        self.assertEqual(len(data), info['bytes'])
        self.assertEqual(hashlib.sha256(data).hexdigest(), info['sha256'])
        index = json.loads(gzip.decompress(data))
        install = bytearray()
        raw = path.read_bytes()
        for row in index['files']:
            chunk = raw[row['offset']:row['offset'] + row['length']]
            decoded = zlib.decompress(chunk, -15) if row['method'] else chunk
            self.assertEqual(hashlib.sha256(decoded).hexdigest(), row['hash'])
            install.extend(base64.b64decode(row['header']))
            install.extend(decoded)
        install.extend(base64.b64decode(index['trailer']))
        self.assertEqual(hashlib.sha256(install).hexdigest(), info['installSha256'])
        with zipfile.ZipFile(io.BytesIO(install)) as restored:
            self.assertIsNone(restored.testzip())
            self.assertEqual(restored.read('resources/说明.txt'), b'example' * 4000)


class TicketConversation(unittest.TestCase):
    def test_existing_ticket_and_permissions(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE tickets(id TEXT PRIMARY KEY,email TEXT,message TEXT)")
        db.execute("INSERT INTO tickets VALUES('old','owner','Original issue')")
        support.initialize(db)
        self.assertEqual(support.tickets(db,"owner")[0]["status"],"open")
        self.assertEqual(support.tickets(db,"other"),[])
        data = {"id":"old","message":"Follow-up","requestId":secrets.token_hex(16)}
        self.assertEqual(support.customer_reply(db,"other",data)[0],404)
        self.assertEqual(support.customer_reply(db,"owner",{**data,"status":"resolved"})[0],400)
        support.staff_update(db,"old","Checking","in_progress")
        for _ in range(2):
            self.assertEqual(support.customer_reply(db,"owner",data)[0],200)
        self.assertEqual(support.customer_reply(db,"owner",{**data,"message":"conflict"})[0],409)
        support.staff_update(db,"old","Fixed","resolved")
        ticket = support.tickets(db,"owner")[0]
        self.assertEqual(ticket["message"],"Original issue")
        self.assertEqual([e["status"] for e in ticket["events"]],["in_progress","open","resolved"])
        self.assertEqual(ticket["status"],"resolved")
