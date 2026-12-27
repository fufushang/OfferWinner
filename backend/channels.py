"""First-party channel reporting. No raw URLs, network addresses or login tokens."""
import hashlib
import traffic
import country_lookup
import re
import secrets
import sqlite3
from contextlib import closing
from http.cookies import SimpleCookie, CookieError
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

DAY = 86400
TZ = 8 * 3600
WINDOW = 30 * DAY
COOKIE = 'ow_channel'
DOMAINS = {
    'linkedin': ('linkedin.com','lnkd.in'), 'youtube': ('youtube.com','youtu.be'),
    'tiktok': ('tiktok.com',), 'producthunt': ('producthunt.com',),
    'google': ('google.com','google.co.uk','google.ca','google.co.in','google.com.hk','google.com.au'),
    'bing': ('bing.com',), 'reddit': ('reddit.com','redd.it'), 'x': ('x.com','twitter.com','t.co'),
    'facebook': ('facebook.com','fb.com','fb.me'), 'instagram': ('instagram.com',),
    'alternativeto': ('alternativeto.net',), 'github': ('github.com',),
    'douyin': ('douyin.com','iesdouyin.com'), 'xiaohongshu': ('xiaohongshu.com','xhslink.com'),
    'bilibili': ('bilibili.com','b23.tv'), 'zhihu': ('zhihu.com',), 'juejin': ('juejin.cn',),
    'toutiao': ('toutiao.com',), 'wechat': ('weixin.qq.com','wechat.com'),
    'baidu': ('baidu.com',), 'v2ex': ('v2ex.com',), 'jike': ('okjike.com',),
    'chatgpt': ('chatgpt.com','chat.openai.com'), 'discord': ('discord.com','discord.gg'),
}
ALIASES = {'twitter':'x','xhs':'xiaohongshu','rednote':'xiaohongshu','yt':'youtube',
           'bili':'bilibili','product_hunt':'producthunt','product-hunt':'producthunt','ph':'producthunt',
           'weixin':'wechat','linked_in':'linkedin','newsletter':'email','email':'email','other':'other'}



