"""Revisioned, account-bound encrypted desktop materials. Never log request bodies."""
import base64
import json
import os
import re
import secrets
import time

LIMIT = 12 * 1024 * 1024


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS material_libraries(
        account_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload BLOB NOT NULL, updated INTEGER NOT NULL
    )""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS remove_material_library AFTER DELETE ON account_profiles
                  BEGIN DELETE FROM material_libraries WHERE account_id=OLD.id; END""")


def validate(data, email):
    def check(ok):
        if not ok:
            raise ValueError("Invalid materials")

    def text(value, limit):
        check(isinstance(value, str) and len(value) <= limit)

    check(isinstance(data, dict) and set(data) == {"schemaVersion", "seq", "docs", "preparations", "jobDescription", "interviewProfile"})
    check(data["schemaVersion"] == 2 and type(data["seq"]) is int and 0 <= data["seq"] < 2**53-1)
    text(data["jobDescription"], 1000000)
    text(data["interviewProfile"], 1000000)
    docs, plans = data["docs"], data["preparations"]
    check(isinstance(docs, list) and isinstance(plans, list) and len(docs) <= 2000 and len(plans) <= 2000)
    ids = set()
    for d in docs:
        check(isinstance(d, dict) and set(d) == {"id", "name", "text", "chars"})
        text(d["id"], 20)
        check(re.fullmatch(r"doc_[1-9][0-9]{0,15}", d["id"]) and d["id"] not in ids)
        check(int(d["id"][4:]) <= data["seq"])
        ids.add(d["id"])
        text(d["name"], 1024)
        text(d["text"], 2000000)
        check(type(d["chars"]) is int and d["chars"] == len(d["text"].encode("utf-16-le")) // 2)
    seen = set()
    for p in plans:
        check(isinstance(p, dict) and set(p) == {"owner", "id", "revision", "company", "position", "job", "resume", "resumes"})
        text(p["id"], 64)
        check(re.fullmatch(r"[a-f0-9-]{36}", p["id"]) and p["id"] not in seen and p["owner"] == email)
        seen.add(p["id"])
        check(type(p["revision"]) is int and 0 < p["revision"] < 2**53-1)
        for field in ("company", "position"):
            text(p[field], 200)
        text(p["job"], 100002)
        refs = p["resumes"]
        check(isinstance(refs, list) and len(refs) <= 3 and all(isinstance(i, str) and i in ids for i in refs))
        check(len(set(refs)) == len(refs) and (p["resume"] in refs if refs else p["resume"] is None))


def codec():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    return AESGCM(base64.b64decode(os.environ["MATERIALS_AES_KEY"], validate=True))


def read(db, account_id):
    row = db.execute("SELECT revision,payload FROM material_libraries WHERE account_id=?", (account_id,)).fetchone()
    if not row:
        return 0, None
    revision, blob = row
    raw = codec().decrypt(blob[:12], blob[12:], f"{account_id}:{revision}".encode())
    return revision, json.loads(raw)


def write(db, account_id, email, base, library):
    validate(library, email)
    raw = json.dumps(library, ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > LIMIT:
        raise ValueError("Materials too large")
    revision = base + 1
    nonce = secrets.token_bytes(12)
    blob = nonce + codec().encrypt(nonce, raw, f"{account_id}:{revision}".encode())
    db.execute("INSERT INTO material_libraries VALUES(?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET "
               "revision=excluded.revision,payload=excluded.payload,updated=excluded.updated",
               (account_id, revision, blob, int(time.time())))
    return revision


def handle(handler, db, proof):
    if handler.web_api or handler.command != "POST" or not os.getenv("MATERIALS_AES_KEY"):
        return 404, {}
    def identity():
        return db.execute("SELECT p.id,p.email FROM sessions s JOIN account_profiles p ON p.email=s.email "
                          "WHERE s.token=? AND s.expires>?", (proof, int(time.time()))).fetchone()
    account = identity()
    if not account:
        return 401, {}
    length = int(handler.headers.get("Content-Length", 0))
    if not 0 < length <= LIMIT or handler.headers.get_content_type() != "application/json":
        return 413, {}
    try:
        body = json.loads(handler.rfile.read(length))
    except (ValueError, RecursionError):
        return 400, {}
    if not isinstance(body, dict) or set(body) not in ({"revision"}, {"revision", "library"}):
        return 400, {}
    base = body["revision"]
    if type(base) is not int or not 0 <= base < 2**53:
        return 400, {}
    writing = "library" in body
    db.execute("BEGIN IMMEDIATE" if writing else "BEGIN")
    if identity() != account:
        return 401, {}
    account_id, email = account
    row = db.execute("SELECT revision FROM material_libraries WHERE account_id=?", (account_id,)).fetchone()
    rev = row[0] if row else 0
    if writing and rev != base:
        return 409, {"revision": rev}
    if not writing and rev == base:
        return 200, {"revision": rev}
    if writing:
        try:
            return 200, {"revision": write(db, account_id, email, base, body["library"])}
        except ValueError:
            return 400, {}
    try:
        revision, library = read(db, account_id)
    except Exception:
        return 503, {"error": "Materials unavailable"}
    return 200, {"revision": revision, "library": library}
