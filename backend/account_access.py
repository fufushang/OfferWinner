"""Account metadata, access periods and content-free usage records."""
import sqlite3
import uuid
from contextlib import closing, contextmanager

DAY = 86400
TRIAL_SECONDS = 1800
CN_TRIAL_SECONDS = 1200
LEASE_SECONDS = 15

# Demo checkout orders must never unlock the hosted services.
# A running trial spends at most one lease after the last confirmed heartbeat.
# Derive the effective deadline on reads too, even if the client never returns.
ACCESS = f"""
    SELECT p.id, p.email, p.created_at,
        coalesce(a.id, 0) AS revision,
        CASE WHEN t.account_id IS NULL THEN a.new_end
             WHEN t.seen IS NOT NULL AND (:now < t.seen + {LEASE_SECONDS} OR t.seconds <= {LEASE_SECONDS})
             THEN t.seen + t.seconds END AS manual_end,
        (SELECT max(started_at) FROM service_usage WHERE account_id=p.id) AS last_used,
        CASE WHEN t.account_id IS NOT NULL THEN
            max(0, t.seconds - min({LEASE_SECONDS}, max(0, :now - coalesce(t.seen,:now)))) END AS trial_left, t.paid AS paid
    FROM account_profiles p LEFT JOIN access_audit a ON a.id=(
        SELECT max(id) FROM access_audit WHERE target_id=p.id
    )
    LEFT JOIN interview_trials t ON t.account_id=p.id AND (a.action='trial' OR (t.paid=1 AND coalesce(a.new_end,0)<=:now))
"""


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS account_profiles (
            id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at INTEGER
        );
        INSERT OR IGNORE INTO account_profiles
            SELECT lower(hex(randomblob(16))), email, NULL FROM users;
        CREATE TABLE IF NOT EXISTS domestic_accounts (account_id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS interview_trial_offers (email TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS interview_trials (
            account_id TEXT PRIMARY KEY, seconds INTEGER NOT NULL CHECK(seconds >= 0),
            seen INTEGER, session BLOB, run TEXT, paid INTEGER NOT NULL DEFAULT 0
        );
        CREATE TRIGGER IF NOT EXISTS offer_interview_trial AFTER INSERT ON users
        BEGIN
            INSERT OR IGNORE INTO interview_trial_offers VALUES(NEW.email);
        END;
        CREATE TRIGGER IF NOT EXISTS account_profile_on_register AFTER INSERT ON users
        BEGIN
            INSERT INTO account_profiles VALUES(lower(hex(randomblob(16))), NEW.email, unixepoch());
        END;
        CREATE TABLE IF NOT EXISTS access_audit (
            id INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, actor_id TEXT NOT NULL,
            target_id TEXT NOT NULL, at INTEGER NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL,
            old_end INTEGER, new_end INTEGER, change_value INTEGER, expected_revision INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS access_audit_target ON access_audit(target_id,id);
        CREATE INDEX IF NOT EXISTS access_audit_actor ON access_audit(actor_id,at);
        -- Migrate only unused time on a still-active legacy trial, once.
        INSERT OR IGNORE INTO interview_trials(account_id,seconds)
            SELECT p.id,min(1800,a.new_end-unixepoch()) FROM account_profiles p
            JOIN access_audit a ON a.id=(SELECT max(id) FROM access_audit WHERE target_id=p.id)
            WHERE a.action='trial' AND a.new_end>unixepoch();
        CREATE TABLE IF NOT EXISTS service_usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL, started_at INTEGER NOT NULL,
            service TEXT NOT NULL, result TEXT NOT NULL, seconds INTEGER
        );
        CREATE INDEX IF NOT EXISTS service_usage_account ON service_usage(account_id,started_at,id);
        CREATE TABLE IF NOT EXISTS usage_collection (started_at INTEGER NOT NULL);
        INSERT INTO usage_collection SELECT unixepoch() WHERE NOT EXISTS (SELECT 1 FROM usage_collection);
    """)
    if not any(row[1] == 'paid' for row in db.execute('PRAGMA table_info(interview_trials)')):
        # Remove the old 1800-second CHECK without resetting running leases.
        db.executescript("""
            BEGIN IMMEDIATE;
            ALTER TABLE interview_trials RENAME TO legacy_trials;
            CREATE TABLE interview_trials (
                account_id TEXT PRIMARY KEY, seconds INTEGER NOT NULL CHECK(seconds >= 0),
                seen INTEGER, session BLOB, run TEXT, paid INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO interview_trials SELECT *,0 FROM legacy_trials;
            DROP TABLE legacy_trials;
            COMMIT;
        """)
    if not any(row[1] == 'failure_reason' for row in db.execute('PRAGMA table_info(service_usage)')):
        db.execute('ALTER TABLE service_usage ADD COLUMN failure_reason TEXT')


def trial_seconds(db, email):
    domestic = db.execute("""SELECT 1 FROM domestic_accounts d JOIN account_profiles p
                             ON p.id=d.account_id WHERE p.email=?""", (email,)).fetchone()
    return CN_TRIAL_SECONDS if domestic else TRIAL_SECONDS


def access_fields(end, now, trial_left=None, paid=False):
    if end is None:
        status = "inactive"
    elif end <= now:
        status = "expired"
    else:
        status = "active"
    result = {"status": status, "expiresAt": end}
    if trial_left is not None:
        result["trialRemaining"] = trial_left
        if paid:
            result["hourPack"] = True
    return result


def access_for(db, email, now, session=None):
    row = db.execute("SELECT manual_end,trial_left,id,paid FROM (" + ACCESS + ") WHERE email=:email",
                     {"email": email, "now": now}).fetchone()
    if not row:
        return access_fields(None, now)
    end, left, account, paid = row
    if session is not None and left is not None and not db.execute(
            "SELECT 1 FROM interview_trials WHERE account_id=? AND session=?", (account, session)).fetchone():
        return access_fields(None, now)
    return access_fields(end, now, left, paid)


def interview_status(db, email, now):
    last = db.execute("SELECT action FROM access_audit JOIN account_profiles ON target_id=account_profiles.id "
                      "WHERE email=? ORDER BY access_audit.id DESC LIMIT 1", (email,)).fetchone()
    access = access_for(db, email, now)
    return {"access": access, "now": now, "email": email,
            "trial": bool(access.get("hourPack") or (last and last[0] == "trial"))}


def start_interview(db, email, now, session, run):
    # Caller holds BEGIN IMMEDIATE. The audit event records the original grant;
    # pauses never rewrite history or issue an additional grant.
    eligible = db.execute("DELETE FROM interview_trial_offers WHERE email=? RETURNING email", (email,)).fetchone()
    state = interview_status(db, email, now)
    if eligible and not state["trial"] and state["access"]["status"] == "inactive":
        seconds = trial_seconds(db, email)
        end = now + seconds
        db.execute("""
            INSERT INTO access_audit(request_id,actor_id,target_id,at,action,reason,
                                     old_end,new_end,change_value,expected_revision)
            SELECT ?,id,id,?,'trial',?,NULL,?,NULL,0
            FROM account_profiles WHERE email=?
        """, (str(uuid.uuid4()), now, f"首次开始面试，开通 {seconds // 60} 分钟免费试用", end, email))
        db.execute("INSERT INTO interview_trials(account_id, seconds) SELECT id,? FROM account_profiles WHERE email=?",
                   (seconds, email))
    return update_trial(db, email, now, session, run, "start")


class TrialConflict(Exception):
    pass


def update_trial(db, email, now, session, run, action):
    state = interview_status(db, email, now)
    remaining = state["access"].get("trialRemaining")
    if not remaining:
        return state
    account, owner, current = db.execute("""
        SELECT account_id,session,run FROM interview_trials t
        JOIN account_profiles p ON p.id=t.account_id WHERE p.email=?
    """, (email,)).fetchone()
    running = state["access"]["status"] == "active"
    if action == "start":
        if running and owner != session:
            raise TrialConflict()
    elif not running or owner != session or current != run:
        if action == "stop":
            return state  # late stops cannot pause a newer interview
        raise TrialConflict()
    if action == "stop":
        db.execute("UPDATE interview_trials SET seconds=?,seen=NULL,session=NULL,run=NULL WHERE account_id=?",
                   (remaining, account))
    else:
        db.execute("UPDATE interview_trials SET seconds=?,seen=?,session=?,run=? WHERE account_id=?",
                   (remaining, now, session, run, account))
    return interview_status(db, email, now)


def delete_profile(db, email):
    db.execute("DELETE FROM interview_trial_offers WHERE email=?", (email,))
    row = db.execute("DELETE FROM account_profiles WHERE email=? RETURNING id", (email,)).fetchone()
    if row:
        db.execute("DELETE FROM domestic_accounts WHERE account_id=?", row)
        db.execute("DELETE FROM interview_trials WHERE account_id=?", row)
        db.execute("DELETE FROM service_usage WHERE account_id=?", row)
        db.execute("DELETE FROM admin_verifications WHERE admin_id=?", row)
        db.execute("DELETE FROM admin_roles WHERE account_id=?", row)
        db.execute("DELETE FROM local_admin_roles WHERE account_id=?", row)
    db.execute("DELETE FROM managed_usage WHERE bucket=?", ("user:" + email,))


def start_usage(db, email, service, now):
    return db.execute("""
        INSERT INTO service_usage(account_id,started_at,service,result)
        SELECT id,?,?,'running' FROM account_profiles WHERE email=? RETURNING id
    """, (now, service, email)).fetchone()[0]


@contextmanager
def track_usage(db_path, event_id):
    result = {"status": "failed", "seconds": None}
    try:
        yield result
    finally:
        try:
            with closing(sqlite3.connect(db_path, timeout=10)) as db, db:
                db.execute("UPDATE service_usage SET result=?,seconds=?,failure_reason=? WHERE id=?",
                           (result["status"], result["seconds"], result.get("reason"), event_id))
        except sqlite3.Error:
            # Admission is already recorded. A completed provider response must
            # never be followed by another HTTP status if reporting fails.
            pass