def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS channel_start (id INTEGER PRIMARY KEY CHECK(id=1), at INTEGER NOT NULL);
        INSERT OR IGNORE INTO channel_start VALUES (1,unixepoch());
        CREATE TABLE IF NOT EXISTS channel_sessions (
            id INTEGER PRIMARY KEY, visitor TEXT NOT NULL, source TEXT NOT NULL, campaign TEXT NOT NULL,
            started INTEGER NOT NULL, touched INTEGER NOT NULL, views INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS channel_time ON channel_sessions(started);
        CREATE INDEX IF NOT EXISTS channel_last ON channel_sessions(visitor,id);
        CREATE TABLE IF NOT EXISTS channel_origin (
            account TEXT PRIMARY KEY, source TEXT NOT NULL, campaign TEXT NOT NULL, visitor TEXT, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS channel_assigned ON channel_origin(at) WHERE visitor IS NOT NULL;
        CREATE TABLE IF NOT EXISTS channel_join (account TEXT PRIMARY KEY, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS channel_tests (account TEXT PRIMARY KEY, actor TEXT, at INTEGER NOT NULL);
        CREATE TRIGGER IF NOT EXISTS channel_enroll AFTER INSERT ON affiliates BEGIN
            INSERT OR IGNORE INTO channel_join SELECT id,unixepoch() FROM account_profiles WHERE email=NEW.email;
        END;
        CREATE TRIGGER IF NOT EXISTS channel_delete AFTER DELETE ON account_profiles BEGIN
            DELETE FROM channel_sessions WHERE visitor=(SELECT visitor FROM channel_origin WHERE account=OLD.id);
            DELETE FROM channel_origin WHERE account=OLD.id;
            DELETE FROM channel_join WHERE account=OLD.id;
            DELETE FROM channel_tests WHERE account=OLD.id;
        END;
        CREATE VIEW IF NOT EXISTS channel_internal AS
          SELECT account_id AS account FROM admin_roles UNION SELECT account_id FROM password_admin_roles
          UNION SELECT account_id FROM local_admin_roles UNION SELECT account FROM channel_tests;
    """)
    traffic.initialize(db)


def platform(tag):
    name = tag.lower().strip()
    if name in DOMAINS:
        return name
    for channel, domains in DOMAINS.items():
        if any(name == d or name.endswith('.' + d) for d in domains):
            return channel
    return ALIASES.get(name, 'other')


def classify(query, referrer):
    tag = query.get('utm_source', [''])[0].strip()
    campaign = query.get('utm_campaign', [''])[0].lower()
    if not re.fullmatch('[a-z][a-z0-9_-]{0,47}', campaign):
        campaign = ''
    if tag and tag.lower() != 'direct':
        return platform(tag), campaign
    try:
        host = (urlsplit(referrer).hostname or '').rstrip('.')
    except ValueError:
        host = ''
    if host and host != 'offerwinner.com' and not host.endswith('.offerwinner.com'):
        return platform(host), campaign
    return ('referral' if query.get('ref') else 'direct'), campaign


def browser(headers):
    jar = SimpleCookie()
    try:
        jar.load(headers.get('Cookie', ''))
    except CookieError:
        return ''
    item = jar.get(COOKIE)
    return item.value if item and re.fullmatch(r'[a-f0-9]{32}|test|staff',item.value) else ''


def cookie(value, public):
    age = '' if value == 'test' else '; Max-Age=' + str(365*DAY if value == 'staff' else WINDOW)
    return COOKIE+'='+value+'; HttpOnly; SameSite=Lax; Path=/'+age+('; Secure' if public.startswith('https://') else '')


def visitor_id(value):
    return hashlib.sha256(value.encode()).hexdigest() if len(value)==32 else None


def opted_out(headers):
    return headers.get('DNT') == '1' or headers.get('Sec-GPC') == '1'


def internal(db, account):
    return bool(account and db.execute('SELECT 1 FROM channel_internal WHERE account=?',(account,)).fetchone())


def staff_cookie(db, headers, public):
    visitor = visitor_id(browser(headers))
    if visitor:
        db.execute('DELETE FROM channel_sessions WHERE visitor=?',(visitor,))
    return cookie('staff',public)


def visit(db, headers, public, target, proof, now, address="", download=False):
    query = parse_qs(target.partition('?')[2], max_num_fields=64)
    value = browser(headers)
    if value == 'staff':
        return None
    if query.get('ow_test') == ['1']:
        return cookie('test',public)
    if value == 'test':
        if query.get('ow_test') != ['0']:
            return None
        value = ''
    ua = headers.get('User-Agent','')
    agent = traffic.agent_kind(ua)
    if (opted_out(headers) or not ua
            or 'prefetch' in (headers.get('Purpose','')+headers.get('Sec-Purpose','')).lower()
            or headers.get('Sec-Fetch-Dest','document') != 'document'
            or (not agent and 'text/html' not in headers.get('Accept','') and not download)):
        return None
    account = None
    if proof:
        row = db.execute("""SELECT p.id FROM sessions s JOIN account_profiles p USING(email)
                            WHERE token=? AND expires>?""",(proof,now)).fetchone()
        account = row[0] if row else None
        if internal(db,account):
            if db.execute("SELECT 1 FROM channel_tests WHERE account=?",(account,)).fetchone():
                return cookie('test',public)
            return staff_cookie(db,headers,public)
    value = value or secrets.token_hex(16)
    visitor = traffic.bot_id(agent,address,now) if agent else visitor_id(value)
    source, campaign = classify(query,headers.get('Referer',''))
    if agent:
        source, campaign = 'robot', ''
    db.execute('BEGIN IMMEDIATE')
    last = db.execute("""SELECT id,source,campaign,touched FROM channel_sessions
                         WHERE visitor=? ORDER BY id DESC LIMIT 1""",(visitor,)).fetchone()
    if (last and now-last[3]<1800 and (now+TZ)//DAY==(last[3]+TZ)//DAY
            and ((source,campaign)==('direct','') or (source,campaign)==last[1:3])):
        sid = last[0]
        db.execute('UPDATE channel_sessions SET touched=?,views=views+? WHERE id=?',(now,int(not download),sid))
    else:
        sid = db.execute('INSERT INTO channel_sessions(visitor,source,campaign,started,touched,views) VALUES(?,?,?,?,?,?)',
                         (visitor,source,campaign,now,now,int(not download))).lastrowid
    traffic.record(db,sid,target.partition('?')[0],now,agent,address,download)
    if account and not agent:
        bind(db,account,value,now)
    if not last or last[3] < now - DAY:
        db.execute('DELETE FROM channel_sessions WHERE started<?',(now-91*DAY,))
        db.execute('UPDATE channel_origin SET visitor=NULL WHERE visitor IS NOT NULL AND at<?',(now-91*DAY,))
    return cookie(value,public) if not agent and value != browser(headers) else None


def page(handler, path, public, route, now):
    if not Path(path).is_file():
        return
    if route in ('/admin','/my-account','/en/my-account','/support','/en/support') or not public:
        return
    if route=='/downloads/windows' and (
        handler.command != 'GET' or handler.headers.get('Range') or
        handler.headers.get('Sec-Fetch-Dest') != 'document' or
        not handler.headers.get('User-Agent','').startswith('Mozilla/')):
        return
    if route=='/login' and ('next=/admin' in handler.path or 'next=%2fadmin' in handler.path.lower()):
        return
    try:
        with closing(sqlite3.connect(path,timeout=0.15)) as db, db:
            result = visit(db,handler.headers,public,handler.path,handler.web_proof,now,
                           country_lookup.peer(handler),route=='/downloads/windows')
        if result:
            handler.send_header('Set-Cookie',result)
    except (ValueError,sqlite3.Error,UnicodeError):
        # Analytics must never block a public page or log a visitor's URL.
        return


def bind(db,account,value,now):
    visitor = visitor_id(value)
    if not visitor or db.execute('SELECT 1 FROM channel_origin WHERE account=?',(account,)).fetchone():
        return
    row = db.execute("""SELECT source,campaign FROM channel_sessions
        WHERE visitor=? AND touched>=? ORDER BY source='direct',id DESC LIMIT 1""",(visitor,now-WINDOW)).fetchone()
    if row:
        if row[0] in ('direct','referral'):
            tagged = db.execute("SELECT source FROM partner_attribution WHERE buyer=? AND source!='direct'",(account,)).fetchone()
            if tagged:
                row = (platform(tagged[0]),row[1])
        db.execute('INSERT OR IGNORE INTO channel_origin VALUES(?,?,?,?,?)',(account,*row,visitor,now))


def identify(handler,db,result,now):
    account = result['accountId']
    value = browser(handler.headers)
    if result.get('admin'):
        handler.channel_cookie = staff_cookie(db,handler.headers,handler.public)
    elif internal(db,account):
        handler.channel_cookie = cookie('test',handler.public)
    elif value in ('test','staff'):
        if handler.path == '/register':
            db.execute('INSERT OR IGNORE INTO channel_tests VALUES(?,NULL,?)',(account,now))
    elif not opted_out(handler.headers):
        bind(db,account,value,now)
        if handler.path == '/register':
            # Do not reassign an untagged signup to an unrelated later visit.
            db.execute("INSERT OR IGNORE INTO channel_origin VALUES(?,'unknown','',NULL,?)",(account,now))


def set_test(db,body,admin_id,now):
    if set(body)!={'id','excluded'} or type(body['excluded']) is not bool or not isinstance(body['id'],str):
        raise ValueError()
    account = body['id']
    if not db.execute('SELECT 1 FROM account_profiles WHERE id=?',(account,)).fetchone():
        return 404,{'error':'账号不存在'}
    if body['excluded']:
        db.execute('INSERT OR REPLACE INTO channel_tests VALUES(?,?,?)',(account,admin_id,now))
    else:
        db.execute('DELETE FROM channel_tests WHERE account=?',(account,))
    return 200,{'excluded':internal(db,account)}

def report(db,query,now):
    days = query.get('days','7')
    if days not in ('1','7','30','90'):
        raise ValueError()
    since = db.execute('SELECT at FROM channel_start WHERE id=1').fetchone()[0]
    start = max(since, ((now+TZ)//DAY + 1-int(days))*DAY - TZ)
    end = now+1
    grouping = query.get('by','source')
    if grouping not in ('source','campaign'):
        raise ValueError()
    results = {}
    def bucket(source,campaign):
        if source not in ('unknown','referral','direct','other','email','robot') and source not in DOMAINS:
            source = platform(source)
        campaign = campaign if grouping=='campaign' else ''
        return results.setdefault((source,campaign),dict(source=source,campaign=campaign,
            visits=0,views=0,uv=0,downloads=0,standard=0,fast=0,verified=0,signups=0,partners=0,buyers=0,USD=0,CNY=0))

    mode = query.get('mode','human')
    details = traffic.stats(db,start,end,mode,grouping,bucket)
    def response():
        return dict(since=since,start=start,now=now,traffic=details,
                    rows=sorted(results.values(),key=lambda r:-r['visits']))
    if mode=='bot':
        return response()
    # Calendar payments processed manually and verified Paddle transactions are
    # separate authorities. A USD partner row is only a commission mirror.
    usd = ''
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='paddle_live_orders'").fetchone():
        usd = """UNION ALL SELECT o.owner,o.txn,'USD',o.cents,a.at FROM paddle_live_orders o
                 JOIN access_audit a ON a.request_id='paddle:'||o.txn AND a.target_id=o.owner
                 WHERE o.state='active' AND a.at>=:start AND a.at<:end"""
    # Aggregate inside SQLite, including repeats once per buyer across currencies.
    data = db.execute(f"""
      WITH sales(account,payment,currency,cents,at) AS (
        SELECT buyer,payment,'CNY',cents,created FROM partner_orders
        WHERE currency='CNY' AND created>=:start AND created<:end {usd}
      ), net AS (
        SELECT account,currency,max(0,cents-coalesce((SELECT sum(f.cents) FROM partner_refunds f
             WHERE f.payment=s.payment),0)) AS amount FROM sales s
      ), paid AS (
        SELECT account,sum(CASE WHEN currency='USD' THEN amount ELSE 0 END) AS usd,
          sum(CASE WHEN currency='CNY' THEN amount ELSE 0 END) AS cny FROM net GROUP BY account
      ), events AS (
        SELECT id AS account,1 AS signup,0 AS joined,0 AS usd,0 AS cny FROM account_profiles
          WHERE created_at>=:start AND created_at<:end
        UNION ALL SELECT account,0,1,0,0 FROM channel_join WHERE at>=:start AND at<:end
        UNION ALL SELECT account,0,0,usd,cny FROM paid
      )
      SELECT coalesce(o.source,nullif(t.source,'direct'),'unknown'),coalesce(o.campaign,''),
        sum(e.signup),sum(e.joined),sum(e.usd+e.cny>0),sum(e.usd),sum(e.cny)
      FROM events e LEFT JOIN channel_origin o ON o.account=e.account
      LEFT JOIN partner_attribution t ON t.buyer=e.account
      WHERE e.account NOT IN (SELECT account FROM channel_internal)
      GROUP BY 1,2""",{'start':start,'end':end})
    for source,campaign,signups,joined,buyers,usd,cny in data:
        row=bucket(source,campaign)
        for name,n in zip(('signups','partners','buyers','USD','CNY'),(signups,joined,buyers,usd,cny)):
            row[name]+=n
    return response()
