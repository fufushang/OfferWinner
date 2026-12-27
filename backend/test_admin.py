"""Account admin HTTP acceptance with an isolated database and fake providers."""
import base64
import io
import json
import os
import sqlite3
import tempfile
import threading
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import admin
import partners
import managed_ai
import server


OWNER = 'operations@example.invalid'
MEMBER = 'member@example.invalid'
PASSWORD = 'fixture-password-only'
SECRET = b'0123456789abcdefghij'


class AdminFlow(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(server, 'DB', Path(tmp) / 'accounts.sqlite3'))
        self.enterContext(patch.dict(os.environ, {
            'ACCOUNT_WEB_ROOT': str(Path(__file__).resolve().parents[1]),
            'ACCOUNT_PUBLIC_ORIGIN': '', 'MANAGED_DEEPSEEK_KEY': 'test-key', 'MANAGED_DEEPGRAM_KEY': 'test-key',
        }))
        server.initialize_database()
        self.httpd = self.enterContext(server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler))
        self.origin = 'http://127.0.0.1:' + str(self.httpd.server_port)
        worker = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.httpd.shutdown)
        self.member = self.call('/register', {'email': MEMBER, 'password': PASSWORD})[0]['token']
        self.call('/register', {'email': OWNER, 'password': PASSWORD})
        with closing(sqlite3.connect(server.DB)) as db, db:
            self.member_id = db.execute('SELECT id FROM account_profiles WHERE email=?', (MEMBER,)).fetchone()[0]
            db.execute('INSERT INTO admin_roles(account_id,secret) SELECT id,? FROM account_profiles WHERE email=?',
                       (SECRET, OWNER))
        self.cookie = self.login()

    def call(self, path, data=None, *, status=200, cookie=None, token=None, origin=None, raw=False, run=None):
        headers = {'Content-Type': 'application/json', 'Origin': origin or self.origin}
        if run is not None:
            headers['X-Interview-Run'] = run
        if cookie:
            headers['Cookie'] = cookie
        if token:
            headers['Authorization'] = 'Bearer ' + token
        request = Request(self.origin + path, data=json.dumps(data).encode() if data is not None else None, headers=headers)
        try:
            response = urlopen(request, timeout=6)
        except HTTPError as error:
            response = error
        with response:
            body = response.read()
            expected = status if isinstance(status, tuple) else (status,)
            self.assertIn(response.status, expected, body)
            return (body if raw else json.loads(body)), response.headers

    def login(self, email=OWNER):
        _, headers = self.call('/web-api/login', {'email': email, 'password': PASSWORD})
        return headers['Set-Cookie'].split(';', 1)[0]

    def admin_call(self, path, data=None, **kw):
        return self.call('/web-api/admin/' + path, data, cookie=self.cookie, **kw)[0]

    def verify(self):
        code = admin.totp(SECRET, int(time.time()) // 30)
        self.assertTrue(self.admin_call('session', {'code': code})['verified'])
        return code

    def test_upgrade_preserves_old_trial_and_allows_hour_balances(self):
        with closing(sqlite3.connect(':memory:')) as db:
            db.executescript("""
                CREATE TABLE users(email TEXT PRIMARY KEY);
                CREATE TABLE interview_trials(account_id TEXT PRIMARY KEY,
                    seconds INTEGER NOT NULL CHECK(seconds BETWEEN 0 AND 1800), seen INTEGER, session BLOB, run TEXT);
                INSERT INTO interview_trials VALUES('legacy',1423,101,X'01','original');
            """)
            for _ in range(2):
                server.account_access.initialize(db)
            self.assertEqual(db.execute('SELECT * FROM interview_trials').fetchone(),
                             ('legacy', 1423, 101, bytes([1]), 'original', 0))
            db.execute("UPDATE interview_trials SET seconds=seconds+36000,paid=1")
            self.assertEqual(db.execute('SELECT seconds FROM interview_trials').fetchone()[0], 37423)

    def test_domestic_meter_and_overseas_trial(self):
        self.verify()
        self.assertEqual(self.call('/account', token=self.member)[0]['access']['trialRemaining'], 1800)
        user = self.call('/register', dict(email='local@example.invalid', password=PASSWORD, market='cn'))[0]
        self.assertEqual(user['access']['trialRemaining'], 1200)
        token = user['token']
        run = uuid.uuid4().hex
        def tick(action):
            return self.call('/interview-' + action, {}, token=token, run=run)[0]['access']
        now = int(time.time())
        with patch('time.time', return_value=now):
            self.assertEqual(tick('start')['trialRemaining'], 1200)
        with patch('time.time', return_value=now + 9):
            self.assertEqual(tick('stop')['trialRemaining'], 1191)
        revision = self.admin_call('user?id=' + user['accountId'])['user']['revision']
        sale = dict(action='sale', payment='direct01', id=user['accountId'], hours=1, cents=2800, revision=revision)
        self.admin_call('partners', dict(sale, hours=3, cents=2900), status=400)
        self.admin_call('partners', dict(sale, cents=2799), status=400)
        credited = self.admin_call('partners', sale)['user']
        self.assertEqual(credited['access']['trialRemaining'], 4791)
        self.assertTrue(credited['access']['hourPack'])
        self.assertEqual(self.admin_call('partners')['orders'][0]['commission'], 0)
        with patch('time.time', return_value=now + 60):
            self.assertEqual(tick('start')['trialRemaining'], 4791)
        with patch('time.time', return_value=now + 70):
            self.assertEqual(tick('stop')['trialRemaining'], 4781)
        refill = dict(sale, payment='direct02', hours=10, cents=16800, revision=credited['revision'])
        self.assertEqual(self.admin_call('partners', refill)['user']['access']['trialRemaining'], 40781)
        server.initialize_database()
        self.assertEqual(self.call('/account', token=token)[0]['access']['trialRemaining'], 40781)

    def test_legacy_deadline_before_hour_pack(self):
        self.verify()
        with closing(sqlite3.connect(server.DB)) as db, db:
            db.execute("INSERT INTO domestic_accounts VALUES(?)",(self.member_id,))
        old = self.admin_call('access', self.adjustment(value=3))['user']
        sale = dict(action='sale', payment='direct03', id=self.member_id, hours=5, cents=9800, revision=old['revision'])
        result = self.admin_call('partners', sale)['user']
        self.assertEqual(result['access'], old['access'])
        with closing(sqlite3.connect(server.DB)) as db:
            state = server.account_access.access_for(db, MEMBER, old['access']['expiresAt'] + 1)
            self.assertEqual(state['trialRemaining'], 18000)

    def test_partner_repurchase_cutoff_and_direct_credit(self):
        self.verify()
        def wallet(token):
            return self.call('/affiliate', token=token)[0]
        def invite(token, email):
            return self.call('/register', dict(email=email, password=PASSWORD, market='cn', referral=wallet(token)['code']))[0]
        buyer = invite(self.member, 'second@example.invalid')
        third = invite(buyer['token'], 'third@example.invalid')
        sale = dict(action='sale', id=buyer['accountId'], hours=5, cents=9800, revision=0, payment='month01')
        revision = self.admin_call('partners', sale)['user']['revision']
        self.admin_call('partners', dict(sale, payment='month02', revision=revision))
        self.admin_call('partners', dict(sale, payment='month03', id=third['accountId']))
        self.assertEqual(wallet(self.member)['total'], 5880)
        self.assertEqual(sorted(o['bonus'] for o in wallet(self.member)['orders']), [0,30])
        self.assertEqual(self.call('/account',token=buyer['token'])[0]['access']['trialRemaining'], 39000)
        self.assertEqual(self.call('/affiliate-usd',token=self.member)[0]['total'],0)
        self.assertEqual(wallet(buyer['token'])['total'], 2940)
        now = 1800000000
        with closing(sqlite3.connect(server.DB)) as db, db:
            for delta, expected in ((0, 0), (-1, 5880)):
                db.execute('UPDATE partner_orders SET created=?', (partners.cutoff(now) - partners.HOLD + delta,))
                self.assertEqual(partners.report(db, now, self.member_id)['available'], expected)

    def test_calendar_commission_requires_manual_approval(self):
        self.verify()
        code = self.call('/affiliate', token=self.member)[0]['code']
        buyer = self.call('/register', dict(email='calendar@example.invalid', password=PASSWORD,
                                           market='cn', referral=code))[0]['accountId']
        for revision, (days, cents) in enumerate([(3,2900), (30,9900), (90,22900)]):
            sale = dict(action='sale', payment=f'calendar{days}', id=buyer, revision=revision,
                        days=days, cents=cents)
            self.admin_call('partners', dict(sale, hours=1), status=400)
            self.admin_call('partners', dict(sale, cents=cents+1), status=400)
            user = self.admin_call('partners', sale)['user']
            self.admin_call('partners', sale, status=409)
        self.assertAlmostEqual(user['access']['expiresAt'], time.time()+123*86400, delta=10)
        wallet = self.call('/affiliate', token=self.member)[0]
        self.assertEqual(wallet['frozen'], 10710)
        with closing(sqlite3.connect(server.DB)) as db, db:
            db.execute('UPDATE partner_orders SET created=created-60*86400')
        request = self.call('/affiliate-withdraw', dict(contact='test_wechat'), token=self.member)[0]
        self.assertNotIn('contact', self.admin_call('partners')['payouts'][0])
        claim = dict(request, action='claim')
        self.call('/web-api/admin/partners', claim, cookie=self.login(MEMBER), status=403)
        with closing(sqlite3.connect(server.DB)) as db:
            self.assertEqual(partners.manage(db, self.member_id, claim, int(time.time()), admin.target_profile)[0], 409)
        self.admin_call('partners', dict(request, action='paid', receipt='directpay'), status=409)
        self.admin_call('partners', claim)
        approved = self.admin_call('partners')['payouts'][0]
        self.assertTrue(approved['approved_at'])
        self.assertEqual(approved['contact'], 'test_wechat')
        self.admin_call('partners', dict(request, action='paid', receipt='calendar-transfer'))
        self.assertEqual(self.call('/affiliate', token=self.member)[0]['paid'], 10710)

    def test_partner_settlement(self):
        self.admin_call('partners', status=403)
        self.verify()
        def wallet():
            return self.call('/affiliate', token=self.member)[0]
        code = wallet()['code']
        visit = dict(code=code, visitor=str(uuid.uuid4()))
        for _ in range(2):
            self.call('/web-api/affiliate-visit', visit)
        self.assertEqual(wallet()['visits'], 1)
        buyer = self.call('/register', dict(email='friend@example.invalid', password=PASSWORD, market='cn', referral=code))[0]
        sale = dict(action='sale', payment='PAY123456', hours=10, cents=16800, id=buyer['accountId'], revision=0)
        self.admin_call('partners', dict(sale, cents=99999), status=400)
        self.admin_call('partners', sale)
        self.admin_call('partners', sale, status=409)
        self.assertEqual(wallet()['frozen'], 5040)
        self.assertNotIn('payment', wallet()['orders'][0])
        def withdraw(status=200):
            return self.call('/affiliate-withdraw', dict(contact='test_wechat'), token=self.member, status=status)[0]
        withdraw(409)
        with closing(sqlite3.connect(server.DB)) as db, db:
            db.execute('UPDATE partner_orders SET created=created-60*86400')
        first = withdraw()
        withdraw(409)
        refund = dict(action='refund', payment=sale['payment'], cents=100, receipt='refund001')
        self.admin_call('partners', refund)
        self.admin_call('partners', refund, status=409)
        self.admin_call('partners', dict(first, action='claim'), status=409)
        self.admin_call('partners', dict(first, action='rejected', reason='金额变动'))
        self.assertEqual(wallet()['available'], 5010)
        paid = dict(withdraw(), action='paid', receipt='transfer2')
        self.admin_call('partners', paid, status=409)
        claim = dict(paid, action='claim')
        self.admin_call('partners', claim)
        self.admin_call('partners', claim, status=409)
        self.admin_call('partners', dict(refund, receipt='refund002'), status=409)
        self.admin_call('partners', paid)
        self.admin_call('partners', paid, status=409)
        self.assertEqual(wallet()['paid'], 5010)
        self.admin_call('partners', dict(refund, receipt='refund002', cents=16700))
        self.assertEqual(wallet()['available'], -5010)
        self.assertEqual(wallet()['total'], 0)

    def params(self, path, **params):
        return path + '?' + urlencode(params)

    def adjustment(self, revision=0, action='extend', value=7):
        return {'id': self.member_id, 'requestId': str(uuid.uuid4()), 'revision': revision,
                'action': action, 'value': value, 'reason': '试用授权'}

    def test_password_admin_requires_fresh_web_login(self):
        old = self.login(MEMBER)
        with closing(sqlite3.connect(server.DB)) as db, db:
            with self.assertRaises(ValueError):
                admin.grant_password(db, OWNER)
            admin.grant_password(db, MEMBER)
            self.assertTrue(admin.is_admin(db, MEMBER, False))
        self.call('/web-api/admin/users', cookie=old, status=401)
        self.admin_call('users', status=403)
        self.cookie = self.login(MEMBER)
        self.assertTrue(self.admin_call('session')['verified'])
        self.admin_call('users')
        with closing(sqlite3.connect(server.DB)) as db, db:
            db.execute('UPDATE admin_verifications SET expires=0')
        self.admin_call('users', status=401)
        self.cookie = self.login(MEMBER)
        with closing(sqlite3.connect(server.DB)) as db, db:
            admin.enroll(db, MEMBER)
        self.admin_call('users', status=403)

    def test_ticket_pages_and_legacy_records(self):
        self.verify()
        with closing(sqlite3.connect(server.DB)) as db, db:
            db.executemany("INSERT INTO tickets VALUES(?,?,?)",
                           [('test%02d' % i, MEMBER, 'example') for i in range(27)])
            db.execute("DELETE FROM ticket_times WHERE id='test00'")
        first = self.admin_call('tickets')
        second = self.admin_call('tickets?page=2')
        self.assertEqual(first['counts']['open'], 27)
        self.assertEqual(len(first['items']), 25)
        self.assertEqual(len(second['items']), 2)
        self.assertIsNone(second['items'][-1]['updated'])
        self.assertIsNone(self.admin_call('ticket?id=test00')['created'])
        self.assertEqual(self.admin_call('tickets?summary=1'), {'counts': first['counts']})
        self.admin_call('ticket?id=missing', status=404)

    def test_ticket_inbox(self):
        key = self.call('/support-ticket', {'message': '付款核对'}, token=self.member)[0]['id']
        other = self.call('/web-api/support-ticket', {'message': 'other'}, cookie=self.cookie)[0]['id']
        query = 'ticket?id=' + key
        member = self.login(MEMBER)
        for route in ('tickets', query):
            self.admin_call(route, status=403)
            self.call('/web-api/admin/' + route, cookie=member, status=403)
        self.verify()
        self.assertEqual(self.admin_call('tickets')['counts']['open'], 2)
        result = self.admin_call('tickets?q=MEMBER&status=open')
        self.assertEqual([t['id'] for t in result['items']], [key])
        self.assertTrue(result['items'][0]['updated'])
        self.assertEqual(self.admin_call('tickets?q=' + other)['items'][0]['id'], other)
        self.assertEqual(self.admin_call(query)['account'], self.member_id)
        data = dict(id=key, revision=0, status='in_progress', message='', requestId=str(uuid.uuid4()))
        self.call('/web-api/admin/ticket', data, cookie=member, status=403)
        self.admin_call('ticket', dict(data,status='invalid'), status=400)
        self.admin_call('ticket', data)
        self.admin_call('ticket', data)
        detail = self.admin_call(query)
        self.assertEqual(len(detail['events']), 1)
        self.admin_call('ticket', dict(data,requestId=str(uuid.uuid4())), status=409)
        data.update(revision=detail['revision'], status='resolved', message='已处理', requestId=str(uuid.uuid4()))
        self.admin_call('ticket', data)
        self.admin_call('ticket', data)
        tickets = self.call('/support', token=self.member)[0]['tickets']
        self.assertEqual([t['id'] for t in tickets], [key])
        self.assertEqual(tickets[0]['status'], 'resolved')
        self.assertEqual(tickets[0]['events'][-1]['message'], '已处理')
        self.call('/support-reply', dict(id=key,message='追问',requestId=str(uuid.uuid4())), token=self.member)
        self.assertEqual(self.admin_call(query)['status'], 'open')
        self.assertEqual(self.admin_call('tickets')['items'][0]['id'], key)

    def test_first_interview_grants_one_metered_trial_then_requires_active_access(self):
        self.call('/interview-start', {}, status=401)
        self.assertEqual(self.call('/interview-status', token=self.member)[0]['access']['status'], 'inactive')
        self.call('/interview-start', {}, token=self.member, status=426)
        run = uuid.uuid4().hex
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.call('/interview-start', {}, token=self.member, run=run)[0], range(2)))
        first = min(results, key=lambda result: result['now'])
        deadline = first['access']['expiresAt']
        self.assertEqual(deadline - first['now'], 1800)
        self.assertTrue(all(item['trial'] and item['access']['expiresAt'] == deadline for item in results))
        with closing(sqlite3.connect(server.DB)) as db, db:
            for at in range(first['now'] + 10, deadline, 10):
                server.account_access.update_trial(db, MEMBER, at, server.fingerprint(self.member), run, 'heartbeat')
        with patch('time.time', return_value=deadline):
            for path, data in [('/interview-status', None), ('/interview-start', {})]:
                state = self.call(path, data, token=self.member)[0]
                self.assertEqual(state['access'], {'status': 'expired', 'expiresAt': deadline, 'trialRemaining': 0})
            self.call('/managed/voice-ticket', {}, token=self.member, status=403)
        with closing(sqlite3.connect(server.DB)) as db:
            revision, count = db.execute("SELECT max(id),count(*) FROM access_audit WHERE target_id=?", (self.member_id,)).fetchone()
        self.assertEqual(count, 1)
        with patch('time.time', return_value=deadline):
            self.verify()
            self.admin_call('access', self.adjustment(revision=revision, value=7))
            resumed = self.call('/interview-start', {}, token=self.member)[0]
        self.assertFalse(resumed['trial'])
        self.assertEqual(resumed['access']['expiresAt'], deadline + 7 * 86400)

    def test_trial_offer_migration_only_enrolls_new_registrations(self):
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute('CREATE TABLE users(email TEXT PRIMARY KEY)')
            db.execute('INSERT INTO users VALUES (?)', (OWNER,))
            server.account_access.initialize(db)
            db.execute('INSERT INTO users VALUES (?)', (MEMBER,))
            server.account_access.initialize(db)
            now = int(time.time())
            self.assertEqual(server.account_access.start_interview(db, OWNER, now, b's', 'a')['access']['status'], 'inactive')
            self.assertEqual(server.account_access.start_interview(db, MEMBER, now, b's', 'a')['access']['expiresAt'], now + 1800)

    def test_pause_resume_stale_messages_and_disconnect(self):
        other = self.call('/login', {'email':MEMBER, 'password':PASSWORD})[0]['token']
        first, second = uuid.uuid4().hex, uuid.uuid4().hex
        now = int(time.time())
        def tick(offset, action, run=first, token=None, status=200):
            with patch('time.time', return_value=now + offset):
                return self.call('/interview-' + action, {}, token=token or self.member, run=run, status=status)[0]
        tick(0, 'start', 'bad', status=400)
        tick(0, 'start')
        tick(1, 'start', second, other, 409)
        self.call('/managed/voice-ticket', {}, token=other, status=403)
        self.assertEqual(tick(8,'heartbeat')['access']['trialRemaining'],1792)
        self.assertEqual(tick(12,'stop')['access']['trialRemaining'],1788)
        self.call('/managed/voice-ticket', {}, token=self.member, status=403)
        server.initialize_database()
        self.assertEqual(tick(7200,'start',second,other)['access']['trialRemaining'],1788)
        tick(7201,'stop')
        tick(7202,'heartbeat',status=409)
        self.assertEqual(tick(7205,'heartbeat',second,other)['access']['trialRemaining'],1783)
        tick(7250,'heartbeat',second,other,409)
        state = tick(86400,'start')
        self.assertEqual(state['access']['trialRemaining'],1768)
        with patch('time.time', return_value=now + 86404):
            self.call('/logout', {}, token=self.member)
        self.assertEqual(tick(86460,'start',second,other)['access']['trialRemaining'],1764)

    def test_legacy_trial_only_preserves_unexpired_balance_once(self):
        now = int(time.time())
        with closing(sqlite3.connect(server.DB)) as db, db:
            for i, (email, delta) in enumerate(((MEMBER, 420), (OWNER, -10))):
                db.execute('DELETE FROM interview_trial_offers WHERE email=?', (email,))
                db.execute("""INSERT INTO access_audit(request_id,actor_id,target_id,at,action,reason,new_end,expected_revision)
                              SELECT ?,id,id,?,'trial','legacy',?,0 FROM account_profiles WHERE email=?""",
                           (str(i), now+delta-1800, now+delta, email))
            server.account_access.initialize(db)
            access = server.account_access.access_for(db, MEMBER, now + 7200)
            self.assertEqual(access['status'], 'inactive')
            self.assertTrue(415 <= access['trialRemaining'] <= 420)
            self.assertEqual(server.account_access.access_for(db, OWNER, now)['status'], 'expired')
            server.account_access.initialize(db)
            self.assertEqual(server.account_access.access_for(db, MEMBER, now+86400),access)
            server.account_access.delete_profile(db, MEMBER)
            self.assertFalse(db.execute('SELECT 1 FROM interview_trials').fetchone())

    def test_admin_role_same_origin_and_second_factor_are_required(self):
        self.assertEqual(self.admin_call('session'), {'verified': False})
        self.admin_call('users', status=403)
        self.call('/web-api/admin/users', status=401, token=self.member)
        self.call('/web-api/admin/users', status=403, cookie=self.login(MEMBER))
        self.call('/admin/users', status=404, token=self.member)
        self.call('/web-api/admin/session', {'code': '000000'}, cookie=self.cookie,
                  origin='https://elsewhere.invalid', status=403, raw=True)
        page, headers = self.call('/admin', cookie=self.cookie, raw=True)
        self.assertIn('管理员二次验证'.encode(), page)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        login, _ = self.call('/login?next=/admin', raw=True)
        self.assertIn(b'data-return-path="/admin"', login)
        code = self.verify()
        another = self.login()
        self.call('/web-api/admin/session', {'code': code}, cookie=another, status=401)
        self.call('/web-api/admin/users', cookie=another, status=403)
        with closing(sqlite3.connect(server.DB)) as db, db:
            admin.enroll(db, OWNER)
        self.admin_call('users', status=403)

    def test_model_switch_checks_upstream_and_routes_next_answer(self):
        self.admin_call('model', {'model': 'gpt-6.2-astra'}, status=403)
        self.verify()
        with patch.dict(os.environ, {'MANAGED_ANSWER_PROVIDER': 'quanzil', 'MANAGED_QUANZIL_MODEL': 'gpt-5.4',
                                     'MANAGED_QUANZIL_KEY': 'test-relay'}):
            self.assertEqual(self.admin_call('model')['model'], 'gpt-5.4')
            self.admin_call('model', {'model': 'unknown'}, status=400)
            self.admin_call('access', self.adjustment())
            body = {'messages': [{'role': 'system', 'content': 'fixture'}, {'role': 'user', 'content': 'hello'}],
                    'max_tokens': 64}
            for model, host in [('gpt-6.3-astra', 'quanzil.com'), ('gpt-6.2-astra', 'quanzil.com'), ('gpt-6.2-sol', 'quanzil.com'),
                                ('deepseek-v4-pro', 'api.deepseek.com'), ('deepseek-flash', 'api.deepseek.com')]:
                def stream(*args, **kwargs):
                    response = io.BytesIO(b'data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n')
                    response.headers = Message()
                    response.headers['Content-Type'] = 'text/event-stream'
                    return response
                with patch.object(managed_ai, 'open_provider', side_effect=stream) as upstream:
                    self.assertEqual(self.admin_call('model', {'model': model}), {'model': model})
                    self.assertEqual(self.admin_call('model')['model'], model)
                    self.call('/managed/deepseek', body, token=self.member, raw=True)
                    self.assertEqual(upstream.call_count, 2)
                    for call in upstream.call_args_list:
                        self.assertEqual(call.args[0].host, host)
                        payload = json.loads(call.args[0].data)
                        self.assertEqual(payload['model'], model)
                        if host == 'quanzil.com':
                            expected = 'low' if model in ('gpt-6.3-astra', 'gpt-6.2-sol') else 'none'
                            self.assertEqual(payload['reasoning_effort'], expected)
            with patch.object(managed_ai, 'open_provider', side_effect=OSError()):
                self.admin_call('model', {'model': 'gpt-6.2-astra'}, status=502)
            self.assertEqual(self.admin_call('model')['model'], 'deepseek-flash')

    def test_enrollment_requires_current_authenticator_code(self):
        key = base64.b32encode(SECRET).decode()
        with closing(sqlite3.connect(server.DB)) as db, db:
            with self.assertRaises(ValueError):
                admin.enroll(db, OWNER, key, 'incorrect')
            code = admin.totp(SECRET, int(time.time()) // 30)
            admin.enroll(db, OWNER, key, code)
        self.admin_call('session', {'code': code}, status=401)

    def test_local_administrator_requires_a_web_session_and_loopback_origin(self):
        with closing(sqlite3.connect(server.DB)) as db, db:
            admin.grant_local(db, MEMBER)
        cookie = self.login(MEMBER)
        self.call('/web-api/admin/users', token=self.member, status=401)
        self.assertEqual(self.call('/web-api/admin/session', cookie=cookie)[0], {'verified': True})
        self.assertTrue(self.call('/web-api/account', cookie=cookie)[0]['admin'])
        self.assertTrue(self.call('/web-api/admin/users', cookie=cookie)[0]['items'])
        self.call('/web-api/admin/access', {}, cookie=cookie, origin='https://elsewhere.invalid',
                  status=403, raw=True)
        with patch.dict(os.environ, {'ACCOUNT_PUBLIC_ORIGIN': self.origin.replace('http:', 'https:', 1)}):
            self.call('/web-api/admin/users', cookie='__Host-' + cookie, status=403)
            self.assertFalse(self.call('/web-api/account', cookie='__Host-' + cookie)[0]['admin'])
        with closing(sqlite3.connect(server.DB)) as db, db:
            admin.enroll(db, MEMBER)
        self.call('/web-api/admin/users', cookie=cookie, status=403)

    def test_repeated_invalid_codes_are_throttled(self):
        for _ in range(5):
            self.admin_call('session', {'code': 'invalid'}, status=401)
        self.admin_call('session', {'code': admin.totp(SECRET, int(time.time()) // 30)}, status=429)

    def test_extend_custom_set_end_audit_and_shared_access(self):
        self.verify()
        found = self.admin_call(self.params('users', q=MEMBER.upper(), status='inactive'))['items']
        self.assertEqual([item['id'] for item in found], [self.member_id])
        self.assertIsNotNone(found[0]['createdAt'])
        first = self.adjustment()
        opened = self.admin_call('access', first)['user']
        base = opened['access']['expiresAt']
        self.assertAlmostEqual(base, int(time.time()) + 7 * 86400, delta=3)
        self.assertEqual(self.admin_call('access', first)['user'], opened)
        self.admin_call('access', {**first, 'value': 30}, status=409)
        monthly = self.admin_call('access', self.adjustment(opened['revision'], value=30))['user']
        self.assertEqual(monthly['access']['expiresAt'], base + 30 * 86400)
        custom = self.admin_call('access', self.adjustment(monthly['revision'], value=2))['user']
        self.assertEqual(custom['access']['expiresAt'], base + 32 * 86400)
        fixed_at = int(time.time()) + 86400
        fixed = self.admin_call('access', self.adjustment(custom['revision'], 'set', fixed_at))['user']
        self.assertEqual(fixed['access']['expiresAt'], fixed_at)
        self.assertEqual(len(self.admin_call(self.params('users', status='expiring'))['items']), 1)
        desktop, _ = self.call('/account', token=self.member)
        website, _ = self.call('/web-api/account', cookie=self.login(MEMBER))
        self.assertEqual(desktop['access'], website['access'])
        self.assertEqual(website['access'], fixed['access'])
        ended = self.admin_call('access', self.adjustment(fixed['revision'], 'end', None))['user']
        self.assertEqual(ended['access']['status'], 'expired')
        restarted = self.admin_call('access', self.adjustment(ended['revision']))['user']
        self.assertAlmostEqual(restarted['access']['expiresAt'], int(time.time()) + 7 * 86400, delta=3)
        entries = self.admin_call(self.params('audit', target=MEMBER, actor=OWNER))['items']
        self.assertEqual([row['action'] for row in entries], ['extend', 'end', 'set', 'extend', 'extend', 'extend'])
        self.assertEqual(entries[1]['oldEnd'], fixed_at)
        self.assertEqual(entries[-1]['reason'], first['reason'])

    def test_concurrent_adjustments_require_review_of_new_state(self):
        self.verify()
        pending = [self.adjustment(value=7), self.adjustment(value=30)]

        def adjust(data):
            result = self.admin_call('access', data, status=(200, 409))
            return 'saved' if 'user' in result else 'conflict'

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(adjust, pending), ['saved', 'conflict'])
        entries = self.admin_call(self.params('audit', target=self.member_id))['items']
        self.assertEqual(len(entries), 1)

    def test_deployment_grant_has_a_distinct_audit_actor(self):
        with closing(sqlite3.connect(server.DB)) as db, db:
            status, _ = admin.adjust(db, admin.DEPLOYMENT_ACTOR, self.adjustment(value=30), int(time.time()))
            self.assertEqual(status, 200)
        self.verify()
        entries = self.admin_call(self.params('audit', actor=admin.DEPLOYMENT_ACTOR))['items']
        self.assertEqual([row['actor'] for row in entries], [admin.DEPLOYMENT_ACTOR])
        self.assertEqual(entries[0]['target'], MEMBER)

    def test_managed_services_enforce_access_and_record_content_free_usage(self):
        body = {'messages': [{'role': 'system', 'content': 'private document'},
                             {'role': 'user', 'content': 'private question'}], 'max_tokens': 100}
        self.call('/managed/deepseek', body, token=self.member, status=403)
        demo, _ = self.call('/demo-checkout', {'plan': 'lifetime', 'requestId': str(uuid.uuid4())}, token=self.member)
        self.call('/demo-confirm', {'order': demo['order']}, token=self.member)
        self.call('/managed/voice-ticket', {}, token=self.member, status=403)
        self.verify()
        opened = self.admin_call('access', self.adjustment())['user']
        fixture = io.BytesIO(b'data: {"private":"provider answer"}\n\ndata: [DONE]\n')
        fixture.headers = Message()
        fixture.headers['Content-Type'] = 'text/event-stream'
        with patch.object(managed_ai, 'open_provider', return_value=fixture):
            self.call('/managed/deepseek', body, token=self.member, raw=True)
        with patch.object(managed_ai, 'send_answer', side_effect=managed_ai.ServiceError(502, 'Unavailable')):
            self.call('/managed/deepseek', body, token=self.member, status=502)
        self.call('/managed/voice-ticket', {}, token=self.member)
        usage = self.admin_call(self.params('usage', id=self.member_id))
        self.assertEqual([row['result'] for row in usage['items']], ['failed', 'succeeded'])
        self.assertEqual(sum(row['count'] for row in usage['summary']), 2)
        self.assertNotIn('private', json.dumps(usage))
        self.assertGreater(usage['collectedSince'], 0)
        self.admin_call('access', self.adjustment(opened['revision'], 'end', None))
        self.call('/managed/voice-ticket', {}, token=self.member, status=403)
        self.call('/managed/deepseek', body, token=self.member, status=403)
        self.call('/delete-account', {'password': PASSWORD}, token=self.member)
        self.call('/register', {'email': MEMBER, 'password': PASSWORD})
        audit = self.admin_call(self.params('audit', target=self.member_id))['items']
        self.assertTrue(all(row['target'] is None for row in audit))
        self.assertEqual(self.admin_call(self.params('users', q=MEMBER))['items'][0]['access']['status'], 'inactive')
        with closing(sqlite3.connect(server.DB)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM service_usage').fetchone()[0], 0)


if __name__ == '__main__':
    unittest.main()
