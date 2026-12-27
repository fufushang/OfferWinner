"""Live Paddle alerts. Resolve the account email only at delivery time."""
import base64
import hashlib
import hmac
import http.client
import json
import os
import re
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode, urlsplit

CHINA = timezone(timedelta(hours=8))
WEBHOOK = re.compile(r"https://oapi\.dingtalk\.com/robot/send\?access_token=[a-zA-Z0-9_-]+")


def configured():
    return bool(WEBHOOK.fullmatch(os.getenv("DINGTALK_WEBHOOK", "")) and os.getenv("DINGTALK_SECRET"))


def send(title, text):
    if not configured():
        return False
    url = urlsplit(os.environ["DINGTALK_WEBHOOK"])
    secret = os.environ["DINGTALK_SECRET"].encode()
    timestamp = str(int(time.time() * 1000))
    signature = hmac.digest(secret, timestamp.encode() + b"\n" + secret, "sha256")
    query = urlencode({"timestamp": timestamp, "sign": base64.b64encode(signature)})
    body = json.dumps({"msgtype": "markdown", "markdown": {"title": title, "text": text}},
                      ensure_ascii=False).encode()
    with closing(http.client.HTTPSConnection("oapi.dingtalk.com", timeout=8)) as conn:
        conn.request("POST", url.path + "?" + url.query + "&" + query, body,
                     {"Content-Type": "application/json; charset=utf-8"})
        response = conn.getresponse()
        return response.status == 200 and json.loads(response.read(16384)).get("errcode") == 0


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS paddle_alerts (
        event TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
        due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent INTEGER
    )""")
    db.execute("CREATE INDEX IF NOT EXISTS paddle_alert_due ON paddle_alerts(due) WHERE sent IS NULL")


def local_time(seconds):
    return datetime.fromtimestamp(seconds, CHINA).strftime("%Y-%m-%d %H:%M:%S")


def enqueue(db, txn, plan, cents, now, data, state, end):
    label = {"monthly": "月卡 30 天", "quarterly": "季卡 90 天",
             "pass2h": "2 小时包", "starter5h": "5 小时包"}[plan]

    def queue(key, outcome, detail):
        title = f"面试助手 · {outcome} · USD {cents / 100:.2f}（税前）"
        text = (f"### {title}\n\n- 套餐：{label}\n- 税前价格：USD {cents / 100:.2f}\n"
                f"- 订单尾号：{txn[-10:]}\n- 核验时间：{local_time(now)}（北京时间）\n- {detail}")
        db.execute("INSERT OR IGNORE INTO paddle_alerts(event,title,body,due) VALUES(?,?,?,?)",
                   (txn + ":" + key, title, text, now))

    # Paddle can return earlier failed attempts together with a later successful one.
    for payment in reversed(data.get("payments") or []):
        if not isinstance(payment, dict) or payment.get("status") not in ("error", "canceled", "dropped"):
            continue
        attempt = payment.get("payment_attempt_id") or payment.get("created_at") or "unknown"
        code = payment.get("error_code") or payment["status"]
        if not isinstance(code, str) or not re.fullmatch("[a-z_]{1,64}", code):
            code = "unknown"
        queue("failed:" + str(attempt), "支付失败", f"本次尝试未扣款成功，原因代码：{code}")
    if state == "active":
        queue("paid", "支付成功", "小时包已到账" if end is None else f"会员已开通，到期时间：{local_time(end)}（北京时间）")
    elif state == "review":
        queue("review", "付款待核查", "Paddle 已完成交易，但会员未自动开通，请人工核对。")


def with_account(db, event, text):
    txn, _, outcome = event.partition(":")
    if not txn.startswith("txn_") or not (outcome in ("paid", "review") or outcome.startswith("failed:")):
        return text
    row = db.execute("""SELECT p.email FROM paddle_live_orders o
                        JOIN account_profiles p ON p.id=o.owner WHERE o.txn=?""", (txn,)).fetchone()
    email = row[0] if row else None
    # Keep account-controlled text inside a Markdown code span, including on retries.
    if email and email.isprintable() and not any(c.isspace() for c in email):
        fence = "`" * (1 + max((len(run) for run in re.findall(r"`+", email)), default=0))
        account = f"{fence} {email} {fence}"
    else:
        account = "账号已注销或邮箱不可用"
    return f"{text}\n- 账号邮箱：{account}"


def deliver_one(db, now):
    if not db.execute("SELECT 1 FROM paddle_alerts WHERE sent IS NULL AND due<=? LIMIT 1", (now,)).fetchone():
        return False
    with db:
        row = db.execute("""UPDATE paddle_alerts SET attempts=attempts+1, due=?
                            WHERE event=(SELECT event FROM paddle_alerts WHERE sent IS NULL AND due<=?
                                         ORDER BY due,rowid LIMIT 1)
                            RETURNING event,title,body,attempts""", (now + 60, now)).fetchone()
    if not row:
        return False
    key, title, text, attempts = row
    try:
        ok = send(title, with_account(db, key, text))
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        ok = False
    with db:
        if ok:
            db.execute("UPDATE paddle_alerts SET sent=? WHERE event=?", (now, key))
        else:
            delay = min(3600, 10 * 2 ** min(attempts - 1, 9))
            db.execute("UPDATE paddle_alerts SET due=? WHERE event=?", (now + delay, key))
            if attempts in (1, 5, 10):
                print("DingTalk payment alert pending retry.", flush=True)
    return True


def worker(db_path):
    with closing(sqlite3.connect(db_path, timeout=10)) as db:
        while True:
            try:
                sent = deliver_one(db, int(time.time()))
            except sqlite3.Error:
                sent = False
            time.sleep(3.2 if sent else 1)
