"""Local account API. Start with python3 server.py."""
import argparse
from urllib.parse import parse_qs, urlencode
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import beta_web
import channels
import traffic
import ip_language
import google_login
import windows_releases
import support
import site_chat
import managed_ai
import managed_voice
import account_access
import materials_sync
import admin
import partners
from contextlib import closing
from calendar import monthrange
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DB = Path(os.environ.get("ACCOUNT_DB", Path(__file__).with_name("accounts.sqlite3")))


class AccountServer(ThreadingHTTPServer):
    # Each desktop starts two voice channels and a heartbeat. Accept bursts
    # before applying the account and provider limits in the handlers.
    request_queue_size = 256


def release_directory():
    return Path(os.environ.get("ACCOUNT_RELEASE_ROOT", DB.parent / "releases"))


def send_local_download(handler, file, filename):
    """Serve a single byte range for the desktop download page without Nginx."""
    with file.open("rb") as source:
        stat = os.fstat(source.fileno())
        size = stat.st_size
        etag = f'"{stat.st_ino:x}-{stat.st_mtime_ns:x}-{size:x}"'
        start, stop = 0, size
        match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", handler.headers.get("Range", ""))
        partial = (handler.command == "GET" and match and any(match.groups())
                   and handler.headers.get("If-Range", etag) == etag)
        if partial:
            first, last = match.groups()
            start = int(first) if first else max(0, size - int(last))
            if first and last:
                stop = min(size, int(last) + 1)
            if start >= stop:
                handler.send_response(416)
                handler.send_header("Content-Range", f"bytes */{size}")
                handler.send_header("Content-Length", "0")
                handler.end_headers()
                return
        handler.send_response(206 if partial else 200)
        if getattr(handler,'path',None) == '/downloads/windows' and hasattr(handler,'record_page'):
            handler.record_page(handler.path)
        if partial:
            handler.send_header("Content-Range", f"bytes {start}-{stop - 1}/{size}")
        handler.send_header("Accept-Ranges", "bytes")
        handler.send_header("ETag", etag)
        handler.send_header("Content-Type", "application/octet-stream")
        handler.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        handler.send_header("Content-Length", str(stop - start))
        handler.end_headers()
        if handler.command == "GET":
            source.seek(start)
            remaining = stop - start
            while remaining:
                block = source.read(min(remaining, 128 * 1024))
                if not block:
                    break
                handler.wfile.write(block)
                remaining -= len(block)


PRICES = {"monthly": 29900, "lifetime": 79900}
_schema = Path(__file__).with_name("preferences.json")
if not _schema.exists():
    _schema = Path(__file__).resolve().parent.parent / "src/shared/preferences.json"
PREFERENCES = json.loads(_schema.read_text(encoding="utf-8-sig"))


RETIRED_SHORTCUTS = {"transcripts", "responses"}


def migrate_preferences(values):
    shortcuts = values.get("shortcuts")
    if isinstance(shortcuts, dict) and RETIRED_SHORTCUTS.intersection(shortcuts):
        return {**values, "shortcuts": {action: key for action, key in shortcuts.items() if action not in RETIRED_SHORTCUTS}}
    return values


def preferences(db, email):
    row = db.execute("SELECT value FROM preferences WHERE email=?", (email,)).fetchone()
    return migrate_preferences(json.loads(row[0])) if row else {}


def save_preferences(db, email, patch):
    if not patch or set(patch) - PREFERENCES.keys():
        return 400, {"error": "Unknown preference."}
    if isinstance(patch.get("shortcuts"), dict) and patch["shortcuts"] and set(patch["shortcuts"]) <= RETIRED_SHORTCUTS:
        patch = {field: value for field, value in patch.items() if field != "shortcuts"}
    patch = migrate_preferences(patch)
    for field, value in patch.items():
        if field == "shortcuts":
            if not isinstance(value, dict) or set(value) - PREFERENCES[field].keys():
                return 400, {"error": "Unknown shortcut."}
            bindings = {**PREFERENCES[field], **value}
            if any(not isinstance(key, str) or not re.fullmatch(r"(Mod|Alt)(\+Shift)?\+([A-Z0-9]|Enter|Up|Down|Left|Right|\\)", key) for key in bindings.values()) or len(set(bindings.values())) != len(bindings):
                return 400, {"error": "Invalid or duplicate shortcut."}
        elif value not in PREFERENCES[field]:
            return 400, {"error": "Unsupported language."}
    merged = {**preferences(db, email), **patch}
    db.execute("INSERT OR REPLACE INTO preferences VALUES(?,?)", (email, json.dumps(merged)))
    return 200, {"preferences": merged}


