import http.client
import hashlib
import hmac
import io
from types import SimpleNamespace
import partners
import admin
import json
import secrets
import sqlite3
import tempfile
import threading
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import paddle_sandbox as paddle
import server
import account_access
import payment_alerts


class Sandbox(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(server, "DB", root / "test.sqlite3"))
        self.enterContext(patch.dict("os.environ", {"ACCOUNT_PUBLIC_ORIGIN": ""}, clear=True))
        server.initialize_database()
        self.db = self.enterContext(closing(sqlite3.connect(server.DB)))
        self.checkout = paddle.Checkout(live=False)
        self.enterContext(patch.object(paddle.SandboxHandler, "checkout", self.checkout))
        self.checkout.initialize(self.db)
        self.transactions = {}
        self.enterContext(patch.object(self.checkout, "api", self.provider))
        self.prices = {"pass2h": ("pri_" + "d"*26, 1999),
                       "monthly": ("pri_" + "a"*26, 7999), "quarterly": ("pri_" + "b"*26, 17999)}
        self.enterContext(patch.object(self.checkout, "prices", self.prices))
        self.enterContext(patch.object(self.checkout, "token", "test_local"))
        self.http = self.enterContext(server.AccountServer(("127.0.0.1", 0), paddle.SandboxHandler))
        worker = threading.Thread(target=self.http.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)
        self.cookie = ""
        self.register("first")

    def provider(self, path, payload=None):
        if payload is None:
            return self.transactions[path.split("/")[-1]]
        self.assertEqual(path, "/transactions")
        price = payload["items"][0]["price_id"]
        cents = str(dict(self.prices.values())[price])
        txn = "txn_" + secrets.token_hex(13)
        data = {"id": txn, "custom_data": payload["custom_data"], "status": "ready",
                "currency_code": "USD", "collection_mode": "automatic",
                "items": [{"quantity": 1, "price": {"id": price, "billing_cycle": None}}],
                "payments": [{"status": "captured", "amount": cents}],
                "details": {"line_items": [{"quantity": 1, "price_id": price,
                            "totals": {"subtotal": cents, "discount": "0", "total": cents}}]}}
        if payload.get("discount"):
            self.assertEqual(payload["discount"]["amount"],"10")
            discount = (int(cents)+5)//10
            net = int(cents)-discount
            data['details']['line_items'][0]['totals'].update(discount=str(discount),total=str(net))
            data['payments'][0]['amount']=str(net)
        self.transactions[txn] = data
        return data

    def call(self, path, data=None, status=200, origin=None):
        host, port = self.http.server_address
        headers = {"Origin": origin or f"http://{host}:{port}", "Cookie": self.cookie,
                   "Content-Type": "application/json"}
        with closing(http.client.HTTPConnection(host, port, timeout=5)) as client:
            client.request("POST" if data is not None else "GET", path,
                           json.dumps(data) if data is not None else None, headers)
            response = client.getresponse()
            body = response.read()
            self.assertEqual(response.status, status)
            if response.getheader("Set-Cookie"):
                self.cookie = response.getheader("Set-Cookie").split(";")[0]
            if response.getheader("Content-Type") == "application/json":
                return json.loads(body)
            return body

    def register(self, name):
        self.call("/web-api/register", {"email": name+"@example.org", "password": secrets.token_hex(16)})

    def order(self, plan="monthly"):
        return self.call("/web-api/paddle/orders", {"plan": plan})["transactionId"]

    def purchase(self, plan, now):
        txn = self.order(plan)
        self.transactions[txn]["status"] = "completed"
        self.checkout.reconcile(self.db, txn, now)
        self.checkout.reconcile(self.db, txn, now)
        return txn

    def test_hours_stack_once_and_pause_during_calendar_passes(self):
        now = int(time.time())
        email = "first@example.org"
        buyer = self.call("/web-api/account")["accountId"]
        def remaining(at):
            return account_access.access_for(self.db, email, at)["trialRemaining"]

        txn = self.purchase("pass2h", now)
        self.assertIsNone(self.call("/web-api/paddle/orders/" + txn)["expiresAt"])
        self.assertEqual(remaining(now), 2*3600 + 1800)
        self.assertEqual(self.checkout.billing(self.db, buyer, now)["plan"], "hours")
        with self.db:
            account_access.start_interview(self.db, email, now, b"local", "run")
        self.purchase("monthly", now+7)
        end = now + 7 + 30*86400
        self.purchase("pass2h", now+8)
        self.assertEqual(account_access.access_for(self.db, email, now+9)["expiresAt"], end)
        self.assertEqual(self.checkout.billing(self.db, buyer, now+9)["plan"], "monthly")
        self.purchase("quarterly", now+10)
        end += 90*86400
        self.assertEqual(account_access.access_for(self.db, email, end-1)["expiresAt"], end)
        self.assertEqual(remaining(end+86400), 4*3600 + 1800 - 7)
        billing = self.checkout.billing(self.db, buyer, end)
        self.assertEqual(billing["plan"], "hours")
        self.assertEqual([r["subtotal"] for r in billing["history"]], [17999, 1999, 7999, 1999])

    def test_retired_pack_cannot_be_ordered_but_existing_checkout_can_settle(self):
        self.call("/web-api/paddle/orders", {"plan": "starter5h"}, 400)
        self.assertFalse(self.transactions)
        self.assertNotIn(b"starter5h", self.call("/en/pricing"))
        # Reproduce a pending transaction from the prior catalog.
        with patch.dict(self.prices, {"starter5h": ("pri_" + "e"*26, 2999)}), \
             patch.dict("paddle_checkout.LIVE_AMOUNTS", {"starter5h": 2999}):
            txn = self.order("starter5h")
        self.transactions[txn]["status"] = "completed"
        for _ in range(2):
            self.checkout.reconcile(self.db, txn, int(time.time()))
        self.assertEqual(self.call("/web-api/account")["access"]["trialRemaining"], 5*3600 + 1800)

    def test_hour_pack_rejects_wrong_amount_and_preserves_free_time(self):
        now = int(time.time())
        txn = self.order("pass2h")
        self.transactions[txn]["status"] = "completed"
        self.transactions[txn]["payments"][0]["amount"] = "999"
        self.checkout.reconcile(self.db, txn, now)
        self.assertEqual(self.call("/web-api/paddle/orders/" + txn)["state"], "review")
        self.assertEqual(self.call("/web-api/account")["access"]["trialRemaining"], 1800)
        self.assertEqual(self.db.execute("SELECT count(*) FROM access_audit").fetchone()[0], 0)

    def test_referral_discount_repeat_sales_adjustments_and_settlement(self):
        partner_cookie = self.cookie
        code = self.call('/web-api/affiliate-usd')['code']
        visitor = 'a'*36
        self.call('/web-api/affiliate-visit',dict(code=code,visitor=visitor,source='youtube',country='US',currency='USD'))
        user = self.call('/web-api/register',dict(email='referred@example.org', password=secrets.token_hex(15),
                         market='intl', referral=code,visitor=visitor))
        self.assertEqual(user['market'],'intl')
        self.assertEqual(self.call('/web-api/account')['market'],'intl')
        with self.db:
            status,_=partners.manage(self.db,'actor',dict(action='sale',payment='CNY001',id=user['accountId'],
                                     hours=1,cents=2800,revision=0),1,admin.target_profile)
            self.assertEqual(status,409)
        now=int(time.time())
        one=self.order()
        self.assertEqual(one,self.order())
        self.call('/web-api/paddle/orders',{'plan':'quarterly'},409)
        self.transactions[one]['status']='completed'
        self.checkout.reconcile(self.db,one,now)
        self.checkout.reconcile(self.db,one,now)
        two=self.order('quarterly')
        self.transactions[two]['status']='completed'
        self.checkout.reconcile(self.db,two,now+1)
        self.cookie=partner_cookie
        report=self.call('/web-api/affiliate-usd')
        self.assertEqual([r['commission'] for r in report['orders']],[5400,2160])
        self.assertEqual(report['frozen'],7560)
        self.assertEqual(report['channels'],[dict(source='youtube',country='US',visits=1,signups=1,buyers=1)])
        self.assertEqual(self.call('/web-api/affiliate')['total'],0)
        withdraw=dict(currency='USD',method='paypal',contact='demo@example.org')
        self.call('/web-api/affiliate-withdraw',withdraw,409)
        adjustment=dict(id='adj_'+'a'*26,transaction_id=one,currency_code='USD',action='refund',
                        status='pending_approval',totals={'subtotal':'1000'})
        with patch.object(self.checkout,'api',return_value=[adjustment]):
            self.checkout.sync_adjustments(self.db,one,now)
            self.assertTrue(self.call('/web-api/affiliate-usd')['orders'][1]['blocked'])
            adjustment['status']='approved'
            for _ in range(2):
                self.checkout.sync_adjustments(self.db,one,now)
        with self.db:
            self.db.execute("UPDATE partner_orders SET created=created-31*86400")
        self.assertEqual(self.call('/web-api/affiliate-usd')['available'],7260)
        req=self.call('/web-api/affiliate-withdraw',withdraw)
        self.call('/web-api/affiliate-withdraw',withdraw,409)
        with self.db:
            def process(action,currency):
                return partners.manage(self.db,'admin',dict(req,action=action,currency=currency,receipt='SIM-USD-001'),now,admin.target_profile)[0]
            self.assertEqual(process('claim','CNY'),409)
            self.assertEqual(process('claim','USD'),200)
            self.assertEqual(process('paid','USD'),200)
            self.assertEqual(process('paid','USD'),409)
        self.assertEqual(self.call('/web-api/affiliate-usd')['paid'],7260)
        self.assertEqual(self.call('/web-api/affiliate')['paid'],0)

    def test_cn_market_cannot_buy_usd_and_discount_tampering_stops_fulfillment(self):
        code = self.call('/web-api/affiliate-usd')['code']
        self.call('/web-api/register',dict(email='cn@example.org',password=secrets.token_hex(16),market='cn'))
        self.call('/web-api/paddle/orders',dict(plan='monthly'),403)
        self.assertEqual(self.transactions,{})
        self.call('/web-api/register',dict(email='test-discount@example.org',password=secrets.token_hex(16),
                                            market='intl',referral=code))
        txn=self.order('quarterly')
        self.transactions[txn]['status']='completed'
        self.transactions[txn]['details']['line_items'][0]['totals']['discount']='0'
        self.checkout.reconcile(self.db,txn,int(time.time()))
        self.assertEqual(self.call('/web-api/paddle/orders/'+txn)['state'],'review')
        self.assertFalse(self.db.execute('SELECT 1 FROM partner_orders').fetchone())

    def test_signed_webhook_only_schedules_verified_lookup(self):
        txn=self.order()
        now=int(time.time())
        raw=json.dumps(dict(event_type='transaction.completed',event_id='evt_test',data={'id':txn})).encode()
        self.checkout.webhook_secret='fixture'
        digest=hmac.new(b'fixture',str(now).encode()+b':'+raw,hashlib.sha256).hexdigest()
        def send(sig):
            handler=SimpleNamespace(headers={'Content-Length':str(len(raw)),'Paddle-Signature':f'ts={now};h1={sig}'},
                                    rfile=io.BytesIO(raw))
            with self.db:
                return self.checkout.webhook(handler,self.db,now)[0]
        self.assertEqual(send('bad'),403)
        self.assertEqual(send(digest),200)
        self.assertEqual(send(digest),200)
        self.assertEqual(self.db.execute('SELECT count(*) FROM paddle_events').fetchone()[0],1)
        self.assertEqual(self.call('/web-api/billing')['plan'],'free')

    def test_fulfillment_after_restart_and_price_change(self):
        page = self.call("/en/pricing")
        for expected in (b"test_local", b"$79.99", b"$179.99", b"Save $59.98", b"$239.97"):
            self.assertIn(expected, page)
        self.call("/pricing",status=302)
        saved,self.cookie=self.cookie,""
        self.assertNotIn(b"test_local", self.call("/pricing"))
        self.cookie=saved
        self.assertIn(b"Paddle.Initialize", self.call("/site/paddle-checkout.js"))
        txn = self.order()
        self.assertEqual(txn, self.order())
        now = int(time.time()) + 10
        self.checkout.tick(self.db, now)
        self.assertEqual(self.call("/web-api/account")["access"]["status"], "inactive")
        self.transactions[txn]["status"] = "completed"
        self.prices["monthly"] = ("pri_" + "c"*26, 1899)
        html = self.call("/en/pricing")
        self.assertIn(b"$18.99", html)
        self.assertIn(b"$19.99", html)
        self.assertNotIn(b"$79.99", html)
        self.assertNotIn(b"Save $", html)
        with closing(sqlite3.connect(server.DB)) as fresh:
            self.checkout.tick(fresh, now+6)
            self.checkout.reconcile(fresh, txn, now+7)
        end = now+6+30*86400
        self.assertEqual(self.call("/web-api/account")["access"], {"status": "active", "expiresAt": end})
        self.assertEqual(self.call("/web-api/paddle/orders/"+txn)["expiresAt"], end)
        other = self.order("quarterly")
        self.transactions[other]["status"] = "completed"
        self.checkout.tick(self.db, now+10)
        self.assertEqual(self.call("/web-api/account")["access"]["expiresAt"], end+90*86400)
        self.assertEqual(self.call("/web-api/account")["billing"]["plan"], "quarterly")
        history = self.call("/web-api/billing")["history"]
        self.assertEqual([item["plan"] for item in history], ["quarterly", "monthly"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM access_audit").fetchone()[0], 2)

    def test_reject_forgery_and_other_accounts(self):
        path = "/web-api/paddle/orders"
        self.call(path, {"plan": "monthly", "days": 900}, 400)
        self.call(path, {"plan": "unknown"}, 400)
        self.call(path, {"plan": "monthly"}, 403, "https://example.org")
        txn = self.order()
        self.register("second")
        self.call(path+"/"+txn, status=404)
        self.cookie = ""
        self.call(path, {"plan": "monthly"}, 401)
        self.call("/paddle/orders", {"plan": "monthly"}, 404)

    def test_invalid_payments_and_deleted_account(self):
        for field in ["amount", "price", "nonce", "payment", "partial", "currency", "recurring", "canceled", "deleted"]:
            txn = self.order()
            data = self.transactions[txn]
            data["status"] = "completed"
            if field == "amount":
                data["details"]["line_items"][0]["totals"]["subtotal"] = "1"
            if field == "price":
                data["items"][0]["price"]["id"] = self.prices["quarterly"][0]
            if field == "nonce":
                data["custom_data"]["order"] = "unknown"
            if field == "payment":
                data["payments"][0]["status"] = "error"
            if field == "partial":
                data["payments"][0]["amount"] = "1"
            if field == "currency":
                data["currency_code"] = "EUR"
            if field == "recurring":
                data["subscription_id"] = "sub_example"
            if field == "canceled":
                data["status"] = "canceled"
            if field == "deleted":
                with self.db:
                    self.db.execute("DELETE FROM account_profiles")
            self.checkout.reconcile(self.db, txn, int(time.time()))
            self.assertEqual(self.db.execute("SELECT count(*) FROM access_audit").fetchone()[0], 0, field)

    def test_live_checkout_isolation_and_price_guard(self):
        with patch.dict("os.environ", {
            "PADDLE_LIVE_API_KEY": "pdl_live_apikey_fixture", "PADDLE_LIVE_CLIENT_TOKEN": "live_fixture",
            "PADDLE_LIVE_PASS2H_PRICE": self.prices["pass2h"][0],
            "PADDLE_LIVE_MONTHLY_PRICE": self.prices["monthly"][0],
            "PADDLE_LIVE_QUARTERLY_PRICE": self.prices["quarterly"][0],
        }):
            live = paddle.Checkout(live=True)
            live.configure()
        self.assertEqual(live.host, "api.paddle.com")
        live.initialize(self.db)
        owner = self.db.execute("SELECT id FROM account_profiles").fetchone()[0]
        now = int(time.time())
        with patch.object(live, "api", self.provider), patch.object(live, "read_price") as price:
            price.return_value = (self.prices["monthly"][0], 1)
            self.assertEqual(live.create(self.db, owner, "monthly", now)[0], 503)
            self.assertFalse(self.transactions)
            price.return_value = self.prices["monthly"]
            txn = live.create(self.db, owner, "monthly", now)[1]["transactionId"]
            self.transactions[txn]["status"] = "completed"
            self.checkout.reconcile(self.db, txn, now)
            self.assertEqual(self.db.execute("SELECT count(*) FROM access_audit").fetchone()[0], 0)
            live.reconcile(self.db, txn, now)
            live.reconcile(self.db, txn, now+1)
            self.assertEqual(live.billing(self.db, owner, now)["expires"], now+30*86400)
            self.assertEqual(self.db.execute("SELECT count(*) FROM access_audit").fetchone()[0], 1)
            self.assertEqual(self.checkout.billing(self.db, owner, now)["history"], [])

    def test_live_alerts_retry_and_deduplicate_each_attempt(self):
        live = paddle.Checkout(live=True)
        live.alerts = True
        live.initialize(self.db)
        live.prices = self.prices
        owner = self.db.execute("SELECT id FROM account_profiles").fetchone()[0]
        now = int(time.time())
        with patch.object(live, "api", self.provider), patch.object(live, "read_price", return_value=self.prices["monthly"]):
            txn = live.create(self.db, owner, "monthly", now)[1]["transactionId"]
            data = self.transactions[txn]
            data["payments"] = []
            live.reconcile(self.db, txn, now)
            self.assertFalse(payment_alerts.deliver_one(self.db, now))
            data["payments"] = [{"status": "error", "payment_attempt_id": "attempt-1", "error_code": "declined"}]
            live.reconcile(self.db, txn, now)
            live.reconcile(self.db, txn, now + 1)
            self.assertEqual(live.billing(self.db, owner, now)["plan"], "free")
            data["payments"].insert(0, {"status": "error", "payment_attempt_id": "attempt-2",
                                       "error_code": "private@example.org"})
            data["payments"].insert(0, {"status": "captured", "amount": "7999"})
            data["status"] = "completed"
            live.reconcile(self.db, txn, now + 2)
            live.reconcile(self.db, txn, now + 3)
        self.assertEqual(live.billing(self.db, owner, now)["plan"], "monthly")
        rows = self.db.execute("SELECT title,body FROM paddle_alerts ORDER BY rowid").fetchall()
        self.assertEqual([t.split(" · ")[1] for t, _ in rows], ["支付失败", "支付失败", "支付成功"])
        self.assertIn("declined", rows[0][1])
        self.assertIn("79.99", rows[-1][1])
        self.assertTrue(all("@" not in body and txn not in body and owner not in body for _, body in rows))
        with patch.object(payment_alerts, "send", side_effect=[TimeoutError(), True, True, True]) as send:
            for _ in range(3):
                self.assertTrue(payment_alerts.deliver_one(self.db, now + 3))
            self.assertFalse(payment_alerts.deliver_one(self.db, now + 4))
            with closing(sqlite3.connect(server.DB)) as fresh:
                self.assertTrue(payment_alerts.deliver_one(fresh, now + 14))
                self.assertFalse(payment_alerts.deliver_one(fresh, now + 90))
            self.assertEqual(send.call_count, 4)
            for call in send.call_args_list:
                title, body = call.args
                self.assertNotIn("@", title)
                self.assertIn("账号邮箱：", body)
                self.assertIn("first@example.org", body)
                self.assertNotIn("private@example.org", body)
                self.assertNotIn(owner, body)
            self.assertEqual(self.db.execute("SELECT count(*) FROM paddle_alerts WHERE body LIKE '%@%'").fetchone()[0], 0)

    def test_payment_alert_uses_order_owner_even_after_account_switch(self):
        live = paddle.Checkout(live=True)
        live.alerts = True
        live.initialize(self.db)
        live.prices = self.prices
        owner = self.db.execute("SELECT id FROM account_profiles").fetchone()[0]
        with patch.object(live, "api", self.provider), patch.object(live, "read_price", return_value=self.prices["quarterly"]):
            txn = live.create(self.db, owner, "quarterly", int(time.time()))[1]["transactionId"]
        self.register("second")
        event = txn + ":review"
        body = payment_alerts.with_account(self.db, event, "付款待核查")
        self.assertIn("first@example.org", body)
        self.assertNotIn("second@example.org", body)
        self.assertEqual(payment_alerts.with_account(self.db, "connectivity-test", "test"), "test")
        with self.db:
            self.db.execute("DELETE FROM account_profiles WHERE id=?", (owner,))
        body = payment_alerts.with_account(self.db, event, "付款待核查")
        self.assertIn("邮箱不可用", body)
        self.assertNotIn("@", body)

    def test_checkout_recheck_only_wakes_owned_orders(self):
        txn = self.order()
        path = "/web-api/paddle/recheck/" + txn
        with self.db:
            self.db.execute("UPDATE paddle_sandbox_orders SET next_check=9999999999")
        original = self.cookie
        self.register("other")
        with closing(http.client.HTTPConnection(*self.http.server_address, timeout=5)) as client:
            for cookie, own in [(self.cookie, False), (original, True)]:
                client.request("POST", path, headers={"Cookie": cookie, "Origin": "http://%s:%s" % self.http.server_address})
                res = client.getresponse()
                res.read()
                self.assertEqual(res.status, 202)
                due, state = self.db.execute("SELECT next_check,state FROM paddle_sandbox_orders").fetchone()
                self.assertEqual(due < 9999999999, own)
                self.assertEqual(state, "pending")

    def test_dingtalk_signature_and_error_response(self):
        import base64
        import hmac
        from urllib.parse import parse_qs, urlsplit
        with patch.dict("os.environ", {"DINGTALK_WEBHOOK": "https://oapi.dingtalk.com/robot/send?access_token=fixture",
                                        "DINGTALK_SECRET": "test-key"}), patch("http.client.HTTPSConnection") as https:
            self.assertFalse(paddle.Checkout(live=False).alerts)
            self.assertTrue(paddle.Checkout(live=True).alerts)
            conn = https.return_value
            response = conn.getresponse.return_value
            response.status = 200
            response.read.return_value = b'{"errcode":310000}'
            self.assertFalse(payment_alerts.send("title", "text"))
            args = conn.request.call_args.args
            query = parse_qs(urlsplit(args[1]).query)
            expected = hmac.digest(b"test-key", (query["timestamp"][0]+"\ntest-key").encode(), "sha256")
            self.assertEqual(base64.b64decode(query["sign"][0]), expected)
            self.assertEqual(json.loads(args[2])["markdown"]["text"], "text")

    def test_live_credentials_rejected(self):
        with patch.dict("os.environ", {"PADDLE_SANDBOX_API_KEY": "pdl_live_apikey_invalid"}):
            with self.assertRaises(ValueError):
                paddle.Checkout(live=False).configure()

    def test_catalog_and_trial_upgrade(self):
        price, cents = self.prices["monthly"]
        info = {"id": price, "status": "active", "billing_cycle": None, "tax_mode": "external",
                "unit_price": {"currency_code": "USD", "amount": str(cents)}}
        with patch.object(self.checkout, "api", return_value=info):
            self.assertEqual(self.checkout.read_price(price), (price, cents))
            info["billing_cycle"] = {"interval": "month", "frequency": 1}
            with self.assertRaises(ValueError):
                self.checkout.read_price(price)
        now = int(time.time())
        with self.db:
            account_access.start_interview(self.db, "first@example.org", now, b"session", "run")
        txn = self.order()
        self.transactions[txn]["status"] = "completed"
        self.checkout.reconcile(self.db, txn, now+5)
        access = self.call("/web-api/account")["access"]
        self.assertNotIn("trialRemaining", access)
        self.assertEqual(access["expiresAt"], now + 1800 + 30*86400)
