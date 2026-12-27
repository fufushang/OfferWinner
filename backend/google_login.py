"""Google OpenID Connect for desktop clients of the account service."""
import hashlib
import hmac
import os
import re
import secrets
import time
from http.cookies import CookieError, SimpleCookie
from urllib.parse import parse_qs, urlencode, urlsplit

import beta_web
import partners


START = "/auth/google/start"
BROWSER = "/auth/google/browser"
CALLBACK = "/auth/google/callback"
FINISH = "/auth/google/finish"
TTL = 300
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def digest(value):
    return hashlib.sha256(value.encode()).digest()


def is_token(value):
    return isinstance(value, str) and TOKEN.fullmatch(value) is not None


def configuration():
    client_id, secret = os.getenv("ACCOUNT_GOOGLE_CLIENT_ID"), os.getenv("ACCOUNT_GOOGLE_CLIENT_SECRET")
    return (client_id, secret) if client_id and secret else None


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS google_identities (
            subject TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL REFERENCES users(email)
        );
        CREATE TABLE IF NOT EXISTS google_attempts (
            flow BLOB PRIMARY KEY, expires INTEGER NOT NULL, port INTEGER NOT NULL,
            callback_key TEXT NOT NULL, challenge BLOB NOT NULL, link_session BLOB,
            state BLOB UNIQUE, browser BLOB, nonce TEXT,
            handoff BLOB UNIQUE, subject TEXT, email TEXT
        );
    """)


def session_email(db, proof, now):
    row = db.execute("SELECT email FROM sessions WHERE token=? AND expires>?", (proof, now)).fetchone()
    return row[0] if row else None


def start(db, proof, data, now):
    port, callback, challenge = data.get("port"), data.get("callback"), data.get("challenge")
    mode = data.get("mode")
    if (type(port) is not int or not 1024 <= port <= 65535 or not is_token(callback)
            or not isinstance(challenge, str) or not re.fullmatch(r"[a-f0-9]{64}", challenge)
            or mode not in ("login", "link")):
        return 400, {"error": "Invalid Google sign-in request."}
    db.execute("BEGIN IMMEDIATE")
    if mode == "link" and not session_email(db, proof, now):
        return 401, {"error": "Sign in to your OfferWinner account before linking Google."}
    flow = secrets.token_urlsafe(32)
    db.execute("DELETE FROM google_attempts WHERE expires<=?", (now,))
    db.execute("""
        INSERT INTO google_attempts(flow,expires,port,callback_key,challenge,link_session)
        VALUES(?,?,?,?,?,?)
    """, (digest(flow), now + TTL, port, callback, bytes.fromhex(challenge), proof if mode == "link" else None))
    return 200, {"flow": flow}


def redirect(handler, location, cookie=None):
    handler.send_response(303)
    handler.send_header("Location", location)
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Referrer-Policy", "no-referrer")
    if cookie:
        handler.send_header("Set-Cookie", cookie)
    handler.send_header("Content-Length", "0")
    handler.end_headers()


def browser_cookie(public, state, value, age=TTL):
    secure = public.startswith("https://")
    name = ("__Secure-" if secure else "") + "interview_google_" + state[:16]
    return f"{name}={value}; Path={CALLBACK}; HttpOnly; SameSite=Lax; Max-Age={age}" + ("; Secure" if secure else "")


def browser_value(handler, public, state):
    cookies = SimpleCookie()
    try:
        cookies.load(handler.headers.get("Cookie", ""))
    except CookieError:
        return None
    item = cookies.get(browser_cookie(public, state, "").split("=", 1)[0])
    return item.value if item and is_token(item.value) else None


def authorize(handler, db, public, client_id, flow, now):
    state, browser, nonce = (secrets.token_urlsafe(32) for _ in range(3))
    with db:
        changed = db.execute("""
            UPDATE google_attempts SET state=?,browser=?,nonce=?
            WHERE flow=? AND expires>? AND state IS NULL AND nonce IS NULL
        """, (digest(state), digest(browser), nonce, digest(flow), now)).rowcount
    if not changed:
        return handler.send_error(400, "Google sign-in has expired. Try again in the app.")
    params = urlencode({
        "client_id": client_id, "redirect_uri": public + CALLBACK, "response_type": "code",
        "scope": "openid email profile", "state": state, "nonce": nonce, "prompt": "select_account",
    })
    redirect(handler, "https://accounts.google.com/o/oauth2/v2/auth?" + params,
             browser_cookie(public, state, browser))


def fetch_claims(client_id, secret, redirect_uri, code):
    # Load the verifier only when Google sign-in is configured.
    import requests
    from google.auth import exceptions
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    try:
        with requests.Session() as http:
            response = http.post("https://oauth2.googleapis.com/token", data={
                "client_id": client_id, "client_secret": secret, "redirect_uri": redirect_uri,
                "grant_type": "authorization_code", "code": code,
            }, timeout=8, allow_redirects=False)
            if response.status_code != 200:
                raise ValueError("Google token exchange failed.")
            token = response.json()["id_token"]
            request = Request(session=http)
            return id_token.verify_oauth2_token(
                token, lambda url, **kwargs: request(url, **{**kwargs, "timeout": 8}), client_id
            )
    except (requests.RequestException, exceptions.GoogleAuthError, KeyError, TypeError, ValueError):
        raise ValueError("Google identity could not be verified.") from None


def verified_identity(claims, nonce):
    received_nonce = claims.get("nonce")
    subject, email = claims.get("sub"), claims.get("email")
    if (not is_token(received_nonce) or not hmac.compare_digest(received_nonce, nonce)
            or not isinstance(subject, str) or not 1 <= len(subject) <= 255
            or claims.get("email_verified") is not True
            or not isinstance(email, str) or len(email) > 254
            or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)):
        raise ValueError("Google did not provide a verified identity.")
    return subject, email.lower()


def callback(handler, db, public, config, query, now):
    states = query.get("state", [])
    state = states[0] if len(states) == 1 else None
    browser = browser_value(handler, public, state) if is_token(state) else None
    if not browser:
        return handler.send_error(400, "Invalid Google sign-in session. Try again in the app.")
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""
            SELECT flow,port,callback_key,nonce FROM google_attempts WHERE state=? AND browser=? AND expires>?
        """, (digest(state), digest(browser), now)).fetchone()
        if row:
            db.execute("UPDATE google_attempts SET state=NULL,browser=NULL WHERE flow=?", (row[0],))
    if not row:
        return handler.send_error(400, "Google sign-in has expired. Try again in the app.")
    flow, port, callback_key, nonce = row
    codes = query.get("code", [])
    if query.get("error") == ["access_denied"]:
        result = {"error": "cancelled"}
    elif len(codes) == 1 and 0 < len(codes[0]) <= 2048 and "error" not in query:
        try:
            identity = verified_identity(fetch_claims(*config, public + CALLBACK, codes[0]), nonce)
        except (ImportError, ValueError):
            result = {"error": "verification"}
        else:
            handoff = secrets.token_urlsafe(32)
            with db:
                changed = db.execute("""
                    UPDATE google_attempts SET handoff=?,subject=?,email=? WHERE flow=? AND expires>?
                """, (digest(handoff), *identity, flow, int(time.time()))).rowcount
            result = {"handoff": handoff} if changed else {"error": "expired"}
    else:
        result = {"error": "verification"}
    redirect(handler, f"http://127.0.0.1:{port}/google/{callback_key}?" + urlencode(result),
             browser_cookie(public, state, "", 0))


