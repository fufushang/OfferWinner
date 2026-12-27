"""CNY and USD referral ledgers. Mutations run inside the caller's BEGIN IMMEDIATE."""
import re
import secrets
import uuid
import account_access
from datetime import datetime, timezone, timedelta

HOLD = 14 * 86400
HOLDS = {'CNY': HOLD, 'USD': 30 * 86400}
BONUS = {1: 10, 5: 30, 10: 60}
CST = timezone(timedelta(hours=8))
PRICES = {1: 2800, 5: 9800, 10: 16800}
DAY_PRICES = {3: 2900, 30: 9900, 90: 22900}
RATE_BPS = 3000


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS partner_clicks(
            code TEXT, currency TEXT, visitor TEXT, source TEXT, country TEXT, at INTEGER,
            PRIMARY KEY(code,currency,visitor));
        CREATE TABLE IF NOT EXISTS partner_attribution(
            buyer TEXT PRIMARY KEY, code TEXT, currency TEXT, source TEXT, country TEXT);
        CREATE TABLE IF NOT EXISTS partner_orders(
            payment TEXT PRIMARY KEY, id TEXT UNIQUE, buyer TEXT, partner TEXT,
            days INTEGER, cents INTEGER, rate INTEGER, created INTEGER, actor TEXT);
        CREATE INDEX IF NOT EXISTS partner_sales ON partner_orders(partner,created);
        CREATE TABLE IF NOT EXISTS partner_refunds(
            receipt TEXT PRIMARY KEY, payment TEXT, cents INTEGER, created INTEGER, actor TEXT);
        CREATE INDEX IF NOT EXISTS partner_returns ON partner_refunds(payment);
        CREATE TABLE IF NOT EXISTS partner_payouts(
            id TEXT PRIMARY KEY, partner TEXT, cents INTEGER, contact TEXT, created INTEGER,
            state TEXT, receipt TEXT UNIQUE, reason TEXT, actor TEXT, updated INTEGER);

        CREATE TABLE IF NOT EXISTS partner_visits(code TEXT, visitor TEXT, PRIMARY KEY(code,visitor));
    """)
    for table, columns in {
        'partner_orders': ['hours INTEGER', 'bonus INTEGER DEFAULT 0', "currency TEXT NOT NULL DEFAULT 'CNY'",
                           "source TEXT DEFAULT 'direct'", "country TEXT DEFAULT 'ZZ'", "blocked INTEGER DEFAULT 0"],
        'partner_payouts': ["currency TEXT NOT NULL DEFAULT 'CNY'", "method TEXT DEFAULT 'wechat'", "approved_at INTEGER"],
    }.items():
        existing = {row[1] for row in db.execute(f'PRAGMA table_info({table})')}
        for column in columns:
            if column.split()[0] not in existing:
                db.execute(f'ALTER TABLE {table} ADD COLUMN {column}')
    db.executescript("""
        BEGIN IMMEDIATE;
        CREATE UNIQUE INDEX IF NOT EXISTS partner_inflight ON partner_payouts(partner,currency)
            WHERE state IN ('pending','processing');
        DROP INDEX IF EXISTS pending_partner;
        CREATE INDEX IF NOT EXISTS partner_buyer ON partner_orders(buyer,currency);
        INSERT OR IGNORE INTO partner_clicks SELECT code,'CNY',visitor,'direct','ZZ',0 FROM partner_visits;
        INSERT OR IGNORE INTO domestic_accounts SELECT buyer FROM partner_orders WHERE currency='CNY' AND hours IS NOT NULL;
        INSERT OR IGNORE INTO partner_attribution
            SELECT p.id,r.code,CASE WHEN d.account_id IS NULL THEN 'USD' ELSE 'CNY' END,'direct','ZZ'
            FROM referrals r JOIN account_profiles p USING(email) LEFT JOIN domestic_accounts d ON d.account_id=p.id;
        COMMIT;
    """)


def currency_for(db, buyer):
    return 'CNY' if db.execute('SELECT 1 FROM domestic_accounts WHERE account_id=?', (buyer,)).fetchone() else 'USD'


def attribution(db, buyer):
    row = db.execute("""SELECT p.id,t.source,t.country FROM partner_attribution t
        JOIN affiliates a ON a.code=t.code JOIN account_profiles p ON p.email=a.email
        WHERE t.buyer=? AND p.id!=t.buyer""", (buyer,)).fetchone()
    return row or ('', 'direct', 'ZZ')


def bind(db, email, data, now):
    market = data.get('market','intl')
    if market not in ('cn','intl'):
        raise ValueError()
    buyer = db.execute('SELECT id FROM account_profiles WHERE email=?', (email,)).fetchone()[0]
    if market == 'cn':
        db.execute('INSERT INTO domestic_accounts VALUES(?)', (buyer,))
    code = data.get('referral')
    if not code:
        return
    currency = currency_for(db, buyer)
    visitor = data.get('visitor','')
    if not isinstance(visitor, str):
        raise ValueError()
    click = db.execute("""SELECT source,country FROM partner_clicks WHERE code=? AND currency=?
        AND visitor=? AND at>=?""", (code,currency,visitor,now-30*86400)).fetchone()
    db.execute("INSERT INTO referrals VALUES (?,?)", (email, code))
    db.execute("INSERT INTO partner_attribution VALUES(?,?,?,?,?)",
               (buyer,code,currency,*(click or ('direct','ZZ'))))


def field(data, key, pattern=r'[a-zA-Z0-9_-]{6,64}'):
    value = data.get(key)
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise ValueError()
    return value


def visit(db, data, now):
    code = field(data, 'code', '[a-f0-9]{16}')
    visitor = field(data, 'visitor', '[a-f0-9-]{36}')
    if not db.execute("SELECT 1 FROM affiliates WHERE code=?", (code,)).fetchone():
        return 404, {"error": "邀请码无效"}
    currency = data.get('currency','CNY')
    source = data.get('source','direct')
    country = data.get('country','ZZ')
    if (currency not in ('CNY','USD') or not isinstance(source,str) or not re.fullmatch('[a-z0-9_-]{1,32}',source)
            or not isinstance(country,str) or not re.fullmatch('[A-Z]{2}',country)):
        raise ValueError()
    db.execute("INSERT OR REPLACE INTO partner_clicks VALUES (?,?,?,?,?,?)",
               (code,currency,visitor,source,country,now))
    return 200, {"code": code}


def rows(db, query, args):
    cursor = db.execute(query, args)
    names = [col[0] for col in cursor.description]
    return [dict(zip(names, row)) for row in cursor]


def cutoff(now):
    date = datetime.fromtimestamp(now, CST)
    return int(datetime(date.year, date.month, 1, tzinfo=CST).timestamp())


def report(db, now, partner=None, currency='CNY'):
    where = " WHERE o.currency=?" + (" AND o.partner=?" if partner else "")
    args = (currency,partner) if partner else (currency,)
    boundary = cutoff(now) if currency == 'CNY' else now+1
    orders = rows(db, """SELECT o.*, coalesce((SELECT sum(cents) FROM partner_refunds
        WHERE payment=o.payment),0) AS refunded FROM partner_orders o""" + where +
        " ORDER BY created DESC", args)
    payouts = rows(db, "SELECT o.* FROM partner_payouts o" + where + " ORDER BY created DESC", args)
    total = frozen = eligible = paid = reserved = 0
    for order in orders:
        net = max(0,order['cents'] - order['refunded'])
        commission = (net * order['rate'] + 5000) // 10000
        order.update(commission=commission, unlock=order['created'] + HOLDS[currency])
        total += commission
        if order['blocked'] or order['unlock'] > now:
            frozen += commission
        elif order['unlock'] < boundary:
            eligible += commission
        if partner:
            for key in ('payment', 'buyer', 'actor', 'partner'):
                del order[key]
    for item in payouts:
        if item['state'] == 'paid':
            paid += item['cents']
        if item['state'] in ('pending', 'processing'):
            reserved += item['cents']
        if partner:
            for key in ('actor', 'contact', 'partner', 'receipt'):
                del item[key]
    result = dict(currency=currency, orders=orders, payouts=payouts, total=total, frozen=frozen, paid=paid,
                  reserved=reserved, available=eligible-paid-reserved, mature=total-frozen-paid-reserved)
    if not partner:
        result['refunds'] = rows(db, """SELECT f.* FROM partner_refunds f JOIN partner_orders o USING(payment)
            WHERE o.currency=? ORDER BY f.created DESC""", (currency,))
    return result


def analytics(db, currency, code=None):
    # One row per source and declared country, unique buyers even on repeat orders.
    args = (currency,code,code)
    return rows(db, """WITH visits AS (
        SELECT source,country,count(*) clicks FROM partner_clicks
        WHERE currency=? AND (? IS NULL OR code=?) GROUP BY source,country
    ), registrations AS (
        SELECT t.source,t.country,count(DISTINCT t.buyer) signups,
          count(DISTINCT CASE WHEN o.cents>coalesce((SELECT sum(cents) FROM partner_refunds f
              WHERE f.payment=o.payment),0) THEN t.buyer END) buyers
        FROM partner_attribution t LEFT JOIN partner_orders o ON o.buyer=t.buyer AND o.currency=t.currency
        WHERE t.currency=? AND (? IS NULL OR t.code=?) GROUP BY t.source,t.country
    ), groups AS (SELECT source,country FROM visits UNION SELECT source,country FROM registrations)
    SELECT source,country,coalesce(clicks,0) visits,coalesce(signups,0) signups,coalesce(buyers,0) buyers
    FROM groups LEFT JOIN visits USING(source,country) LEFT JOIN registrations USING(source,country)
    ORDER BY buyers DESC,visits DESC""",args+args)


def dashboard(db, email, now, currency='CNY'):
    db.execute("INSERT OR IGNORE INTO affiliates VALUES (?,?)", (email, secrets.token_hex(8)))
    partner, code = db.execute("""SELECT id,code FROM account_profiles JOIN affiliates USING(email)
                                  WHERE email=?""", (email,)).fetchone()
    result = report(db, now, partner, currency)
    channels = analytics(db,currency,code)
    result.update(code=code, channels=channels, signups=sum(r['signups'] for r in channels),
                  visits=sum(r['visits'] for r in channels))
    return result


def withdraw(db, proof, data, now):
    row = db.execute("""SELECT p.id FROM sessions s JOIN account_profiles p USING(email)
                        WHERE s.token=? AND s.expires>?""", (proof, now)).fetchone()
    if not row:
        return 401, {"error": "请重新登录"}
    currency = data.get('currency','CNY')
    method = data.get('method','wechat')
    if currency == 'CNY' and method == 'wechat':
        contact = field(data, 'contact', '[a-zA-Z0-9_-]{5,32}')
    elif currency == 'USD' and method in ('paypal','wise'):
        contact = field(data,'contact',r'[^@\s]{1,64}@[^@\s]{1,180}\.[A-Za-z]{2,20}')
    else:
        raise ValueError()
    balance = report(db, now, row[0], currency)
    if balance['reserved'] or balance['available'] < 5000:
        return 409, {"error": "Pending request or balance below $50." if currency=='USD' else "已有申请或上月末可提现金额不足 50 元"}
    request = uuid.uuid4().hex
    db.execute("""INSERT INTO partner_payouts(id,partner,cents,contact,created,state,currency,method)
                  VALUES (?,?,?,?,?,'pending',?,?)""", (request,row[0],balance['available'],contact,now,currency,method))
    return 200, {"id": request}


def credit_hours(db, actor, user, hours, order, now, bonus):
    buyer, email = user['id'], user['email']
    access = user['access']
    # Existing calendar plans run to their original end before the meter resumes.
    deadline = access['expiresAt'] if 'trialRemaining' not in access and access['status'] == 'active' else None
    offer = db.execute("DELETE FROM interview_trial_offers WHERE email=? RETURNING email", (email,)).fetchone()
    extra = hours * 3600 + bonus * 60
    if offer and access['status'] == 'inactive' and not user['revision']:
        extra += account_access.trial_seconds(db, email)
    if 'trialRemaining' in access and access['status'] != 'active':
        db.execute("UPDATE interview_trials SET seconds=?,seen=NULL,session=NULL,run=NULL WHERE account_id=?",
                   (access['trialRemaining'], buyer))
    db.execute("""INSERT INTO interview_trials(account_id,seconds,paid) VALUES(?,?,1)
        ON CONFLICT(account_id) DO UPDATE SET seconds=seconds+excluded.seconds,paid=1""", (buyer, extra))
    db.execute("""INSERT INTO access_audit(request_id,actor_id,target_id,at,action,reason,
                     old_end,new_end,change_value,expected_revision) VALUES(?,?,?,?,'hours',?,?,?,?,?)""",
               (order, actor, buyer, now, f'充值 {hours} 小时，赠 {bonus} 分钟 · {order}', access['expiresAt'],
                deadline, hours, user['revision']))


def manage(db, actor, data, now, target_profile, adjust=None):
    action = data.get('action')
    currency = data.get('currency','CNY')
    if currency not in ('USD','CNY') or (currency == 'USD' and action in ('sale','refund')):
        raise ValueError()
    if action == 'sale':
        payment = field(data, 'payment')
        buyer = field(data, 'id', '[a-f0-9]{32}')
        hours, days, cents = data.get('hours'), data.get('days'), data.get('cents')
        if ('days' in data) == ('hours' in data):
            raise ValueError()
        units, prices = (days, DAY_PRICES) if 'days' in data else (hours, PRICES)
        if type(units) != int or units not in prices or type(cents) != int or cents != prices[units]:
            raise ValueError()
        if payment.startswith('txn_') or db.execute("SELECT 1 FROM partner_orders WHERE payment=?", (payment,)).fetchone():
            return 409, {"error": "该支付流水已入账，请勿重复开通"}
        if not days and currency_for(db,buyer) != 'CNY':
            return 409, {"error":"海外账号不能购买人民币小时包"}
        user = target_profile(db, buyer, now)
        if not user or type(data.get('revision')) != int or data['revision'] != user['revision']:
            return 409, {"error": "用户或余额已变更，请刷新后确认"}
        partner, source, country = attribution(db,buyer)
        first = not db.execute("SELECT 1 FROM partner_orders WHERE buyer=?", (buyer,)).fetchone()
        bonus = BONUS[hours] if hours and first and partner else 0
        order = str(uuid.uuid4())
        if days:
            if not adjust:
                raise ValueError()
            status, result = adjust(db, actor, dict(id=buyer, requestId=order, revision=user['revision'],
                action='extend', value=days, reason=f'微信核款 {days} 天 · {order}'), now)
            if status != 200:
                return status, result
        else:
            credit_hours(db, actor, user, hours, order, now, bonus)
        db.execute("""INSERT INTO partner_orders(payment,id,buyer,partner,days,cents,rate,created,actor,hours,bonus,source,country)
                      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                   (payment,order,buyer,partner,days or 0,cents,RATE_BPS if partner else 0,now,actor,hours,bonus,source,country))
        return 200, {"user": target_profile(db, buyer, now)}
    if action == 'refund':
        payment, receipt = field(data, 'payment'), field(data, 'receipt')
        cents = data.get('cents')
        row = db.execute("""SELECT cents-coalesce((SELECT sum(cents) FROM partner_refunds WHERE payment=?),0)
                            FROM partner_orders WHERE payment=? AND currency='CNY'""", (payment, payment)).fetchone()
        if not row or type(cents) != int or not 0 < cents <= row[0]:
            return 400, {"error": "退款超出可退余额"}
        if db.execute("""SELECT 1 FROM partner_payouts p JOIN partner_orders o ON o.partner=p.partner
                         WHERE o.payment=? AND p.currency=o.currency AND p.state='processing'""", (payment,)).fetchone():
            return 409, {"error": "该伙伴正在打款，请先核对处理结果"}
        if receipt.startswith(('adj_','reverse-')) or db.execute("SELECT 1 FROM partner_refunds WHERE receipt=?", (receipt,)).fetchone():
            return 409, {"error": "退款流水重复"}
        db.execute("INSERT INTO partner_refunds VALUES(?,?,?,?,?)", (receipt, payment, cents, now, actor))
        return 200, {"ok": True}
    if action not in ('claim', 'paid', 'rejected'):
        raise ValueError()
    request = field(data, 'id', '[a-f0-9]{32}')
    row = db.execute("SELECT partner,state,actor FROM partner_payouts WHERE id=? AND currency=?", (request,currency)).fetchone()
    if (not row or row[0] == actor or row[1] not in ('pending', 'processing')
            or (row[1] == 'processing' and row[2] != actor)
            or (action == 'paid' and row[1] != 'processing')
            or (action == 'claim' and row[1] != 'pending')):
        return 409, {"error": "申请已处理或不可审核本人申请"}
    receipt = reason = None
    if action == 'claim':
        if report(db, now, row[0], currency)['available'] < 0:
            return 409, {"error": "退款导致余额不足，请驳回后重新申请"}
        db.execute("UPDATE partner_payouts SET state='processing',actor=?,approved_at=?,updated=? WHERE id=?",
                   (actor, now, now, request))
        return 200, {"ok": True}
    if action == 'paid':
        if report(db,now,row[0],currency)['available'] < 0:
            return 409, {"error":"余额已变更，先核对退款"}
        receipt = field(data, 'receipt')
        if db.execute("SELECT 1 FROM partner_payouts WHERE receipt=?", (receipt,)).fetchone():
            return 409, {"error": "转账回执重复"}
    else:
        reason = field(data, 'reason', r'[^\r\n]{1,120}').strip()
        if not reason:
            raise ValueError()
    db.execute("""UPDATE partner_payouts SET state=?,receipt=?,reason=?,actor=?,updated=?,contact=''
                  WHERE id=?""", (action, receipt, reason, actor, now, request))
    return 200, {"ok": True}
