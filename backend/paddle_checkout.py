"""Server-created Paddle transactions and verified one-time access grants."""
import http.client
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing

import account_access
import partners
import hashlib
import hmac
import uuid
import payment_alerts

PASS_DAYS = {"monthly": 30, "quarterly": 90}
# Retain retired durations for verified orders created before a catalog change.
PACK_HOURS = {"pass2h": 2, "starter5h": 5}
TX = re.compile(r"txn_[a-z0-9]{26}")
LIVE_AMOUNTS = {"pass2h": 1999, "monthly": 7999, "quarterly": 17999}


def pricing(body, prices):
    monthly, quarterly = prices["monthly"][1], prices["quarterly"][1]
    savings = 3 * monthly - quarterly
    def usd(cents):
        return f"${cents / 100:.2f}".encode()
    if savings <= 0:
        body = body.replace(b'Save $59.98', b'90 days').replace(b', saving you $59.98', b'')
        body = body.replace(b'How much do I save with Quarterly Pro?', b'How do the pass prices compare?')
    amounts = {b"$19.99": prices["pass2h"][1],
               b"$79.99": monthly, b"$179.99": quarterly, b"$239.97": 3 * monthly,
               b"$59.98": savings, b"$2.67": monthly / 30, b"$60.00": quarterly / 3}
    return re.sub(rb"\$[0-9]+(?:\.[0-9]+)?", lambda m: usd(amounts[m[0]]) if m[0] in amounts else m[0], body)


