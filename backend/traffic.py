"""Session classifications, aggregate public page paths and explicit interactions."""
from functools import lru_cache
import hashlib
import html
import ipaddress
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import threading
from contextlib import closing

import country_lookup

DAY = 86400
OFFSET = 8*3600
BURST = 20
SALT = secrets.token_bytes(32)
SEARCH = {
    'Baiduspider': r'baiduspider',
    'Bytespider': r'\bbytespider\b',
    'Sogou': r'sogou[- /]*(?:web |inst |news |pic |orion |mobile )?(?:spider|robot)|sogou.*spider',
    '360Spider': r'360spider|haosouspider',
    'Shenma': r'yisouspider|shenmaspider',
    'Yandex': r'yandex(?:bot|images|mobilebot|renderresourcesbot)',
    'DuckDuckGo': r'duckduckbot',
    'Applebot': r'applebot',
    'PetalBot': r'petalbot',
    'Yahoo': r'yahoo! slurp',
    'Naver': r'yeti/',
    'Googlebot': r'googlebot|googleother|google-inspectiontool|adsbot-google|google-extended|google-read-aloud|mediapartners-google|storebot-google',
    'Bingbot': r'bingbot|bingpreview|adidxbot|msnbot',
}
ENGINES = {
    **SEARCH,
    'AI': r'gptbot|oai-searchbot|chatgpt-user|claudebot|claude-searchbot|claude-user|perplexitybot|perplexity-user|cohere-ai',
    'Preview': r'linkedinbot|facebookexternalhit|twitterbot|slackbot|discordbot|whatsapp/|telegrambot|preview',
    'Crawler': r'bot|spider|crawler|slurp|headless|lighthouse|scrapy|yandex|semrush|ahrefs|petalbot|duckduckgo-favicons',
    'Script': r'curl/|wget/|python-|node-fetch|monitor|go-http-client|libwww-perl|httpclient|^node$',
}


def agent_kind(ua):
    return next((key for key,pattern in ENGINES.items() if re.search(pattern,ua,re.I)), '')