def browser_request(handler, db, public, config, now):
    url = urlsplit(handler.path)
    if not public or not config:
        return handler.send_error(404, "Google sign-in is unavailable.")
    query = parse_qs(url.query, keep_blank_values=True)
    if url.path == CALLBACK:
        return callback(handler, db, public, config, query, now)
    values = query.get("flow", [])
    if len(values) != 1 or not is_token(values[0]):
        return handler.send_error(400, "Invalid Google sign-in request.")
    authorize(handler, db, public, config[0], values[0], now)


def finish(db, proof, data, now):
    handoff, verifier = data.get("handoff"), data.get("verifier")
    if not is_token(handoff) or not is_token(verifier):
        return 400, {"error": "Invalid Google sign-in request."}
    db.execute("BEGIN IMMEDIATE")
    row = db.execute("""
        SELECT flow,link_session,subject,email FROM google_attempts
        WHERE handoff=? AND challenge=? AND expires>?
    """, (digest(handoff), digest(verifier), now)).fetchone()
    if not row:
        return 400, {"error": "Google sign-in has expired. Try again in the app."}
    flow, link_session, subject, google_email = row
    if link_session is not None and not hmac.compare_digest(proof, link_session):
        return 401, {"error": "Use the account session that started the Google link."}
    db.execute("DELETE FROM google_attempts WHERE flow=?", (flow,))
    identity = db.execute("SELECT email FROM google_identities WHERE subject=?", (subject,)).fetchone()
    if link_session is not None:
        email = session_email(db, proof, now)
        if not email:
            return 401, {"error": "Sign in again to link Google."}
        existing = db.execute("SELECT subject FROM google_identities WHERE email=?", (email,)).fetchone()
        if (identity and identity[0] != email) or (existing and existing[0] != subject):
            return 409, {"error": "A Google account is already linked to one of these accounts."}
        db.execute("INSERT OR IGNORE INTO google_identities VALUES (?,?)", (subject, email))
        return 200, {"email": email, "linked": True}
    if identity:
        return 200, {"email": identity[0]}
    if db.execute("SELECT 1 FROM users WHERE email=?", (google_email,)).fetchone():
        return 409, {"error": "This email already has an account. Sign in with your password and link Google from Account."}
    code = data.get("referral")
    if code and (not isinstance(code, str) or not db.execute("SELECT 1 FROM affiliates WHERE code=?", (code,)).fetchone()):
        return 400, {"error": "Invalid referral code."}
    db.execute("INSERT INTO users VALUES (?,?,?)", (google_email, b"", b""))
    partners.bind(db, google_email, data, now)
    db.execute("INSERT INTO google_identities VALUES (?,?)", (subject, google_email))
    return 200, {"email": google_email}
