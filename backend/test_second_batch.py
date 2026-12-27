"""Run on an isolated database with ACCOUNT_TEST_DB and ACCOUNT_TEST_MAILBOX set."""
import hashlib
import json
import os
import secrets
import sqlite3
import time
from pathlib import Path
import unittest
import test_accounts


@unittest.skipUnless(os.getenv("ACCOUNT_TEST_DB") and os.getenv("ACCOUNT_TEST_MAILBOX"), "requires isolated fixtures")
class WindowsBatch(unittest.TestCase):
    call = test_accounts.AccountFlow.call

    def setUp(self):
        self.email = secrets.token_hex(12) + "@example.invalid"
        self.password = secrets.token_urlsafe()
        self.user = {"email": self.email, "password": self.password}
        self.token = self.call("register", data=self.user)["token"]
        self.db = sqlite3.connect(os.environ["ACCOUNT_TEST_DB"])
        self.addCleanup(self.db.close)

    def update(self, query, params):
        with self.db:
            self.db.execute(query, params)

    def test_preferences_and_renewal(self):
        second = self.call("login",data=self.user)["token"]
        patch = {"codeLanguage":"Swift", "shortcuts":{"capture":"Mod+K"}}
        self.call("preferences",self.token,patch)
        self.call("preferences",second,{"answerLanguage":"en"})
        saved = self.call("account",self.token)["preferences"]
        self.assertEqual(saved, {**patch, "answerLanguage":"en"})
        self.call("preferences",second,{"shortcuts":{"capture":"Mod+B"}},400)
        self.call("preferences",second,{"password":"wrong field"},400)
        other = self.call("register",data={**self.user,"email":"other-"+self.email})
        self.assertFalse(other["preferences"])
        token_hash = hashlib.sha256(second.encode()).digest()
        self.update("UPDATE sessions SET expires=? WHERE token=?",(int(time.time())+90, token_hash))
        self.call("account", second)
        expiry = self.db.execute("SELECT expires FROM sessions WHERE token=?", (token_hash,)).fetchone()[0]
        self.assertGreater(expiry,time.time()+29*86400)
        self.update("UPDATE sessions SET expires=0 WHERE token=?", (token_hash,))
        self.call("account",second,status=401)

    def test_retired_transcript_shortcut_is_ignored(self):
        old = {"shortcuts": {"responses": "Alt+6", "transcripts": "Alt+9", "capture": "Alt+5"}}
        self.update("INSERT INTO preferences VALUES (?, ?)", (self.email, json.dumps(old)))
        self.assertEqual(self.call("account", self.token)["preferences"], {"shortcuts": {"capture": "Alt+5"}})
        retired_only = self.call("preferences", self.token, {"shortcuts": {"transcripts": "Alt+8"}})["preferences"]
        self.assertEqual(retired_only, {"shortcuts": {"capture": "Alt+5"}})
        updated = {"shortcuts": {"responses": "Alt+2", "transcripts": "Alt+2"}}
        saved = self.call("preferences", self.token, updated)["preferences"]
        self.assertEqual(saved, {"shortcuts": {"capture": "Alt+5"}})

    def test_recovery(self):
        request = {"email":self.email}
        def codes():
            messages=[json.loads(p.read_text()) for p in Path(os.environ["ACCOUNT_TEST_MAILBOX"]).glob("*.json")]
            return {m["code"] for m in messages if m["to"]==self.email}
        self.call("request-reset",data=request)
        first, = codes()
        self.call("request-reset",data=request)
        self.assertEqual(codes(), {first})
        reset={**request,"newPassword":secrets.token_urlsafe(),"code":first}
        self.update("UPDATE recovery SET expires=0 WHERE email=?", (self.email,))
        self.call("reset-password",data=reset,status=400)
        self.call("request-reset",data=request)
        reset["code"], = codes() - {first}
        self.call("reset-password",data=reset)
        self.call("reset-password",data=reset,status=400)
        self.call("account",self.token,status=401)
        self.call("login",data=self.user,status=401)
        self.call("login",data={**request,"password":reset["newPassword"]})

    def test_credit_limit_expiry_and_renewal(self):
        def subscribe(plan):
            order = self.call("demo-checkout",self.token,{"plan":plan,"requestId":secrets.token_hex(16)})["order"]
            return self.call("demo-confirm",self.token,{"order":order})
        order = subscribe("monthly")["order"]
        with self.db:
            self.db.executemany("INSERT INTO demo_usage VALUES(?,?)", ((order,secrets.token_hex(16)) for _ in range(999)))
        last = {"requestId":secrets.token_hex(16)}
        self.assertEqual(self.call("demo-usage",self.token,last)["credits"],0)
        self.assertEqual(self.call("demo-usage",self.token,last)["credits"],0)
        self.call("demo-usage",self.token,{"requestId":secrets.token_hex(16)},409)
        self.update("UPDATE demo_orders SET expires=0 WHERE id=?", (order,))
        self.assertEqual(self.call("billing",self.token)["plan"],"free")
        self.assertEqual(subscribe("monthly")["credits"],1000)
        self.assertIsNone(subscribe("lifetime")["credits"])


if __name__ == "__main__":
    unittest.main()