def bot_id(kind, address, now):
    # Ephemeral daily grouping. Never put a raw address or user agent in storage.
    try:
        addr = ipaddress.ip_address(address).packed
    except ValueError:
        return secrets.token_hex(32)
    group = str((now+OFFSET)//DAY) + '/' + kind
    return hashlib.blake2s(group.encode()+addr,key=SALT).hexdigest()


def initialize(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS crawl_since(id INTEGER PRIMARY KEY CHECK(id=1), at INTEGER NOT NULL);
      INSERT OR IGNORE INTO crawl_since VALUES(1,unixepoch());
      CREATE TABLE IF NOT EXISTS crawl_daily(
          day INTEGER, engine TEXT, path TEXT, status INTEGER, hits INTEGER, first INTEGER, last INTEGER,
          confirmed INTEGER DEFAULT 0, PRIMARY KEY(day,engine,path,status));
      CREATE TABLE IF NOT EXISTS traffic_since(id INTEGER PRIMARY KEY CHECK(id=1), at INTEGER NOT NULL);
      INSERT OR IGNORE INTO traffic_since VALUES(1,unixepoch());
      CREATE TABLE IF NOT EXISTS traffic_detail(
          sid INTEGER PRIMARY KEY, region TEXT NOT NULL, agent TEXT NOT NULL, recent TEXT NOT NULL,
          standard INTEGER DEFAULT 0, fast INTEGER DEFAULT 0, verified INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS traffic_pages(
          sid INTEGER NOT NULL, path TEXT NOT NULL, hits INTEGER NOT NULL, PRIMARY KEY(sid,path));
      CREATE TABLE IF NOT EXISTS traffic_questions(
          sid INTEGER NOT NULL, path TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY(sid,path,item));
      CREATE TRIGGER IF NOT EXISTS traffic_cleanup AFTER DELETE ON channel_sessions BEGIN
          DELETE FROM traffic_detail WHERE sid=OLD.id;
          DELETE FROM traffic_pages WHERE sid=OLD.id;
          DELETE FROM traffic_questions WHERE sid=OLD.id;
      END;
      CREATE VIEW IF NOT EXISTS traffic_ledger AS
        SELECT s.*, coalesce(d.region,'ZZ') AS region,
          CASE WHEN coalesce(d.agent,'')<>'' THEN d.agent
               WHEN s.views>=20 AND s.touched-s.started<=60 THEN 'Burst'
               ELSE '' END AS kind,
          coalesce(d.standard,0) AS standard,coalesce(d.fast,0) AS fast,coalesce(d.verified,0) AS verified
        FROM channel_sessions s LEFT JOIN traffic_detail d ON d.sid=s.id
        WHERE s.visitor NOT IN (
          SELECT visitor FROM channel_origin JOIN channel_internal USING(account) WHERE visitor IS NOT NULL);
    """)


@lru_cache(maxsize=4)
def crawl_paths(root):
    sitemap = (Path(root)/'website'/'sitemap.xml').read_text(encoding='utf-8')
    return {'/', '/overview', '/zh', '/robots.txt', '/sitemap.xml', *re.findall(r'<loc>\{\{SITE_ORIGIN\}\}(/[^<]*)</loc>', sitemap)}


dns_slots = threading.BoundedSemaphore(4)
DNS_SUFFIXES = {
    'Baiduspider': ('.baidu.com', '.baidu.jp'),
    # https://zhanzhang.toutiao.com/page/outer/docs/26899
    'Bytespider': ('.bytedance.com',),
}


def crawler_dns(engine, address):
    ip = ipaddress.ip_address(address)
    if not ip.is_global or ip.is_multicast:
        return False
    name = socket.gethostbyaddr(str(ip))[0].lower().rstrip('.')
    return name.endswith(DNS_SUFFIXES[engine]) and any(
        ipaddress.ip_address(entry[4][0]) == ip for entry in socket.getaddrinfo(name+'.', None))


def confirm_crawler(database, key, address):
    try:
        if crawler_dns(key[1], address):
            with closing(sqlite3.connect(database, timeout=1)) as db, db:
                db.execute("""UPDATE crawl_daily SET confirmed=confirmed+1
                              WHERE day=? AND engine=? AND path=? AND status=?""", key)
    except (ValueError, OSError, sqlite3.Error, UnicodeError):
        pass
    finally:
        dns_slots.release()


def record_crawl(handler, database, status, now):
    engine = agent_kind(handler.headers.get('User-Agent',''))
    if engine not in SEARCH:
        return
    path = handler.path.partition('?')[0]
    root = os.getenv('ACCOUNT_WEB_ROOT') or str(Path(__file__).resolve().parents[1])
    if path not in crawl_paths(root):
        return
    day = (now+OFFSET)//DAY*DAY-OFFSET
    key = (day, engine, path, int(status))
    with closing(sqlite3.connect(database, timeout=0.15)) as db, db:
        db.execute("""INSERT INTO crawl_daily VALUES(?,?,?,?,1,?,?,0)
                      ON CONFLICT(day,engine,path,status) DO UPDATE SET
                      hits=hits+1,first=min(first,excluded.first),last=max(last,excluded.last)""",
                   (*key, now, now))
        db.execute('DELETE FROM crawl_daily WHERE day<?', (day-89*DAY,))
    if engine in DNS_SUFFIXES and dns_slots.acquire(blocking=False):
        try:
            threading.Thread(target=confirm_crawler, daemon=True,
                             args=(database,key,country_lookup.peer(handler))).start()
        except RuntimeError:
            dns_slots.release()


def crawl_report(db, start, end):
    engines = {name:dict(hits=0,confirmed=0,robots=0,sitemap=0,ok=0,first=None,last=None) for name in SEARCH}
    rows = []
    counts = {}
    for day,name,path,status,hits,first,last,confirmed in db.execute("""
        SELECT * FROM crawl_daily WHERE day>=? AND day<? ORDER BY last DESC""",
        ((start+OFFSET)//DAY*DAY-OFFSET,end)):
        item = engines[name]
        item['hits'] += hits
        item['confirmed'] += confirmed
        item['ok'] += hits if 200 <= status < 300 or status == 304 else 0
        item['robots'] += hits if path == '/robots.txt' else 0
        item['sitemap'] += hits if path == '/sitemap.xml' else 0
        item['first'] = min(item['first'] or first, first)
        item['last'] = max(item['last'] or last, last)
        if counts.get(name,0) < 50:
            counts[name] = counts.get(name,0)+1
            rows.append(dict(engine=name,path=path,status=status,hits=hits,first=first,last=last,confirmed=confirmed))
    return dict(since=db.execute('SELECT at FROM crawl_since').fetchone()[0], engines=engines, rows=rows)


def record(db,sid,route,now,agent,address,download):
    detail = db.execute('SELECT agent,recent FROM traffic_detail WHERE sid=?',(sid,)).fetchone()
    if not detail:
        db.execute("INSERT INTO traffic_detail(sid,region,agent,recent) VALUES(?,?,?,'')",
                   (sid,country_lookup.country(address),agent))
    if download:
        db.execute('UPDATE traffic_detail SET standard=standard+1 WHERE sid=?',(sid,))
        return
    if not agent and not (detail and detail[0]):
        # Keep just the last minute until the threshold is met. Persist the classification.
        recent = [int(t) for t in (detail[1].split() if detail else []) if int(t)>=now-60]
        recent.append(now)
        flagged = len(recent)>=BURST
        db.execute('UPDATE traffic_detail SET agent=?,recent=? WHERE sid=?',
                   ('Burst' if flagged else '', '' if flagged else ' '.join(map(str,recent)),sid))
    db.execute("""INSERT INTO traffic_pages VALUES(?,?,1)
                  ON CONFLICT(sid,path) DO UPDATE SET hits=hits+1""",(sid,route))


@lru_cache(maxsize=4)
def catalog(root):
    # Titles and anchors come from published markup, never from submitted text.
    site = Path(root)/'website'
    paths = {'/':'官网首页','/overview':'中文首页','/zh':'中文首页','/en':'English home',
             '/login':'登录与注册','/en/affiliate':'Affiliate Program','/affiliate':'邀请赚钱'}
    questions = {}
    for file in [*site.glob('*.html'), *(site/'questions').glob('*-en.html')]:
        stem=file.stem
        route=('/en/' + ('questions/' if file.parent.name=='questions' else '') + stem[:-3]
               if stem.endswith('-en') else '/'+stem)
        body=file.read_text(encoding='utf-8')
        title=re.search(r'<title>([^<]+)</title>',body)
        if title:
            paths.setdefault(route,html.unescape(title[1]).split(' | OfferWinner')[0])
        if file.parent.name=='questions' or stem in ('cpp-interview','python-interview','ai-interview','java-interview'):
            for section in re.findall(r'<article id="([a-z0-9-]+)">(.*?)</article>',body,re.S):
                anchor,markup=section
                heading=re.search(r'<h2>(.*?)</h2>',markup,re.S)
                if heading and '<details' in markup:
                    questions[(route,anchor)] = html.unescape(re.sub('<[^>]+>','',heading[1]))
    return paths,questions


def site_catalog():
    return catalog(os.getenv('ACCOUNT_WEB_ROOT') or str(Path(__file__).resolve().parents[1]))


def interaction(db, visitor, payload, now):
    if not visitor:
        return
    name = payload.get('event')
    if name not in ('open_answer','fast_start','fast_verified'):
        raise ValueError()
    path = payload.get('path')
    if not isinstance(path,str) or len(path)>160:
        raise ValueError()
    item = payload.get('item')
    if name=='open_answer':
        if not isinstance(item,str) or (path,item) not in site_catalog()[1]:
            raise ValueError()
    elif path not in ('/','/en','/zh','/overview'):
        raise ValueError()
    if not db.in_transaction:
        db.execute('BEGIN IMMEDIATE')
    row=db.execute("""SELECT s.id FROM channel_sessions s JOIN traffic_pages p ON p.sid=s.id
                    WHERE s.visitor=? AND s.touched>=? AND p.path=? ORDER BY s.id DESC LIMIT 1""",
                   (visitor,now-1800,path)).fetchone()
    if not row:
        return
    if name=='open_answer':
        db.execute("INSERT OR IGNORE INTO traffic_questions VALUES(?,?,?)",(row[0],path,item))
    elif name=='fast_start':
        db.execute('UPDATE traffic_detail SET fast=fast+1 WHERE sid=?',(row[0],))
    else:
        db.execute('UPDATE traffic_detail SET verified=verified+1 WHERE sid=? AND verified<fast',(row[0],))


def stats(db, start, end, mode, grouping, bucket):
    if mode not in ('human','bot','all'):
        raise ValueError()
    since = db.execute('SELECT at FROM traffic_since WHERE id=1').fetchone()[0]
    select = """WITH visits AS (SELECT * FROM traffic_ledger WHERE started>=? AND started<?"""
    args = (start,end)
    split = db.execute(select+""") SELECT kind,count(*),sum(views),count(DISTINCT visitor)
                       FROM visits GROUP BY kind""",args).fetchall()
    groups = {k or 'human':dict(visits=n,views=pv,uv=uv) for k,n,pv,uv in split}
    if mode!='all':
        select += " AND kind=''" if mode=='human' else " AND kind<>''"
    select += ') '
    def query(sql):
        return db.execute(select+sql,args)
    metrics = """count(*),sum(views),count(distinct visitor),sum(standard),sum(fast),sum(verified)"""
    def values(row):
        n,pv,uv,normal,fast,verified=row
        return dict(visits=n,views=pv or 0,uv=uv,downloads=(normal or 0)+(fast or 0),
                    standard=normal or 0,fast=fast or 0,verified=verified or 0)
    totals=values(query('SELECT '+metrics+' FROM visits').fetchone())
    group = "campaign" if grouping=='campaign' else "''"
    for source,campaign,*data in query('SELECT source,'+group+','+metrics+' FROM visits GROUP BY 1,2'):
        bucket(source,campaign).update(values(data))
    daily = {day:values(data) for day,*data in query(
        "SELECT (started+28800)/86400,"+metrics+" FROM visits GROUP BY 1")}
    days=[dict(day=day*DAY-OFFSET,**daily.get(day,values([0]*6)))
          for day in range((start+OFFSET)//DAY,(end-1+OFFSET)//DAY+1)]
    regions=[dict(code=region,**values(data)) for region,*data in query(
        'SELECT region,'+metrics+' FROM visits GROUP BY region ORDER BY count(*) DESC,region')]
    titles,questions=site_catalog()
    pages=[dict(path=p,title=titles.get(p,p),views=n,uv=uv) for p,n,uv in query("""
        SELECT path,sum(hits),count(DISTINCT visitor) FROM visits JOIN traffic_pages ON id=sid
        GROUP BY path ORDER BY 2 DESC,path LIMIT 50""")]
    popular=[dict(path=p+'#'+a,title=questions.get((p,a),a),opens=n,uv=uv)
             for p,a,n,uv in query("""
        SELECT path,item,count(*),count(DISTINCT visitor) FROM visits JOIN traffic_questions ON id=sid
        GROUP BY path,item ORDER BY 3 DESC,path,item LIMIT 50""")]
    return dict(mode=mode,since=since,groups=groups,totals=totals,daily=days,
                regions=regions,pages=pages,questions=popular,crawls=crawl_report(db,start,end))