def recover(db, action, data, now):
    email = str(data.get("email", "")).strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(email) > 254:
        return 400, {"error": "Enter a valid email address."}
    db.execute("BEGIN IMMEDIATE")
    if action == "/request-reset":
        if not os.getenv("ACCOUNT_SMTP_HOST") and (not os.getenv("ACCOUNT_TEST_MAILBOX") or os.getenv("ACCOUNT_PUBLIC_ORIGIN")):
            return 503, {"error": "Account recovery delivery is not configured."}
        user = db.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone()
        recent = db.execute("SELECT 1 FROM recovery WHERE email=? AND expires>?", (email, now + 840)).fetchone()
        if user and not recent:
            code = secrets.token_urlsafe(24)
            db.execute("INSERT OR REPLACE INTO recovery VALUES(?,?,?)", (email, fingerprint(code), now+900))
            db.commit()
            try:
                beta_web.send_code(email, code, now+900)
            except (OSError, ValueError):
                db.execute("DELETE FROM recovery WHERE email=? AND token=?", (email, fingerprint(code)))
                return 503, {"error": "Reset email delivery is temporarily unavailable."}
        return 200, {"message": "If the account exists, a reset code will be delivered."}
    code, password = data.get("code"), data.get("newPassword")
    if not isinstance(code,str) or not isinstance(password,str) or not 10 <= len(password) <= 128:
        return 400, {"error":"Enter the reset code and a password of 10 to 128 characters."}
    if not db.execute("DELETE FROM recovery WHERE email=? AND token=? AND expires>?", (email, fingerprint(code), now)).rowcount:
        return 400, {"error":"The reset code is invalid or has expired."}
    salt = secrets.token_bytes(16)
    db.execute("UPDATE users SET salt=?,digest=? WHERE email=?", (salt,derive(password,salt),email))
    db.execute("DELETE FROM sessions WHERE email=?", (email,))
    return 200, {"message":"Password reset. Sign in with the new password."}


def billing(db, email, now):
    order = db.execute("SELECT id,plan,expires FROM demo_orders WHERE email=? AND confirmed>0 AND (expires IS NULL OR expires>?) ORDER BY (plan='lifetime') DESC,confirmed DESC LIMIT 1", (email, now)).fetchone()
    if not order:
        return {"mode": "simulation", "plan": "free", "credits": 0}
    used = db.execute("SELECT count(*) FROM demo_usage WHERE order_id=?", (order[0],)).fetchone()[0]
    return {"mode": "simulation", "plan": order[1], "expires": order[2], "order": order[0],
            "credits": None if order[1] == "lifetime" else max(0, 1000-used)}


def billing_history(db, email):
    orders = db.execute(
        "SELECT plan,confirmed FROM demo_orders WHERE email=? AND confirmed>0 ORDER BY confirmed DESC,rowid DESC LIMIT 20",
        (email,),
    )
    return [{"plan": plan, "confirmedAt": confirmed} for plan, confirmed in orders]


