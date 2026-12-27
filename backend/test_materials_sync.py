import base64
import json
import os
import secrets
import sqlite3
import unittest
from email.message import Message
from io import BytesIO
from unittest.mock import patch
from types import SimpleNamespace

import account_access
import materials_sync as sync


class CloudLibrary(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"MATERIALS_AES_KEY": base64.b64encode(secrets.token_bytes(32)).decode()}))
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("CREATE TABLE users(email PRIMARY KEY); CREATE TABLE sessions(token,email,expires);")
        account_access.initialize(self.db)
        sync.initialize(self.db)
        for email in ("one", "two"):
            self.db.execute("INSERT INTO users VALUES(?)", (email,))
            self.db.execute("INSERT INTO sessions VALUES(?,?,9999999999)", (email, email))
        self.db.commit()
        self.lib = dict(schemaVersion=2, seq=1, docs=[dict(id="doc_1", name="a", text="private文", chars=8)],
                        preparations=[dict(id="a"*36, revision=1, owner="one", company="X", position="Y",
                                           job="Z", resume="doc_1", resumes=["doc_1"])],
                        jobDescription="", interviewProfile="")

    def request(self, token, revision=0, data=None, web=False):
        msg = dict(revision=revision)
        if data is not None:
            msg["library"] = data
        raw = json.dumps(msg).encode()
        headers = Message()
        headers["Content-Length"] = str(len(raw))
        headers["Content-Type"] = "application/json"
        stub = SimpleNamespace(command="POST", web_api=web, headers=headers, rfile=BytesIO(raw))
        with self.db:
            return sync.handle(stub, self.db, token)

    def test_account_boundary_encryption_and_revision(self):
        self.assertEqual(self.request("bad")[0], 401)
        self.assertEqual(self.request("one", web=True)[0], 404)
        self.assertEqual(self.request("one", data=self.lib), (200, {"revision": 1}))
        self.assertNotIn(b"private", self.db.execute("SELECT payload FROM material_libraries").fetchone()[0])
        self.assertEqual(self.request("two"), (200, {"revision": 0}))
        self.assertEqual(self.request("two", data=self.lib)[0], 400)
        self.assertEqual(self.request("one", data=self.lib)[0], 409)
        self.assertEqual(self.request("one")[1]["library"], self.lib)
        self.assertEqual(self.request("one", 1), (200, {"revision": 1}))
        self.assertEqual(self.request("one", 1, self.lib)[1]["revision"], 2)
        with self.db:
            self.db.execute("UPDATE material_libraries SET revision=3")
        self.assertEqual(self.request("one")[0], 503)

    def test_deletion_and_invalid_links(self):
        self.assertEqual(self.request("one", data={**self.lib, "apiKey":"forbidden"})[0],400)
        self.lib["preparations"][0]["resumes"] = ["doc_3"]
        self.assertEqual(self.request("one", data=self.lib)[0],400)
        self.lib["preparations"] = []
        self.assertEqual(self.request("one", data=self.lib)[0],200)
        with self.db:
            self.db.execute("DELETE FROM account_profiles WHERE email='one'")
        self.assertEqual(self.db.execute("SELECT count(*) FROM material_libraries").fetchone()[0],0)