class Checkout:
    def __init__(self, *, live):
        self.mode = "live" if live else "sandbox"
        self.table = "paddle_live_orders" if live else "paddle_sandbox_orders"
        self.host = "api.paddle.com" if live else "sandbox-api.paddle.com"
        self.key = os.getenv("PADDLE_" + self.mode.upper() + "_API_KEY", "")
        self.webhook_secret = os.getenv("PADDLE_" + self.mode.upper() + "_WEBHOOK_SECRET", "")
        self.token = None
        self.prices = {}
        self.creating = threading.Lock()
        self.alerts = live and payment_alerts.configured()

    def configure(self):
        prefix = "PADDLE_" + self.mode.upper() + "_"
        token = os.getenv(prefix + "CLIENT_TOKEN", "")
        live = self.mode == "live"
        key_prefix, client_prefix = ("pdl_live_apikey_", "live_") if live else ("pdl_sdbx_apikey_", "test_")
        if not re.fullmatch(key_prefix + r"[\w-]+", self.key) or not re.fullmatch(client_prefix + r"[\w-]+", token):
            raise ValueError("Paddle credentials do not match the checkout environment.")
        prices = {p: os.getenv(prefix + p.upper() + "_PRICE", "") for p in LIVE_AMOUNTS}
        if len(set(prices.values())) != len(LIVE_AMOUNTS) or not all(re.fullmatch(r"pri_[a-z0-9]{26}", p) for p in prices.values()):
            raise ValueError("Configure three distinct price IDs.")
        if live:
            self.prices = {plan: (value, LIVE_AMOUNTS[plan]) for plan, value in prices.items()}
        else:
            self.prices = {plan: self.read_price(value) for plan, value in prices.items()}
        self.token = token

    def start(self, db_path):
        self.configure()
        with closing(sqlite3.connect(db_path)) as db:
            self.initialize(db)
        threading.Thread(target=self.monitor, args=(db_path,), daemon=True).start()
        if self.alerts:
            threading.Thread(target=payment_alerts.worker, args=(db_path,), daemon=True).start()

    def read_price(self, price):
        data = self.api("/prices/" + price)
        unit = data["unit_price"]
        if (data["id"] != price or data["status"] != "active" or data["billing_cycle"] is not None
                or unit["currency_code"] != "USD" or int(unit["amount"]) <= 0
                or data.get("unit_price_overrides") or data["tax_mode"] != "external"):
            raise ValueError("Use active one-time USD prices, external tax and no regional overrides.")
        return price, int(unit["amount"])

    def api(self, path, payload=None):
        # No redirects or user-supplied hosts. Never log payment data or API responses.
        with closing(http.client.HTTPSConnection(self.host, timeout=10)) as conn:
            conn.request("POST" if payload else "GET", path, json.dumps(payload) if payload else None,
                         {"Authorization": "Bearer " + self.key,
                          "Content-Type": "application/json", "Paddle-Version": "1"})
            response = conn.getresponse()
            if response.status not in (200, 201):
                raise ValueError("Paddle request failed")
            return json.loads(response.read())["data"]

    def initialize(self, db):
        if self.alerts:
            payment_alerts.initialize(db)
        db.execute(f"""CREATE TABLE IF NOT EXISTS {self.table} (
            txn TEXT PRIMARY KEY, owner TEXT NOT NULL, plan TEXT NOT NULL, price TEXT NOT NULL, cents INTEGER NOT NULL,
            nonce TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, next_check INTEGER NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending', granted_until INTEGER
        )""")
        columns = {r[1] for r in db.execute(f"PRAGMA table_info({self.table})")}
        for definition in ("discount INTEGER NOT NULL DEFAULT 0","partner TEXT DEFAULT ''",
                           "source TEXT DEFAULT 'direct'", "country TEXT DEFAULT 'ZZ'"):
            if definition.split()[0] not in columns:
                db.execute(f"ALTER TABLE {self.table} ADD COLUMN {definition}")
        db.execute("""CREATE TABLE IF NOT EXISTS paddle_events(event TEXT PRIMARY KEY, received INTEGER)""")
        db.execute(f"CREATE INDEX IF NOT EXISTS pending_{self.table} ON {self.table}(state,next_check)")

    def billing(self, db, owner, now):
        rows = db.execute(f"""SELECT o.plan,a.at,o.granted_until,o.cents FROM {self.table} o
                             JOIN access_audit a ON a.request_id='paddle:' || o.txn
                             WHERE o.owner=? AND o.state='active' ORDER BY a.id DESC LIMIT 20""", (owner,)).fetchall()
        result = {"mode": self.mode, "plan": "free", "credits": None,
                  "history": [{"plan": plan, "confirmedAt": at, "subtotal": cents}
                              for plan, at, _, cents in rows]}
        current = db.execute(f"""SELECT plan,granted_until FROM {self.table}
            WHERE owner=? AND state='active' AND granted_until>? ORDER BY granted_until DESC LIMIT 1""",
            (owner, now)).fetchone()
        if current:
            result.update(plan=current[0], expires=current[1])
        elif db.execute("SELECT 1 FROM interview_trials WHERE account_id=? AND paid=1 AND seconds>0", (owner,)).fetchone():
            result.update(plan="hours")
        return result

    def create(self, db, owner, plan, now):
        if not isinstance(plan, str) or plan not in LIVE_AMOUNTS:
            return 400, {"error": "Unknown plan."}
        if partners.currency_for(db,owner) != 'USD':
            return 403, {"error": "This account uses CNY hour packs. Open Chinese pricing."}
        price, cents = self.prices[plan]
        partner, source, country = partners.attribution(db,owner)
        discount = 0
        if partner and not db.execute(f"SELECT 1 FROM {self.table} WHERE owner=? AND state IN ('active','review')",
                                      (owner,)).fetchone():
            # Never create two redeemable discounted checkouts for the same account.
            held = db.execute(f"SELECT txn,plan,price,cents,discount FROM {self.table} WHERE owner=? AND discount>0 AND state='pending'",
                              (owner,)).fetchone()
            if held:
                if self.prices.get(held[1]) != (held[2], held[3] + held[4]):
                    return 409, {"error":"A previous discounted checkout uses an older price. Contact support."}
                if held[1] != plan:
                    return 409, {"error":"Your first-order offer is reserved. Reopen the original plan or contact support."}
                return 200, {"transactionId":held[0]}
            discount = (cents+5)//10
        pending = db.execute(f"SELECT txn FROM {self.table} WHERE owner=? AND plan=? AND price=? AND cents=? "
                             "AND state='pending' AND created>? ORDER BY created DESC LIMIT 1",
                             (owner, plan, price, cents, now - 900)).fetchone()
        if pending:
            return 200, {"transactionId": pending[0]}
        nonce = secrets.token_hex(20)
        try:
            if self.mode == "live" and self.read_price(price) != (price, cents):
                return 503, {"error": "Price has changed. Please contact support."}
            payload = {"items": [{"price_id":price, "quantity":1}], "currency_code":"USD",
                       "collection_mode":"automatic","custom_data":{"order":nonce}}
            if discount:
                payload["discount"] = {"type":"percentage","amount":"10","description":"Referral first purchase"}
            result = self.api("/transactions", payload)
            txn = result["id"]
            if not TX.fullmatch(txn):
                raise ValueError()
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError):
            return 502, {"error": "Checkout is temporarily unavailable."}
        db.execute(f"INSERT INTO {self.table}(txn,owner,plan,price,cents,nonce,created,next_check,"
                   "discount,partner,source,country) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                   (txn,owner,plan,price,cents-discount,nonce,now,now+4,discount,partner,source,country))
        db.commit()
        return 200, {"transactionId": txn}

    @staticmethod
    def matches(data, price, nonce, amount, discount=0):
        items = data["items"]
        lines = data["details"]["line_items"]
        return (data["custom_data"]["order"] == nonce and data["currency_code"] == "USD"
                and data["collection_mode"] == "automatic" and data.get("subscription_id") is None
                and len(items) == len(lines) == 1 and items[0]["price"]["billing_cycle"] is None
                and items[0]["price"]["id"] == lines[0]["price_id"] == price
                and items[0]["quantity"] == lines[0]["quantity"] == 1
                and lines[0]["totals"]["subtotal"] == str(amount+discount)
                and lines[0]["totals"]["discount"] == str(discount)
                and int(lines[0]["totals"]["total"]) == amount + int(lines[0]["totals"].get("tax","0"))
                and int(lines[0]["totals"]["total"]) > 0
                and sum(int(p["amount"]) for p in data["payments"] if p["status"] == "captured")
                == int(lines[0]["totals"]["total"]))

    def reconcile(self, db, txn, now):
        # Only server-created transaction IDs are queued. Never hold a write lock during HTTPS.
        if not TX.fullmatch(txn):
            raise ValueError()
        data = self.api("/transactions/" + txn)
        if data["id"] != txn:
            return
        terminal = data["status"] in ("completed", "canceled")
        if not terminal and not (self.alerts and data.get("payments")):
            return
        with db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(f"SELECT owner,plan,price,nonce,cents,discount,partner,source,country FROM {self.table} "
                             "WHERE txn=? AND state='pending'", (txn,)).fetchone()
            if not row:
                return
            owner, plan, price, nonce, amount, discount, partner, source, country = row
            days = PASS_DAYS.get(plan, 0)
            hours = PACK_HOURS.get(plan)
            state, end = ("canceled" if terminal else "pending"), None
            if data["status"] == "completed":
                profile = db.execute("SELECT revision,manual_end,trial_left,paid,email FROM (" + account_access.ACCESS +
                                     ") WHERE id=:id", {"now": now, "id": owner}).fetchone()
                state = "review"
                if (profile and partners.currency_for(db,owner)=='USD'
                        and self.matches(data, price, nonce, amount, discount)):
                    revision, previous, trial, paid, email = profile
                    if hours:
                        user = dict(id=owner, email=email, revision=revision,
                                    access=account_access.access_fields(previous, now, trial, paid))
                        partners.credit_hours(db, "paddle-" + self.mode, user, hours, "paddle:" + txn, now, 0)
                    else:
                        # Pause a running paid meter at the verified purchase time.
                        if paid:
                            db.execute("""UPDATE interview_trials SET seconds=?,seen=NULL,session=NULL,run=NULL
                                          WHERE account_id=?""", (trial, owner))
                            previous = None
                        elif trial is not None:
                            db.execute("DELETE FROM interview_trials WHERE account_id=?", (owner,))
                        end = max(now, previous or 0) + PASS_DAYS[plan] * account_access.DAY
                        db.execute("""INSERT INTO access_audit
                            (request_id,actor_id,target_id,at,action,reason,old_end,new_end,change_value,expected_revision)
                            VALUES(?,?,?,?,?,?,?,?,?,?)""",
                                   ("paddle:" + txn, "paddle-" + self.mode, owner, now, "extend",
                                    "Paddle " + self.mode + " " + plan, previous, end, days, revision))
                    if partner and partner != owner:
                        db.execute("""INSERT INTO partner_orders(payment,id,buyer,partner,days,hours,cents,rate,created,
                                      actor,currency,source,country) VALUES(?,?,?,?,?,?,?,?,?,?,'USD',?,?)""",
                                   (txn,str(uuid.uuid4()),owner,partner,days,hours,amount,partners.RATE_BPS,now,'paddle-'+self.mode,source,country))
                    state = "active"
            if self.alerts:
                payment_alerts.enqueue(db, txn, plan, amount, now, data, state, end)
            if terminal:
                db.execute(f"UPDATE {self.table} SET state=?, granted_until=?, next_check=? WHERE txn=?", (state,end,now+60,txn))

    def sync_adjustments(self, db, txn, now):
        # Fetch authoritative adjustment objects; the webhook only wakes the poller.
        if not TX.fullmatch(txn):
            raise ValueError()
        items = self.api("/adjustments?transaction_id=" + txn + "&per_page=50")
        if not isinstance(items,list):
            raise ValueError()
        with db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT cents FROM partner_orders WHERE payment=? AND currency='USD' AND actor=?",
                             (txn,'paddle-'+self.mode)).fetchone()
            if not row:
                return
            blocked = len(items)>=50
            for item in items:
                if item['transaction_id'] != txn or item['currency_code'] != 'USD':
                    raise ValueError()
                action, state = item['action'],item['status']
                if action not in ('refund','chargeback','chargeback_warning','credit'):
                    continue
                if state=='pending_approval' or (action=='chargeback_warning' and state=='approved'):
                    blocked=True
                    continue
                receipt = item['id']
                if not re.fullmatch(r'adj_[a-z0-9]{26}',receipt):
                    raise ValueError()
                if state == 'reversed':
                    # Retain both records. A reversal credits the earlier deduction once.
                    db.execute("""INSERT OR IGNORE INTO partner_refunds
                        SELECT ?,payment,-cents,?,actor FROM partner_refunds
                        WHERE payment=? AND receipt=?""", ('reverse-'+receipt, now, txn, receipt))
                if state != 'approved':
                    continue
                cents = int(item['totals']['subtotal'])
                if cents < 0:
                    raise ValueError()
                if cents:
                    db.execute("INSERT OR IGNORE INTO partner_refunds VALUES(?,?,?,?,?)",
                               (receipt,txn,cents,now,'paddle-'+self.mode))
            db.execute("UPDATE partner_orders SET blocked=? WHERE payment=?", (blocked,txn))

    def webhook(self, handler, db, now):
        if not self.webhook_secret:
            return 404, {}
        size = int(handler.headers.get('Content-Length','0'))
        if not 0 < size <= 1024*1024:
            return 400, {}
        raw = handler.rfile.read(size)
        parts = handler.headers.get('Paddle-Signature','').split(';')
        timestamp = next((p[3:] for p in parts if p.startswith('ts=')), '')
        if not re.fullmatch('[0-9]{10}',timestamp) or abs(now-int(timestamp))>300:
            return 403, {}
        signature = hmac.new(self.webhook_secret.encode(),timestamp.encode()+b':'+raw,hashlib.sha256).hexdigest()
        if not any(hmac.compare_digest(p,'h1='+signature) for p in parts):
            return 403, {}
        event=json.loads(raw)
        if not isinstance(event, dict) or not isinstance(event.get('data'),dict) or not isinstance(event.get('event_id'),str):
            return 400, {}
        if event.get('event_type') not in ('transaction.completed','transaction.canceled','adjustment.created','adjustment.updated'):
            return 200, {}
        txn = event['data'].get('transaction_id') or event['data'].get('id')
        if not isinstance(txn,str) or not TX.fullmatch(txn):
            return 400, {}
        if db.execute("INSERT OR IGNORE INTO paddle_events VALUES(?,?)",(event['event_id'],now)).rowcount:
            db.execute(f"UPDATE {self.table} SET next_check=? WHERE txn=?", (now,txn))
        return 200, {}

    def tick(self, db, now):
        row = db.execute(f"SELECT txn,created FROM {self.table} WHERE state='pending' "
                         "AND next_check<=? ORDER BY next_check LIMIT 1", (now,)).fetchone()
        if not row:
            active = db.execute(f"""SELECT txn FROM {self.table} WHERE state='active' AND partner!=''
                         AND next_check<=? ORDER BY next_check LIMIT 1""",(now,)).fetchone()
            if active:
                with db:
                    db.execute(f"UPDATE {self.table} SET next_check=? WHERE txn=?",(now+300,active[0]))
                try:
                    self.sync_adjustments(db,active[0],now)
                except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, IndexError):
                    with db:
                        db.execute("UPDATE partner_orders SET blocked=1 WHERE payment=?",active)
                    raise
            return
        txn, created = row
        age = now - created
        delay = 5 if age < 600 else 60 if age < 3600 else 3600 if age < 86400 else 86400
        with db:
            db.execute(f"UPDATE {self.table} SET next_check=? WHERE txn=?", (now + delay, txn))
        self.reconcile(db, txn, now)

    def monitor(self, db_path):
        with closing(sqlite3.connect(db_path, timeout=10)) as db:
            while True:
                try:
                    self.tick(db, int(time.time()))
                except (OSError, http.client.HTTPException, sqlite3.Error, ValueError, KeyError, TypeError, IndexError):
                    print("Paddle verification unavailable. Retrying automatically.", flush=True)
                time.sleep(1)

    def route(self, handler, db, proof, now):
        if not handler.web_api and handler.command=='POST' and handler.path=='/paddle/webhook':
            return self.webhook(handler,db,now)
        if self.mode == "live" and handler.path.startswith("/demo-"):
            return 404, {}
        if handler.command == "GET" and handler.path in ("/account", "/billing"):
            status, result = handler.base_route(db)
            if status != 200:
                return status, result
            if handler.path == "/account":
                result["billing"] = self.billing(db, result["accountId"], int(time.time()))
                return status, result
            owner = db.execute("SELECT p.id FROM sessions s JOIN account_profiles p ON p.email=s.email "
                               "WHERE s.token=?", (proof,)).fetchone()
            if not owner:
                return 401, {}
            statement = self.billing(db, owner[0], int(time.time()))
            if "hourOrders" in result:
                statement["hourOrders"] = result["hourOrders"]
            return 200, statement
        if not handler.path.startswith("/paddle/"):
            return handler.base_route(db)
        if not handler.web_api or (self.mode == "live" and handler.public != "https://offerwinner.com"):
            return 404, {}
        user = db.execute("SELECT p.id FROM sessions s JOIN account_profiles p ON p.email=s.email "
                          "WHERE s.token=? AND s.expires>?", (handler.web_proof, now)).fetchone()
        if not user:
            return 401, {"error": "Sign in first."}
        if handler.command == "POST" and handler.path == "/paddle/orders":
            size = int(handler.headers.get("Content-Length", "0"))
            if not 0 < size <= 256 or handler.headers.get_content_type() != "application/json":
                raise ValueError()
            params = json.loads(handler.rfile.read(size))
            if not isinstance(params, dict) or set(params) != {"plan"}:
                raise ValueError()
            if not self.creating.acquire(timeout=2):
                return 503, {"error": "Checkout busy. Please retry."}
            try:
                return self.create(db, user[0], params["plan"], now)
            finally:
                self.creating.release()
        if handler.command == "POST" and handler.path.startswith("/paddle/recheck/"):
            txn = handler.path.removeprefix("/paddle/recheck/")
            if not TX.fullmatch(txn) or handler.headers.get("Content-Length", "0") != "0":
                return 400, {}
            # A browser event can only expedite an authenticated user's pending API lookup.
            db.execute(f"UPDATE {self.table} SET next_check=? WHERE txn=? AND owner=? "
                       "AND state='pending' AND next_check>?", (now, txn, user[0], now + 5))
            return 202, {}
        if handler.command == "GET" and handler.path.startswith("/paddle/orders/"):
            row = db.execute(f"SELECT state,plan,granted_until FROM {self.table} WHERE txn=? AND owner=?",
                             (handler.path.removeprefix("/paddle/orders/"), user[0])).fetchone()
            if row:
                return 200, {"state": row[0], "plan": row[1], "expiresAt": row[2]}
        return 404, {}