def demo_action(db, action, email, data, now):
    current = billing(db, email, now)
    if action == "/demo-checkout":
        plan, key = data.get("plan"), data.get("requestId")
        if not isinstance(plan, str) or plan not in PRICES or not valid_id(key):
            return 400, {"error": "Invalid plan or checkout ID."}
        db.execute("INSERT INTO demo_orders(id,email,plan) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING", (key,email,plan))
        if not db.execute("SELECT 1 FROM demo_orders WHERE id=? AND plan=? AND email=?", (key,plan,email)).fetchone():
            return 409, {"error": "Checkout ID conflict."}
        return 200, {"mode":"simulation","order":key,"currency":"USD","amountCents":PRICES[plan],"plan":plan}
    if action == "/demo-confirm":
        key = data.get("order")
        if not valid_id(key):
            return 400, {"error": "Invalid order."}
        order = db.execute("SELECT plan,confirmed FROM demo_orders WHERE id=? AND email=?", (key,email)).fetchone()
        if not order:
            return 404, {"error":"Order unavailable."}
        plan, confirmed = order
        if not confirmed:
            if current["plan"] in (plan,"lifetime"):
                return 409, {"error":"This plan is already active."}
            start = datetime.fromtimestamp(now, timezone.utc)
            year, month = start.year + start.month//12, start.month%12 + 1
            expiry = int(start.replace(year=year,month=month,day=min(start.day,monthrange(year,month)[1])).timestamp())
            db.execute("UPDATE demo_orders SET confirmed=?,expires=? WHERE id=?", (now,expiry if plan=="monthly" else None,key))
        return 200, billing(db,email,now)
    key = data.get("requestId")
    if not valid_id(key):
        return 400, {"error":"Invalid usage ID."}
    if current["plan"] == "free":
        return 403, {"error":"Activate a demo plan first."}
    if not db.execute("SELECT 1 FROM demo_usage WHERE order_id=? AND id=?", (current["order"],key)).fetchone():
        if current["credits"] == 0:
            return 409, {"error":"No demo credits remaining."}
        db.execute("INSERT INTO demo_usage VALUES (?,?)", (current["order"],key))
    return 200, billing(db,email,now)


def valid_id(value):
    return isinstance(value,str) and bool(re.fullmatch(r"[a-f0-9-]{32,36}",value))


def derive(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=1, maxmem=67108864)


def fingerprint(token):
    return hashlib.sha256(token.encode()).digest()


def account_details(db, email, now):
    account_id, created_at = db.execute(
        "SELECT id,created_at FROM account_profiles WHERE email=?", (email,)).fetchone()
    access = account_access.access_for(db, email, now)
    if access["status"] == "inactive" and db.execute(
            "SELECT 1 FROM interview_trial_offers WHERE email=?", (email,)).fetchone():
        access["trialRemaining"] = account_access.trial_seconds(db, email)
    return {"email": email, "accountId": account_id,
            "market": "cn" if partners.currency_for(db,account_id) == "CNY" else "intl", "accountCreatedAt": created_at,
            "billing": billing(db, email, now), "preferences": preferences(db, email),
            "access": access,
            "admin": admin.is_admin(db, email, not os.getenv("ACCOUNT_PUBLIC_ORIGIN")),
            "googleLinked": bool(db.execute("SELECT 1 FROM google_identities WHERE email=?", (email,)).fetchone())}


def issue_session(db, email, now):
    raw = secrets.token_urlsafe(32)
    db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
    db.execute("INSERT INTO sessions VALUES (?,?,?)", (fingerprint(raw), email, now + 30 * 86400))
    return {**account_details(db, email, now), "token": raw}


