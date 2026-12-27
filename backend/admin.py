"""Web-only administration, protected by the account session and TOTP."""
import base64
import hashlib
import hmac
import ipaddress
import json
import re
import time
import partners
import channels
import uuid
from urllib.parse import parse_qs, urlsplit

from account_access import ACCESS, DAY, access_fields
import managed_ai
import support

PAGE_SIZE = 25
VERIFY_TTL = 3600
DEPLOYMENT_ACTOR = "wsl-deployment@localhost.invalid"


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS admin_roles (
            account_id TEXT PRIMARY KEY, secret BLOB NOT NULL, last_step INTEGER NOT NULL DEFAULT -1,
            attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS admin_verifications (
            session BLOB PRIMARY KEY, admin_id TEXT NOT NULL, expires INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS password_admin_roles (
            account_id TEXT PRIMARY KEY
        );
        CREATE TRIGGER IF NOT EXISTS remove_password_admin AFTER DELETE ON account_profiles
        BEGIN
            DELETE FROM password_admin_roles WHERE account_id=OLD.id;
        END;
        CREATE TABLE IF NOT EXISTS local_admin_roles (
            account_id TEXT PRIMARY KEY
        );
    """)


def totp(secret, step):
    digest = hmac.digest(secret, step.to_bytes(8, "big"), hashlib.sha1)
    offset = digest[-1] & 15
    return f"{(int.from_bytes(digest[offset:offset+4], 'big') & 0x7fffffff) % 1000000:06d}"


def matching_step(secret, code, now, last=-1):
    if not isinstance(code, str) or not re.fullmatch(r"[0-9]{6}", code):
        return None
    for step in range(now // 30 - 1, now // 30 + 2):
        if step >= 0 and step > last and hmac.compare_digest(totp(secret, step), code):
            return step
    return None


def enroll(db, email, secret=None, code=None):
    role = db.execute("SELECT id,salt FROM account_profiles JOIN users USING(email) WHERE email=?",
                      (email.strip().lower(),)).fetchone()
    if not role:
        raise ValueError("Account not found.")
    if secret is not None:
        if not role[1]:
            raise ValueError("Use an account with a password for admin access.")
        try:
            key = base64.b32decode(secret.strip().upper() + "=" * (-len(secret.strip()) % 8))
        except ValueError:
            raise ValueError("Enter a Base32 authenticator key.") from None
        if not 20 <= len(key) <= 64:
            raise ValueError("Use a random authenticator key of 20–64 bytes.")
        step = matching_step(key, code, int(time.time()))
        if step is None:
            raise ValueError("Authenticator code did not match.")
        db.execute("INSERT OR REPLACE INTO admin_roles(account_id,secret,last_step) VALUES(?,?,?)",
                   (role[0], key, step))
    else:
        db.execute("DELETE FROM admin_roles WHERE account_id=?", (role[0],))
    db.execute("DELETE FROM password_admin_roles WHERE account_id=?", (role[0],))
    db.execute("DELETE FROM local_admin_roles WHERE account_id=?", (role[0],))
    db.execute("DELETE FROM admin_verifications WHERE admin_id=?", (role[0],))


def grant_password(db, email):
    # Never downgrade an existing authenticator enrollment.
    row = db.execute("""
        SELECT id FROM account_profiles JOIN users USING(email)
        WHERE email=? AND length(salt)>0 AND NOT EXISTS (
            SELECT 1 FROM admin_roles WHERE account_id=account_profiles.id)
    """, (email.strip().lower(),)).fetchone()
    if not row:
        raise ValueError("Requires a password account without an authenticator role.")
    db.execute("INSERT OR IGNORE INTO password_admin_roles VALUES(?)", row)


def password_login(db, email, proof, now):
    db.execute("""
        INSERT INTO admin_verifications(session,admin_id,expires)
        SELECT ?,p.id,? FROM account_profiles p JOIN password_admin_roles r ON r.account_id=p.id
        WHERE p.email=? AND NOT EXISTS (SELECT 1 FROM admin_roles WHERE account_id=p.id)
    """, (proof, now + VERIFY_TTL, email))


def grant_local(db, email):
    row = db.execute("SELECT id FROM account_profiles JOIN users USING(email) WHERE email=? AND length(salt)>0",
                     (email.strip().lower(),)).fetchone()
    if not row:
        raise ValueError("Use an existing account with a password.")
    db.execute("INSERT OR IGNORE INTO local_admin_roles VALUES(?)", row)


def is_admin(db, email, local_enabled):
    return bool(db.execute("""
        SELECT 1 FROM account_profiles p WHERE p.email=? AND (
            EXISTS(SELECT 1 FROM admin_roles WHERE account_id=p.id)
            OR EXISTS(SELECT 1 FROM password_admin_roles WHERE account_id=p.id)
            OR (? AND EXISTS(SELECT 1 FROM local_admin_roles WHERE account_id=p.id))
        )
    """, (email, local_enabled)).fetchone())


def verify(db, profile_id, proof, code, now, role):
    secret, last_step, attempts, retry_at = role
    if retry_at > now and attempts >= 5:
        return 429, {"error": "验证尝试过多，请稍后重试。"}
    step = matching_step(secret, code, now, last_step)
    if step is None:
        db.execute("UPDATE admin_roles SET attempts=?,retry_at=? WHERE account_id=?",
                   ((attempts + 1 if retry_at > now else 1), now + 300, profile_id))
        return 401, {"error": "验证码无效、已使用或已过期。"}
    db.execute("UPDATE admin_roles SET last_step=?,attempts=0,retry_at=0 WHERE account_id=?", (step, profile_id))
    db.execute("DELETE FROM admin_verifications WHERE expires<=? OR session NOT IN (SELECT token FROM sessions)", (now,))
    db.execute("INSERT OR REPLACE INTO admin_verifications VALUES(?,?,?)", (proof, profile_id, now + VERIFY_TTL))
    return 200, {"verified": True}


def read_body(handler):
    size = int(handler.headers.get("Content-Length", "0"))
    if not 0 < size <= 4096 or handler.headers.get_content_type() != "application/json":
        raise ValueError()
    data = json.loads(handler.rfile.read(size))
    if not isinstance(data, dict):
        raise ValueError()
    return data


def profile(row, now):
    account_id, email, created, revision, manual, last_used, left, paid = row
    return {"id": account_id, "email": email, "createdAt": created, "lastUsedAt": last_used,
            "revision": revision, "access": access_fields(manual, now, left, paid)}


def target_profile(db, target, now):
    row = db.execute("SELECT * FROM (" + ACCESS + ") WHERE id=:id", {"id": target, "now": now}).fetchone()
    if not row:
        return None
    user = profile(row, now)
    user['market'] = 'cn' if partners.currency_for(db,target)=='CNY' else 'intl'
    referral = db.execute("SELECT code FROM referrals WHERE email=?", (user['email'],)).fetchone()
    if referral:
        user['referral'] = referral[0]
    return user


def page_args(query):
    page = int(query.get("page", "1"))
    if not 1 <= page <= 100000:
        raise ValueError()
    return PAGE_SIZE + 1, (page - 1) * PAGE_SIZE


def page_result(rows):
    return {"items": rows[:PAGE_SIZE], "hasMore": len(rows) > PAGE_SIZE}


def user_list(db, query, now):
    needle = query.get("q", "").strip().lower()
    state = query.get("status", "")
    if len(needle) > 254:
        raise ValueError()
    filters = {
        "": "1", "inactive": "manual_end IS NULL",
        "active": "manual_end>:now", "expiring": "manual_end>:now AND manual_end<=:soon",
        "expired": "manual_end<=:now",
    }
    if state not in filters:
        raise ValueError()
    limit, offset = page_args(query)
    rows = db.execute(f"""
        SELECT * FROM ({ACCESS})
        WHERE (:q='' OR id=:q OR instr(email,:q)>0) AND {filters[state]}
        ORDER BY (email=:q OR id=:q) DESC,email LIMIT :limit OFFSET :offset
    """, {"q": needle, "now": now, "soon": now + 7 * DAY, "limit": limit, "offset": offset}).fetchall()
    return {**page_result([profile(row, now) for row in rows]), "now": now}


def date_range(query, now):
    start = int(query.get("from", max(0, now - 7 * DAY)))
    end = int(query.get("to", now + 1))
    if not 0 <= start < end <= 253402300799:
        raise ValueError()
    return start, end


def usage(db, target, query, now):
    start, end = date_range(query, now)
    params = (now, target, start, end)
    source = """FROM (
        SELECT id,started_at,service,seconds,failure_reason,
            CASE WHEN result='running' AND ?-started_at>CASE WHEN service='voice' THEN 5500 ELSE 300 END
                 THEN 'interrupted' ELSE result END AS result
        FROM service_usage WHERE account_id=? AND started_at>=? AND started_at<?
    )"""
    rows = db.execute("SELECT started_at,service,result,seconds,failure_reason " + source +
                      " ORDER BY started_at DESC,id DESC LIMIT ? OFFSET ?", (*params, *page_args(query))).fetchall()
    summary = db.execute("SELECT service,result,count(*),coalesce(sum(seconds),0) " + source +
                         " GROUP BY service,result", params).fetchall()
    return {
        **page_result([dict(zip(("startedAt", "service", "result", "seconds", "reason"), row)) for row in rows]),
        "summary": [dict(zip(("service", "result", "count", "seconds"), row)) for row in summary],
        "collectedSince": db.execute("SELECT started_at FROM usage_collection").fetchone()[0],
    }


def audit(db, query, now):
    start, end = date_range(query, now)
    target = query.get("target", "").strip().lower()
    actor = query.get("actor", "").strip().lower()
    if len(actor) > 254 or len(target) > 254:
        raise ValueError()
    limit, offset = page_args(query)
    rows = db.execute("""
        SELECT at, actor, target, action, reason, old_end, new_end FROM (
            SELECT a.id, a.at, CASE WHEN a.actor_id=:deployment_actor THEN a.actor_id ELSE p.email END AS actor,
                   t.email AS target, a.action, a.reason, a.old_end, a.new_end, a.target_id
            FROM access_audit a LEFT JOIN account_profiles p ON p.id=a.actor_id
            LEFT JOIN account_profiles t ON t.id=a.target_id
            WHERE a.at>=:start AND a.at<:end
        )
        WHERE (:target='' OR target_id=:target OR target=:target) AND (:actor='' OR actor=:actor)
        ORDER BY id DESC LIMIT :limit OFFSET :offset
    """, {
        "limit": limit, "offset": offset,
        "deployment_actor": DEPLOYMENT_ACTOR, "start": start, "end": end, "target": target, "actor": actor,
    }).fetchall()
    keys = ("at", "actor", "target", "action", "reason", "oldEnd", "newEnd")
    return page_result([dict(zip(keys, row)) for row in rows])


def adjust(db, actor, data, now):
    target, request_id, revision = (data.get(k) for k in ("id", "requestId", "revision"))
    action, value, reason = (data.get(k) for k in ("action", "value", "reason"))
    if not isinstance(target, str) or not re.fullmatch(r"[a-f0-9]{32}", target):
        raise ValueError()
    if not isinstance(request_id, str) or str(uuid.UUID(request_id)) != request_id:
        raise ValueError()
    if (type(revision) is not int or not 0 <= revision < 2**63 or
            not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 300):
        raise ValueError()
    reason = reason.strip()
    if not ((action in ("extend", "set") and type(value) is int and 0 < value <= 253402300799)
            or (action == "end" and value is None)):
        raise ValueError()
    previous = db.execute("""
        SELECT actor_id,target_id,expected_revision,action,change_value,reason
        FROM access_audit WHERE request_id=?
    """, (request_id,)).fetchone()
    current = target_profile(db, target, now)
    if not current:
        return 404, {"error": "用户不存在。"}
    if previous:
        if previous != (actor, target, revision, action, value, reason):
            return 409, {"error": "操作编号冲突，请重新确认。"}
        return 200, {"user": current}
    if current["revision"] != revision:
        return 409, {"error": "期限已被更新，请刷新用户资料后重新确认。"}
    expiry_before = current["access"]["expiresAt"]
    if action == "extend":
        expiry = max(now, expiry_before or 0) + value * DAY
    elif action == "set":
        expiry = value
    else:
        expiry = now
    if action != "end" and not now < expiry <= now + 3650 * DAY:
        return 400, {"error": "新到期时间须在未来十年内。"}
    if action == "end" and (expiry_before is None or expiry_before <= now):
        return 400, {"error": "没有生效中的人工期限。"}
    db.execute("""
        INSERT INTO access_audit(request_id,actor_id,target_id,at,action,reason,old_end,new_end,
                                 change_value,expected_revision)
        VALUES(?,?,?,?,?,?,?,?,?,?)
    """, (request_id, actor, target, now, action, reason, expiry_before, expiry, value, revision))
    return 200, {"user": target_profile(db, target, now)}


def route(handler, db, proof, now):
    path = urlsplit(handler.path)
    if not handler.web_api:
        return 404, {"error": "Unknown endpoint."}
    method = handler.command
    body = read_body(handler) if method == "POST" else None
    if method == "POST":
        db.execute("BEGIN IMMEDIATE")
        now = int(time.time())
    else:
        db.execute("BEGIN")
    row = db.execute("""
        SELECT p.id,r.secret,r.last_step,r.attempts,r.retry_at,coalesce(v.expires,0),
               EXISTS(SELECT 1 FROM local_admin_roles WHERE account_id=p.id),
               EXISTS(SELECT 1 FROM password_admin_roles WHERE account_id=p.id)
        FROM sessions s JOIN account_profiles p ON p.email=s.email
        LEFT JOIN admin_roles r ON r.account_id=p.id
        LEFT JOIN admin_verifications v ON v.session=s.token AND v.admin_id=p.id
        WHERE s.token=? AND s.expires>?
    """, (proof, now)).fetchone()
    if not row:
        return 401, {"error": "请先登录。", "code": "sign_in"}
    admin_id, secret, last_step, attempts, retry_at, verified_until, local_role, password_role = row
    local_admin = (local_role and handler.public.startswith("http://")
                   and ipaddress.ip_address(handler.client_address[0]).is_loopback)
    if secret is None and password_role:
        if verified_until <= now:
            return 401, {"error": "请使用账号密码重新登录后台。", "code": "sign_in"}
        if path.path == "/admin/session":
            return 200, {"verified": True}
    elif secret is None and not local_admin:
        return 403, {"error": "此账号没有后台管理权限。", "code": "forbidden"}
    if path.path == "/admin/session":
        if method == "GET" or local_admin:
            return 200, {"verified": bool(local_admin or verified_until > now)}
        if method == "POST":
            return verify(db, admin_id, proof, body.get("code"), now, (secret, last_step, attempts, retry_at))
    if not local_admin and verified_until <= now:
        return 403, {"error": "请完成管理员二次验证。", "code": "verify"}
    if path.path == "/admin/channels":
        if method == "GET":
            params = {k:v[0] for k,v in parse_qs(path.query,max_num_fields=3).items()}
            return 200, channels.report(db, params, now)
        if method == "POST":
            return channels.set_test(db,body,admin_id,now)
    if path.path == "/admin/partners":
        if method == "GET":
            currency = parse_qs(path.query).get('currency',['CNY'])[0]
            if currency not in partners.HOLDS:
                raise ValueError()
            report = partners.report(db, now, currency=currency)
            report['channels'] = partners.analytics(db,currency)
            for payout in report['payouts']:
                payout['mine'] = payout['actor'] == admin_id
                if payout['state'] != 'processing' or not payout['mine']:
                    payout.pop('contact', None)
            return 200, report
        if method == "POST":
            return partners.manage(db, admin_id, body, now, target_profile, adjust)
    if path.path == "/admin/model":
        if method == "GET":
            return 200, {"model": managed_ai.current_model(db)}
        if method == "POST":
            if set(body) != {"model"} or body["model"] not in managed_ai.ADMIN_MODELS:
                return 400, {"error": "请选择支持的托管模型。"}
            db.commit()  # Release the account database while waiting for the upstream.
            try:
                managed_ai.check_model(body["model"])
            except managed_ai.ServiceError as error:
                return error.status, {"error": str(error)}
            db.execute("INSERT OR REPLACE INTO managed_answer_model(id,model) VALUES(1,?)", (body["model"],))
            return 200, {"model": body["model"]}
    query = {k: v[0] for k, v in parse_qs(path.query, max_num_fields=10).items()}
    if path.path == "/admin/tickets" and method == "GET":
        _, offset = page_args(query)
        return 200, support.inbox(db, query, offset, PAGE_SIZE)
    if path.path == "/admin/ticket":
        if method == "GET":
            return support.detail(db, query.get("id", ""))
        if method == "POST":
            return support.admin_update(db, body)
    if path.path == "/admin/users" and method == "GET":
        return 200, user_list(db, query, now)
    if path.path == "/admin/audit" and method == "GET":
        return 200, audit(db, query, now)
    if path.path == "/admin/access" and method == "POST":
        return adjust(db, admin_id, body, now)
    if path.path in ("/admin/user", "/admin/usage") and method == "GET":
        target = query.get("id", "")
        user = target_profile(db, target, now)
        if not user:
            return 404, {"error": "用户不存在。"}
        if path.path == "/admin/usage":
            return 200, usage(db, target, query, now)
        user['excludedFromChannels'] = channels.internal(db,target)
        return 200, {"user": user, "now": now}
    return 404, {"error": "Unknown endpoint."}
