"""Exercise Google sign-in against the account service with a stubbed Google endpoint."""
import http.client
import json
import secrets
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import google_login
import server


class GoogleLogin(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.db = root / "accounts.sqlite3"
        self.mail = root / "mail"
        self.enterContext(patch.object(server, "DB", self.db))
        self.enterContext(patch.dict("os.environ", {
            "ACCOUNT_PUBLIC_ORIGIN": "", "ACCOUNT_GOOGLE_CLIENT_ID": "test-client",
            "ACCOUNT_GOOGLE_CLIENT_SECRET": "test-secret", "ACCOUNT_SMTP_HOST": "",
            "ACCOUNT_TEST_MAILBOX": str(self.mail),
        }))
        server.initialize_database()
        self.http = self.enterContext(ThreadingHTTPServer(("127.0.0.1", 0), server.Handler))
        worker = threading.Thread(target=self.http.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)

    def request(self, path, *, data=None, token=None, cookie=None, status=200):
        client = http.client.HTTPConnection(*self.http.server_address, timeout=5)
        headers = {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = "Bearer " + token
        if cookie:
            headers["Cookie"] = cookie
        try:
            client.request("POST" if data is not None else "GET", path,
                           json.dumps(data) if data is not None else None, headers)
            response = client.getresponse()
            body = response.read()
            self.assertEqual(response.status, status, body)
            if response.getheader("Content-Type") == "application/json":
                return json.loads(body)
            return dict(response.getheaders())
        finally:
            client.close()

    def start(self, token=None, port=23456):
        verifier = secrets.token_urlsafe(32)
        callback = secrets.token_urlsafe(32)
        data = {"mode": "link" if token else "login", "port": port, "callback": callback,
                "challenge": google_login.digest(verifier).hex()}
        flow = self.request(google_login.START, token=token, data=data)["flow"]
        auth = self.request(google_login.BROWSER + "?flow=" + flow, status=303)
        self.assertIn("HttpOnly; SameSite=Lax", auth["Set-Cookie"])
        url = urlsplit(auth["Location"])
        query = parse_qs(url.query)
        self.assertEqual(url.hostname, "accounts.google.com")
        self.assertEqual(query["scope"], ["openid email profile"])
        return verifier, callback, auth["Set-Cookie"].split(";", 1)[0], query

    def authorize(self, attempt, subject="subject", email="google@example.com", **claims):
        verifier, callback, cookie, query = attempt
        path = google_login.CALLBACK + "?" + urlencode({"state": query["state"][0], "code": "test-code"})
        payload = {"nonce": query["nonce"][0], "sub": subject, "email": email, "email_verified": True, **claims}
        with patch.object(google_login, "fetch_claims", return_value=payload) as fetch:
            response = self.request(path, cookie=cookie, status=303)
            fetch.assert_called_once_with("test-client", "test-secret", query["redirect_uri"][0], "test-code")
        url = urlsplit(response["Location"])
        self.assertEqual(url.netloc, "127.0.0.1:23456")
        self.assertEqual(url.path, "/google/" + callback)
        return verifier, parse_qs(url.query)

    def finish(self, attempt, token=None, status=200):
        verifier, query = attempt
        return self.request(google_login.FINISH, token=token,
                            data={"handoff": query["handoff"][0], "verifier": verifier}, status=status)

    def password_account(self, email="google@example.com"):
        return self.request("/register", data={"email": email, "password": "test-passphrase"})["token"]

    def test_referral_only_applies_to_new_google_users(self):
        owner = self.password_account("partner@example.com")
        code = self.request("/affiliate", token=owner)["code"]
        verifier, query = self.authorize(self.start())
        self.request(google_login.FINISH, data={"handoff": query["handoff"][0], "verifier": verifier, "referral": code, "market": "cn"})
        self.assertEqual(self.request("/affiliate", token=owner)["signups"], 1)
        renewed = self.finish(self.authorize(self.start()))
        self.assertEqual(renewed["access"]["trialRemaining"], 1200)
        self.assertEqual(self.request("/affiliate", token=owner)["signups"], 1)

    def test_first_sign_in_replay_and_returning_google_identity(self):
        attempt = self.authorize(self.start())
        self.finish((secrets.token_urlsafe(32), attempt[1]), status=400)
        account = self.finish(attempt)
        self.assertTrue(account["googleLinked"])
        self.assertEqual(self.request("/account", token=account["token"])["email"], "google@example.com")
        self.finish(attempt, status=400)
        self.request("/logout", token=account["token"], data={})
        self.request("/account", token=account["token"], status=401)
        renewed = self.finish(self.authorize(self.start(), email="changed@example.com"))
        self.assertEqual(renewed["email"], account["email"])
        self.assertNotEqual(renewed["token"], account["token"])

    def test_collision_requires_explicit_link_and_preserves_the_existing_account(self):
        owner = self.password_account()
        other = self.password_account("other@example.com")
        self.request("/preferences", token=owner, data={"answerLanguage": "zh"})
        self.finish(self.authorize(self.start()), status=409)
        attempt = self.authorize(self.start(owner))
        self.finish(attempt, other, status=401)
        linked = self.finish(attempt, owner)
        self.assertNotIn("token", linked)
        self.assertEqual(linked["preferences"], {"answerLanguage": "zh"})
        self.finish(self.authorize(self.start(other)), other, status=409)
        self.finish(self.authorize(self.start(owner), subject="second"), owner, status=409)
        self.assertEqual(self.finish(self.authorize(self.start()))["email"], linked["email"])
        self.request("/delete-account", token=owner, data={"password": "test-passphrase"})
        self.assertEqual(self.finish(self.authorize(self.start()))["preferences"], {})

    def test_callback_requires_bound_browser_and_consumes_state_on_cancellation(self):
        _, _, cookie, query = self.start()
        path = google_login.CALLBACK + "?" + urlencode({"state": query["state"][0], "error": "access_denied"})
        self.request(path, status=400)
        response = self.request(path, cookie=cookie, status=303)
        self.assertIn("?error=cancelled", response["Location"])
        self.request(path, cookie=cookie, status=400)

    def test_wrong_nonce_or_unverified_email_cannot_produce_a_handoff(self):
        for claims in ({"nonce": secrets.token_urlsafe(32)}, {"email_verified": False}):
            with self.subTest(claims=claims):
                _, result = self.authorize(self.start(), **claims)
                self.assertEqual(result, {"error": ["verification"]})

    def test_expired_handoff_or_logged_out_link_fails(self):
        attempt = self.authorize(self.start())
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE google_attempts SET expires=0")
        self.finish(attempt, status=400)
        owner = self.password_account()
        attempt = self.authorize(self.start(owner))
        self.request("/logout", token=owner, data={})
        self.finish(attempt, owner, status=401)

    def test_google_only_user_can_set_password_via_verified_email(self):
        account = self.finish(self.authorize(self.start()))
        credentials = {"email": account["email"], "password": "test-passphrase"}
        self.request("/login", data=credentials, status=401)
        self.request("/request-reset", data={"email": account["email"]})
        code = json.loads(next(self.mail.glob("*.json")).read_text())["code"]
        self.request("/reset-password", data={"email": account["email"], "code": code,
                                              "newPassword": credentials["password"]})
        self.request("/account", token=account["token"], status=401)
        password = self.request("/login", data=credentials)
        self.assertTrue(password["googleLinked"])
        self.request("/delete-account", token=password["token"], data={"password": credentials["password"]})


if __name__ == "__main__":
    unittest.main()