class Handler(BaseHTTPRequestHandler):
    checkout = None

    def route(self, db):
        if self.checkout:
            auth = self.headers.get("Authorization", "")
            proof = self.web_proof if self.web_api else fingerprint(auth[7:]) if auth.startswith("Bearer ") else b""
            return self.checkout.route(self, db, proof, int(time.time()))
        return self.base_route(db)

    def record_page(self, route):
        channels.page(self, DB, self.public, route, int(time.time()))

    def log_message(self, *args):
        pass

    def base_route(self, db):
        now = int(time.time())
        auth = self.headers.get("Authorization", "")
        proof = self.web_proof if self.web_api else fingerprint(auth[7:]) if auth.startswith("Bearer ") else b""
        if self.web_api and self.command == "POST" and self.path == "/traffic-event":
            payload = admin.read_body(self)
            visitor = channels.visitor_id(channels.browser(self.headers))
            if visitor and not channels.opted_out(self.headers):
                traffic.interaction(db, visitor, payload, now)
            return 200, {}
        if self.path == "/materials-sync":
            return materials_sync.handle(self, db, proof)
        if self.command == "POST" and self.path in ("/affiliate-withdraw", "/affiliate-visit"):
            data = admin.read_body(self)
            db.execute("BEGIN IMMEDIATE")
            if self.path == "/affiliate-visit":
                return partners.visit(db, data, now)
            return partners.withdraw(db, proof, data, now)
        if self.path.startswith("/admin/"):
            return admin.route(self, db, proof, now)
        if not self.web_api and ((self.command == "GET" and self.path == "/interview-status") or
                (self.command == "POST" and self.path in ("/interview-start", "/interview-heartbeat", "/interview-stop"))):
            action = self.path.removeprefix("/interview-")
            db.execute("BEGIN" if action == "status" else "BEGIN IMMEDIATE")
            now = int(time.time())
            member = db.execute("SELECT email FROM sessions WHERE token=? AND expires>?", (proof, now)).fetchone()
            if not member:
                return 401, {"error": "Please sign in."}
            email = member[0]
            if action == "status":
                return 200, account_access.interview_status(db, email, now)
            run = self.headers.get("X-Interview-Run", "")
            if not run and action == "start":
                state = account_access.interview_status(db, email, now)
                if state["access"].get("trialRemaining") or (state["access"]["status"] == "inactive" and
                        db.execute("SELECT 1 FROM interview_trial_offers WHERE email=?", (email,)).fetchone()):
                    return 426, {"error": "请更新至 1.16.13 或更高版本以使用累计试用。 Update to 1.16.13 or later."}
                return 200, state
            if not re.fullmatch(r"[a-f0-9]{32}", run):
                raise ValueError()
            try:
                if action == "start":
                    return 200, account_access.start_interview(db, email, now, proof, run)
                return 200, account_access.update_trial(db, email, now, proof, run, action)
            except account_access.TrialConflict:
                return 409, {"error": "试用已暂停或在其他设备使用中。 Trial paused or in use on another device."}
        if self.command == "GET" and self.path in ("/account", "/billing", "/affiliate", "/affiliate-usd", "/support"):
            row = db.execute("SELECT email FROM sessions WHERE token=? AND expires>?", (proof, now)).fetchone()
            if row and self.path == "/support":
                return 200, {"tickets": support.tickets(db, row[0])}
            if row and self.path == "/affiliate-usd":
                return 200, partners.dashboard(db, row[0], now, "USD")
            if row and self.path == "/affiliate":
                result = partners.dashboard(db, row[0], now)
                orders = db.execute("SELECT plan FROM demo_orders JOIN referrals USING(email) WHERE code=? AND confirmed>0",(result["code"],)).fetchall()
                result["demoCommissionCents"] = sum(PRICES[p[0]]//5 for p in orders)
                return 200, result
            if row and self.path == "/billing":
                result = {**billing(db,row[0],now), "history": billing_history(db,row[0])}
                if self.web_api:
                    orders = partners.rows(db, """SELECT o.hours,o.cents,o.created AS confirmedAt,
                        coalesce((SELECT sum(cents) FROM partner_refunds WHERE payment=o.payment),0) AS refunded
                        FROM partner_orders o JOIN account_profiles p ON p.id=o.buyer
                        WHERE p.email=? AND o.currency='CNY' AND o.hours IS NOT NULL ORDER BY o.created DESC,o.rowid DESC LIMIT 20""", row)
                    if orders:
                        result["hourOrders"] = orders
                return 200, result
            if not row:
                return 401, {"error": "Please sign in."}
            db.execute("UPDATE sessions SET expires=? WHERE token=? AND expires BETWEEN ? AND ?", (now+30*86400,proof,now+1,now+7*86400))
            return 200, account_details(db, row[0], now)
        if self.command == "POST" and self.path == "/logout":
            db.execute("BEGIN IMMEDIATE")
            trial = db.execute("SELECT p.email,t.run FROM interview_trials t JOIN account_profiles p "
                               "ON p.id=t.account_id WHERE t.session=?", (proof,)).fetchone()
            if trial:
                account_access.update_trial(db, trial[0], int(time.time()), proof, trial[1], "stop")
            db.execute("DELETE FROM admin_verifications WHERE session=?", (proof,))
            db.execute("DELETE FROM sessions WHERE token=?", (proof,))
            return 200, {}
        google_api = not self.web_api and self.path in (google_login.START, google_login.FINISH)
        if self.command != "POST" or (not google_api and self.path not in ("/register", "/login", "/change-password", "/delete-account", "/demo-checkout", "/demo-confirm", "/demo-usage", "/support-ticket", "/support-reply", "/preferences", "/request-reset", "/reset-password")):
            return 404, {"error": "Unknown endpoint."}
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= 4096 or self.headers.get_content_type() != "application/json":
            return 400, {"error": "Expected a JSON request."}
        data = json.loads(self.rfile.read(size))
        if not isinstance(data, dict):
            raise ValueError()
        if google_api:
            if not self.public or not google_login.configuration():
                return 503, {"error": "Google sign-in is unavailable."}
            if self.path == google_login.START:
                return google_login.start(db, proof, data, now)
            status, result = google_login.finish(db, proof, data, now)
            if status != 200:
                return status, result
            email = result["email"]
            return 200, account_details(db, email, now) if result.get("linked") else issue_session(db, email, now)
        if self.path in ("/request-reset","/reset-password"):
            return recover(db, self.path, data, now)
        if self.path.startswith("/demo-") or self.path in ("/support-ticket","/support-reply","/preferences"):
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT email FROM sessions WHERE token=? AND expires>?", (proof, now)).fetchone()
            if not row:
                return 401, {"error":"Please sign in."}
            if self.path == "/preferences":
                return save_preferences(db, row[0], data)
            if self.path == "/support-reply":
                return support.customer_reply(db, row[0], data)
            if self.path == "/support-ticket":
                message = data.get("message")
                if not isinstance(message,str) or not 1 <= len(message.strip()) <= 1000:
                    return 400, {"error":"Enter a message of 1–1000 characters."}
                ticket = secrets.token_hex(8)
                db.execute("INSERT INTO tickets VALUES(?,?,?)",(ticket,row[0],message.strip()))
                return 200, {"id":ticket}
            return demo_action(db,self.path,row[0],data,now)
        if self.path in ("/change-password", "/delete-account"):
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT u.email,u.salt,u.digest FROM users u JOIN sessions s ON s.email=u.email WHERE s.token=? AND s.expires>?", (proof, now)).fetchone()
            password = data.get("password")
            if not row or not isinstance(password, str) or len(password) > 128 or not hmac.compare_digest(derive(password, row[1]), row[2]):
                return 401, {"error": "Sign in and verify your current password."}
            email = row[0]
            if self.path == "/delete-account":
                db.execute("DELETE FROM partner_visits WHERE code IN (SELECT code FROM affiliates WHERE email=?)", (email,))
                db.execute("DELETE FROM partner_attribution WHERE buyer IN (SELECT id FROM account_profiles WHERE email=?)", (email,))
                db.execute("DELETE FROM partner_clicks WHERE code IN (SELECT code FROM affiliates WHERE email=?)", (email,))
                account_access.delete_profile(db, email)
                db.execute("DELETE FROM preferences WHERE email=?", (email,))
                db.execute("DELETE FROM recovery WHERE email=?", (email,))
                db.execute("DELETE FROM google_identities WHERE email=?", (email,))
                db.execute("DELETE FROM referrals WHERE code IN (SELECT code FROM affiliates WHERE email=?) OR email=?",(email,email))
                db.execute("DELETE FROM affiliates WHERE email=?",(email,))
                db.execute("DELETE FROM ticket_events WHERE ticket IN (SELECT id FROM tickets WHERE email=?)",(email,))
                db.execute("DELETE FROM tickets WHERE email=?",(email,))
                db.execute("DELETE FROM demo_usage WHERE order_id IN (SELECT id FROM demo_orders WHERE email=?)", (email,))
                db.execute("DELETE FROM demo_orders WHERE email=?", (email,))
                db.execute("DELETE FROM sessions WHERE email=?", (email,))
                db.execute("DELETE FROM users WHERE email=?", (email,))
                return 200, {}
            replacement = data.get("newPassword")
            if not isinstance(replacement, str) or not 10 <= len(replacement) <= 128:
                return 400, {"error": "Use a password of 10 to 128 characters."}
            salt = secrets.token_bytes(16)
            db.execute("UPDATE users SET salt=?,digest=? WHERE email=?", (salt, derive(replacement, salt), email))
            db.execute("DELETE FROM recovery WHERE email=?", (email,))
            db.execute("DELETE FROM admin_verifications WHERE session IN (SELECT token FROM sessions WHERE email=?)",
                       (email,))
            db.execute("DELETE FROM sessions WHERE email=? AND token!=?", (email, proof))
            return 200, {"email": email}
        email, password = data.get("email"), data.get("password")
        if not isinstance(email, str) or not isinstance(password, str):
            raise ValueError()
        email = email.strip().lower()
        if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            return 400, {"error": "Enter a valid email address."}
        if not 10 <= len(password) <= 128:
            return 400, {"error": "Use a password of 10 to 128 characters."}
        db.execute("BEGIN IMMEDIATE")
        if self.path == "/register":
            code = data.get("referral")
            if code and (not isinstance(code,str) or not db.execute("SELECT 1 FROM affiliates WHERE code=?", (code,)).fetchone()):
                return 400, {"error":"Invalid referral code."}
            salt = secrets.token_bytes(16)
            try:
                db.execute("INSERT INTO users VALUES (?,?,?)", (email, salt, derive(password, salt)))
            except sqlite3.IntegrityError:
                return 409, {"error": "Account already exists. Try signing in."}
            partners.bind(db, email, data, now)
        else:
            row = db.execute("SELECT salt,digest FROM users WHERE email=?", (email,)).fetchone()
            digest = derive(password, row[0] if row and row[0] else bytes(16))
            if not row or not hmac.compare_digest(digest, row[1]):
                return 401, {"error": "Incorrect email or password."}
        session = issue_session(db, email, now)
        if self.web_api and self.path == "/login":
            admin.password_login(db, email, fingerprint(session["token"]), now)
        return 200, session

    def dispatch(self):
        if self.command == "POST" and self.path in (managed_ai.AI_PATH, managed_ai.VOICE_TICKET_PATH):
            return managed_ai.dispatch(self, DB)
        if self.command == "GET" and self.path.split("?", 1)[0] == managed_ai.VOICE_PATH:
            return managed_voice.serve_voice(self, DB)
        public = beta_web.origin(self.headers.get("Host", ""))
        self.public = public
        if self.command == "POST" and self.path == "/site/support-chat":
            return site_chat.handle(self, public, release_directory() / "windows-release.json")
        self.web_api = self.path.startswith("/web-api/")
        web_token = beta_web.cookie_token(self.headers, public) if public else ""
        self.web_proof = fingerprint(web_token) if web_token else b""
        cookie = None
        self.channel_cookie = None
        if self.web_api:
            if not public or (self.command == "POST" and self.headers.get("Origin") != public):
                self.send_error(403)
                return
            self.path = self.path[len("/web-api"):]
        elif self.command == "GET" and self.path.split("?", 1)[0] in (google_login.BROWSER, google_login.CALLBACK):
            try:
                with closing(sqlite3.connect(DB, timeout=10)) as db:
                    return google_login.browser_request(self, db, public, google_login.configuration(), int(time.time()))
            except (ValueError, sqlite3.Error):
                self.send_error(503, "Google sign-in is temporarily unavailable.")
                return
        elif public and (self.command == "GET" or (
                self.command == "HEAD" and self.path.partition("?")[0] in ("/", "/overview", "/zh", "/en")
        )) and not (self.path in ("/support", "/affiliate") and "Authorization" in self.headers):
            # The desktop client reads its ticket list at the same path as the browser page.
            route = self.path.split("?", 1)[0]
            def redirect_local(target, status=302):
                self.send_response(status)
                self.send_header("Location", target)
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", "0")
                self.end_headers()

            if route == "/ui-language":
                body = json.dumps({"language": ip_language.detect(self)}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "private, no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if route in ("/", "/overview"):
                query = parse_qs(self.path.partition("?")[2])
                if ip_language.home_language(self, query) == "en":
                    route = "/en"
            if route in ("/", "/en", "/overview", "/zh", "/pricing", "/en/pricing"):
                query = parse_qs(self.path.partition("?")[2])
                if re.fullmatch("[0-9a-f]{16}",query.get("ref",[""])[0]):
                    params = {key:query[key][0][:64] for key in ("ref","utm_source","utm_campaign","ow_test","country") if key in query}
                    return redirect_local(("/en" if route.startswith("/en") else "")+"/affiliate?"+urlencode(params))
                # Consolidate aliases after referral handling. Keep the original query
                # encoding; browsers carry the fragment across these redirects.
                original, sep, raw = self.path.partition("?")
                if original == "/zh":
                    return redirect_local("/?lang=zh" + ("&" + raw if raw else ""), 301)
                if original == "/overview":
                    return redirect_local("/" + sep + raw, 301)
                if original == "/" and (route == "/en" or query.get("lang", [""])[0] == "en"):
                    return redirect_local("/en" + sep + raw)
            signed_in = False
            if web_token and route in beta_web.ACCOUNT_MENU_ROUTES:
                with closing(sqlite3.connect(DB)) as db:
                    identity = db.execute("SELECT p.id FROM sessions s JOIN account_profiles p USING(email) "
                                          "WHERE token=? AND expires>?",(self.web_proof,int(time.time()))).fetchone()
                    signed_in = bool(identity)
                    if identity and route in ("/pricing","/en/pricing"):
                        domestic = partners.currency_for(db,identity[0]) == 'CNY'
                        if domestic and route == "/en/pricing":
                            return redirect_local("/pricing?lang=zh")
                        if not domestic and route == "/pricing":
                            return redirect_local("/en/pricing")
            if beta_web.page(self, route, signed_in, public):
                return
        downloads = {"/downloads/windows-installer": "Install-Windows.ps1",
                     "/downloads/windows-legacy": "Interview-Assistant-Windows-67b6dd0.zip"}
        if self.command == "GET" and self.path in ("/release/windows", "/release/windows-current"):
            file = windows_releases.manifest_path(release_directory(), self.path == "/release/windows")
            if not file.is_file():
                self.send_error(404,"No Windows release manifest");return
            body=file.read_bytes()
            self.send_response(200);self.send_header("Content-Type","application/json")
            self.send_header("Cache-Control","no-store");self.send_header("Content-Length",str(len(body)))
            self.end_headers();self.wfile.write(body);return
        update_map = re.fullmatch(r"/release/windows-map/([a-f0-9]{64})", self.path)
        if update_map and self.command in ("GET", "HEAD"):
            file = release_directory() / ("windows-map-" + update_map[1] + ".gz")
            if not file.is_file():
                self.send_error(404)
                return
            return send_local_download(self, file, file.name)
        archive = windows_releases.download_name(release_directory(), self.path)
        download = downloads.get(self.path) or archive
        if self.command in ("GET", "HEAD") and download:
            file = release_directory() / download
            if not file.is_file():
                self.send_error(404, "This platform build has not been published.")
                return
            filename = "Interview-Assistant-Windows-x64.zip" if self.path == "/downloads/windows" else file.name
            if archive and os.getenv("ACCOUNT_NGINX_DOWNLOADS") == "1":
                # Only the manifest-selected immutable ZIP can reach the internal location.
                self.send_response(200)
                if self.path == "/downloads/windows":
                    self.record_page(self.path)
                self.send_header("X-Accel-Redirect", "/_windows/" + archive)
                self.send_header("Content-Disposition", 'attachment; filename="' + filename + '"')
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            return send_local_download(self, file, filename)
        if self.command == "HEAD":
            self.send_error(404)
            return
        try:
            with closing(sqlite3.connect(DB, timeout=10)) as db, db:
                status, result = self.route(db)
                if self.web_api and status == 200 and self.path in ('/register', '/login', '/admin/session'):
                    # Keep reporting failures isolated from authentication.
                    db.execute("SAVEPOINT channel_update")
                    try:
                        if self.path != '/admin/session':
                            channels.identify(self, db, result, int(time.time()))
                        elif result.get('verified'):
                            self.channel_cookie = channels.staff_cookie(db, self.headers, public)
                    except sqlite3.Error:
                        db.execute("ROLLBACK TO channel_update")
                    finally:
                        db.execute("RELEASE channel_update")
        except (ValueError, UnicodeError):
            status, result = 400, {"error": "Invalid request."}
        except sqlite3.Error:
            status, result = 503, {"error": "Account database unavailable."}
        except OSError:
            status, result = 503, {"error": "Recovery mailbox unavailable."}
        if self.web_api and status == 200:
            if self.path in ("/login", "/register"):
                cookie = beta_web.session_cookie(public, result.pop("token"))
            elif self.path in ("/logout", "/delete-account"):
                cookie = beta_web.session_cookie(public, "")
        body = json.dumps(result).encode()
        self.send_response(status)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        if self.channel_cookie:
            self.send_header("Set-Cookie", self.channel_cookie)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_request(self, code='-', size='-'):
        self.response_status = code

    def do_GET(self):
        self.response_status = None
        try:
            self.dispatch()
        finally:
            if self.response_status and getattr(self, 'public', None) and not self.web_api:
                try:
                    traffic.record_crawl(self, DB, self.response_status, int(time.time()))
                except (sqlite3.Error, OSError, ValueError):
                    pass  # Analytics must not affect the response.

    do_POST = dispatch

    def do_HEAD(self):
        if self.path.startswith("/downloads/") or self.path.partition("?")[0] in ("/", "/overview", "/zh", "/en"):
            self.dispatch()
        elif self.path.startswith("/_windows/"):
            self.send_error(404)
        else:
            self.send_error(501)


def initialize_database():
    with closing(sqlite3.connect(DB)) as db:
        db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, salt BLOB NOT NULL, digest BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (token BLOB PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email), expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS demo_orders(id TEXT PRIMARY KEY,email TEXT NOT NULL,plan TEXT NOT NULL,confirmed INTEGER DEFAULT 0,expires INTEGER);
        CREATE INDEX IF NOT EXISTS demo_owner ON demo_orders(email);
        CREATE TABLE IF NOT EXISTS demo_usage(order_id TEXT NOT NULL,id TEXT NOT NULL, PRIMARY KEY(order_id,id));
        CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,email TEXT NOT NULL,message TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS affiliates(email TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS referrals(email TEXT PRIMARY KEY,code TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS preferences(email TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS recovery(email TEXT PRIMARY KEY,token BLOB NOT NULL,expires INTEGER NOT NULL);
        """)
        support.initialize(db)
        managed_ai.initialize(db)
        google_login.initialize(db)
        account_access.initialize(db)
        materials_sync.initialize(db)
        admin.initialize(db)
        partners.initialize(db)
        channels.initialize(db)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--admin", choices=("enroll", "grant-local", "revoke"))
    parser.add_argument("--email")
    args = parser.parse_args()
    if bool(args.admin) != bool(args.email):
        parser.error("--admin and --email must be supplied together")
    initialize_database()
    if args.admin:
        from getpass import getpass
        from sys import stdin
        if args.admin == "enroll" and not stdin.isatty():
            parser.error("Open an interactive terminal to enter the authenticator key.")
        key = getpass("Authenticator Base32 key: ") if args.admin == "enroll" else None
        code = getpass("Current authenticator code: ") if args.admin == "enroll" else None
        try:
            with closing(sqlite3.connect(DB, timeout=10)) as db, db:
                db.execute("BEGIN IMMEDIATE")
                if args.admin == "grant-local":
                    admin.grant_local(db, args.email)
                else:
                    admin.enroll(db, args.email, key, code)
        except ValueError as error:
            parser.error(str(error))
        print("Administrator access updated.")
    else:
        if os.getenv("PADDLE_LIVE_ENABLED") == "1":
            from paddle_checkout import Checkout
            Handler.checkout = Checkout(live=True)
            Handler.checkout.start(DB)
        AccountServer(("127.0.0.1", int(os.environ.get("ACCOUNT_PORT", "18745"))), Handler).serve_forever()
