"""Support conversations. Shared by customers, verified administrators and the local CLI."""
import argparse
import json
import os
import re
import secrets
import sqlite3
import sys
from pathlib import Path

STATES = ("open", "in_progress", "resolved")


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS ticket_events(
        ticket TEXT NOT NULL, request TEXT NOT NULL, actor TEXT NOT NULL, message TEXT NOT NULL,
        status TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY(ticket,request))""")

    # Keep the original three-column ticket format compatible with older servers.
    db.execute("CREATE TABLE IF NOT EXISTS ticket_times(id TEXT PRIMARY KEY, created INTEGER NOT NULL)")
    db.execute("""CREATE TRIGGER IF NOT EXISTS ticket_created AFTER INSERT ON tickets BEGIN
        INSERT INTO ticket_times VALUES(NEW.id,unixepoch()); END""")
    db.execute("""CREATE TRIGGER IF NOT EXISTS ticket_deleted AFTER DELETE ON tickets BEGIN
        DELETE FROM ticket_times WHERE id=OLD.id; END""")


INBOX = """
    SELECT t.id,t.email,t.message,p.id AS account,c.created,
           coalesce(e.status,'open') AS state,coalesce(e.created,c.created) AS updated,
           coalesce(e.rowid,0) AS revision,t.rowid AS seq
    FROM tickets t LEFT JOIN account_profiles p ON p.email=t.email
    LEFT JOIN ticket_times c ON c.id=t.id
    LEFT JOIN ticket_events e ON e.rowid=(
        SELECT max(rowid) FROM ticket_events WHERE ticket=t.id)
"""


def inbox(db, query, offset, limit):
    q = query.get('q', '').strip().lower().lstrip('#')
    state = query.get('status', '')
    if len(q) > 254 or (state and state not in STATES):
        raise ValueError()
    filtered = " FROM (" + INBOX + ") WHERE instr(lower(email),?) OR instr(lower(id),?)"
    counts = dict.fromkeys(STATES, 0)
    counts.update(db.execute("SELECT state,count(*)" + filtered + " GROUP BY state", (q,q)))
    if query.get('summary') == '1':
        return {'counts': counts}
    items = db.execute("""
        SELECT id,email,substr(message,1,80),state,updated FROM (
            SELECT * """ + filtered + """
        ) WHERE ?='' OR state=? ORDER BY updated DESC,revision DESC,seq DESC LIMIT ? OFFSET ?
    """, (q,q,state,state,limit,offset))
    return {'counts': counts, 'pageSize': limit,
            'items': [dict(zip(('id','email','subject','status','updated'), row)) for row in items]}


def detail(db, key):
    row = db.execute(INBOX + " WHERE t.id=?", (key,)).fetchone()
    if not row:
        return 404, {'error': '工单不存在。'}
    ticket = dict(zip(('id','email','message','account','created','status','updated','revision'), row))
    ticket['events'] = thread(db, key)
    return 200, ticket


def admin_update(db, data):
    if set(data) != {'id','message','status','revision','requestId'}:
        return 400, {'error': '工单参数无效。'}
    key, message, state, revision, request = (data[k] for k in ('id','message','status','revision','requestId'))
    if (not isinstance(key,str) or not isinstance(message,str) or len(message)>1000
            or state not in STATES or type(revision) is not int or not isinstance(request,str)
            or not re.fullmatch(r'[a-f0-9-]{32,36}',request)):
        return 400, {'error': '工单参数无效。'}
    message = message.strip()
    prior = db.execute("SELECT actor,message,status FROM ticket_events WHERE ticket=? AND request=?",
                       (key,request)).fetchone()
    if prior:
        if prior != ('support',message,state):
            return 409, {'error': '请求编号已使用。'}
        return 200, {'id': key}
    row = db.execute("SELECT revision,state FROM (" + INBOX + ") WHERE id=?", (key,)).fetchone()
    if not row:
        return 404, {'error': '工单不存在。'}
    if row[0] != revision:
        return 409, {'error': '工单已有更新，请刷新并核对最新消息后再提交。'}
    if not message and state == row[1]:
        return 400, {'error': '请填写回复或更改状态。'}
    db.execute("INSERT INTO ticket_events(ticket,request,actor,message,status) VALUES(?,?,'support',?,?)",
               (key,request,message,state))
    return 200, {'id': key}


def thread(db, key):
    rows = db.execute("SELECT actor,message,status,created FROM ticket_events WHERE ticket=? ORDER BY rowid",(key,))
    return [dict(zip(("actor","message","status","created"), r)) for r in rows]


def tickets(db, email=None):
    where, args = ("WHERE email=?", (email,)) if email is not None else ("", ())
    rows = db.execute("SELECT id,message FROM tickets "+where+" ORDER BY rowid DESC",args)
    result = []
    for key, message in rows:
        events = thread(db,key)
        result.append({"id":key,"message":message,"status":events[-1]["status"] if events else "open","events":events})
    return result


def customer_reply(db, email, data):
    key, message, request = (data.get(k) for k in ("id","message","requestId"))
    if not isinstance(key,str) or not db.execute("SELECT 1 FROM tickets WHERE id=? AND email=?",(key,email)).fetchone():
        return 404, {"error":"Ticket unavailable."}
    if (set(data) != {"id","message","requestId"} or not isinstance(message,str) or not 1 <= len(message.strip()) <= 1000
            or not isinstance(request,str) or not re.fullmatch(r"[a-f0-9-]{32,36}",request)):
        return 400, {"error":"Enter a reply of 1–1000 characters and a valid request ID."}
    message = message.strip()
    prior = db.execute("SELECT actor,message FROM ticket_events WHERE ticket=? AND request=?",(key,request)).fetchone()
    if prior and prior != ("customer",message):
        return 409, {"error":"Reply ID already used."}
    if not prior:
        db.execute("INSERT INTO ticket_events(ticket,request,actor,message,status) VALUES(?,?,'customer',?,'open')",
                   (key,request,message))
    return 200, {"id":key}


def staff_update(db, key, message, status):
    if not db.execute("SELECT 1 FROM tickets WHERE id=?",(key,)).fetchone():
        raise ValueError("Unknown ticket")
    if status not in STATES or len(message) > 1000:
        raise ValueError("Invalid status or reply")
    db.execute("INSERT INTO ticket_events(ticket,request,actor,message,status) VALUES(?,?,'support',?,?)",
               (key,secrets.token_hex(16),message.strip(),status))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="View and respond to account support tickets")
    parser.add_argument("--db",type=Path,default=Path(os.getenv("ACCOUNT_DB",Path(__file__).with_name("accounts.sqlite3"))))
    sub = parser.add_subparsers(dest="action",required=True)
    sub.add_parser("list")
    update = sub.add_parser("update")
    update.add_argument("ticket")
    update.add_argument("--status",choices=STATES,required=True)
    update.add_argument("--reply",default="",help="Reply text, or - to read from stdin")
    args = parser.parse_args()
    with sqlite3.connect(args.db.resolve().as_uri()+"?mode=rw",uri=True,timeout=10) as db:
        if args.action == "list":
            print(json.dumps(tickets(db),ensure_ascii=False,indent=2))
        else:
            staff_update(db,args.ticket,sys.stdin.read() if args.reply=="-" else args.reply,args.status)
