import os
import sqlite3
import tempfile
import threading
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor, Request
import json

import server
import channels
import traffic
import admin
import paddle_checkout


class ChannelTests(unittest.TestCase):
    def setUp(self):
        root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(server,'DB',root/'accounts.sqlite3'))
        self.enterContext(patch.dict(os.environ,{'ACCOUNT_WEB_ROOT':str(Path(__file__).resolve().parents[1]),
                                                'ACCOUNT_PUBLIC_ORIGIN':''}))
        server.initialize_database()
        self.db=self.enterContext(closing(sqlite3.connect(server.DB)))
        self.now=int(time.time())
        self.headers={'User-Agent':'Mozilla/5.0','Accept':'text/html'}
        self.db.execute("UPDATE channel_start SET at=?",(self.now-120*86400,))
        self.db.commit()

    def visit(self,target='/en',when=None,**headers):
        with self.db:
            c=channels.visit(self.db,{**self.headers,**headers},'https://offerwinner.com',target,b'',when or self.now)
            if c:
                self.headers['Cookie']=c.split(';')[0]

    def test_referrer_campaign_grouping_exclusions_and_time_limits(self):
        for args in [{'User-Agent':'LinkedInBot/1.0'},{'DNT':'1'},{'Sec-GPC':'1'},
                     {'Purpose':'prefetch'},{'Sec-Fetch-Dest':'image'},{'Accept':'application/json'}]:
            self.visit(**args)
        self.assertEqual(channels.report(self.db,{},self.now)['rows'],[])
        stamp=((self.now+28800)//86400-1)*86400-28800+10000
        self.visit(when=stamp,Referer='https://www.linkedin.com/feed/?private=yes')
        self.visit('/en/affiliate',stamp+10)
        self.visit('/en?utm_source=tiktok&utm_campaign=Spring_1',stamp+12)
        self.visit('/en',stamp+1900)
        rows=channels.report(self.db,{'by':'campaign'},self.now)['rows']
        self.assertEqual(sorted((x['source'],x['campaign'],x['visits'],x['views']) for x in rows),
                         [('direct','',1,1),('linkedin','',1,2),('tiktok','spring_1',1,1)])
        self.assertEqual(channels.report(self.db,{'days':'1'},self.now)['rows'],[])
        self.assertEqual(channels.classify({},'https://linkedin.com.example.org/')[0],'other')
        self.assertEqual(channels.classify({'utm_source':['yt'],'utm_campaign':['bad@example.org']},''),('youtube',''))
        self.assertEqual(channels.classify({},'https://www.google.com/search?q=abc')[0],'google')
        self.assertEqual(channels.classify({},'https://lnkd.in/abc')[0],'linkedin')
        self.assertEqual(channels.classify({},'https://www.bing.com/search')[0],'bing')
        self.assertRaises(ValueError,channels.report,self.db,{'days':'9999'},self.now)

    def test_payments_are_distinct_by_account_and_do_not_duplicate_usd_commissions(self):
        db=self.db
        paddle_checkout.Checkout(live=True).initialize(db)
        db.execute("INSERT INTO users VALUES('buyer@example.invalid',X'01',X'02')")
        buyer=db.execute('SELECT id FROM account_profiles').fetchone()[0]
        db.execute("INSERT INTO channel_origin VALUES(?,'youtube','v1',NULL,?)",(buyer,self.now))
        for n in range(2):
            txn='txn_'+str(n)
            db.execute("""INSERT INTO paddle_live_orders(txn,owner,plan,price,cents,nonce,created,next_check,state)
                VALUES(?,?,'pass2h','fixture',1999,?,?,0,'active')""",(txn,buyer,str(n),self.now))
            db.execute("""INSERT INTO access_audit(request_id,actor_id,target_id,at,action,reason,expected_revision)
                VALUES(?,'paddle-live',?,?,'hours','fixture',0)""",('paddle:'+txn,buyer,self.now))
        for ref,money,cents in [('txn_0','USD',1999),('manual','CNY',9900),('sandbox','USD',9900)]:
            db.execute('INSERT INTO partner_orders(payment,id,buyer,cents,currency,created) VALUES(?,?,?,?,?,?)',
                       (ref,ref,buyer,cents,money,self.now))
        db.execute("INSERT INTO partner_refunds VALUES('adj1','txn_0',500,?,'fixture')",(self.now,))
        db.execute("INSERT INTO partner_refunds VALUES('adj2','manual',100,?,'fixture')",(self.now,))
        row=channels.report(db,{},self.now+1)['rows'][0]
        self.assertEqual((row['buyers'],row['USD'],row['CNY']),(1,3498,9800))
        for ref,cents in [('txn_0',1499),('txn_1',1999),('manual',9800)]:
            db.execute("INSERT INTO partner_refunds VALUES(?,?,?,?,'fixture')",('refund'+ref,ref,cents,self.now))
        self.assertEqual(channels.report(db,{},self.now+1)['rows'][0]['buyers'],0)
        channels.set_test(db,{'id':buyer,'excluded':True},'admin',self.now)
        self.assertEqual(channels.report(db,{},self.now+1)['rows'],[])
        channels.set_test(db,{'id':buyer,'excluded':False},'admin',self.now)
        self.assertEqual(channels.report(db,{},self.now+1)['rows'][0]['signups'],1)

    def test_real_browser_registration_affiliate_credit_and_test_exclusion(self):
        http=self.enterContext(server.ThreadingHTTPServer(('127.0.0.1',0),server.Handler))
        threading.Thread(target=http.serve_forever,daemon=True).start()
        self.addCleanup(http.shutdown)
        base='http://127.0.0.1:'+str(http.server_port)
        def client():
            opener=build_opener(HTTPCookieProcessor(CookieJar()))
            def request(path,data=None):
                req=Request(base+path,headers={**self.headers,'Origin':base,'Content-Type':'application/json'},
                            data=json.dumps(data).encode() if data is not None else None)
                with opener.open(req,timeout=5) as r:
                    if path.startswith('/web-api/'):
                        return json.load(r)
            return request
        for who,test in [('real',''),('qa','&ow_test=1'),('owner','')]:
            visit=client()
            visit('/en/affiliate?utm_source=linkedin&utm_campaign=post1'+test)
            visit('/login?next=/en/affiliate')
            creds={'email':who+'@example.invalid','password':'demo-password-123','market':'intl'}
            account=visit('/web-api/register',creds)
            if who=='owner':
                with self.db:
                    admin.grant_local(self.db,creds['email'])
                self.assertTrue(visit('/web-api/admin/session')['verified'])
                visit('/en?utm_source=reddit')
                staff=visit
            else:
                from urllib.error import HTTPError
                with self.assertRaises(HTTPError) as denied:
                    visit('/web-api/admin/channels')
                self.assertEqual(denied.exception.code,403)
                denied.exception.close()
                visit('/web-api/affiliate-usd')
                visit('/web-api/affiliate-usd')
                if who=='real':
                    real=account['accountId']
        rows=staff('/web-api/admin/channels?days=7&by=campaign')['rows']
        self.assertEqual(rows,[dict(source='linkedin',campaign='post1',visits=1,views=2,uv=1,downloads=0,standard=0,fast=0,verified=0,signups=1,partners=1,buyers=0,USD=0,CNY=0)])
        staff('/web-api/admin/channels',dict(id=real,excluded=True))
        self.assertEqual(staff('/web-api/admin/channels')['rows'],[])
        staff('/web-api/admin/channels',dict(id=real,excluded=False))
        self.assertEqual(staff('/web-api/admin/channels')['rows'][0]['visits'],1)

    def test_legacy_burst_and_rolling_window_keep_original_counts(self):
        start=((self.now+28800)//86400-1)*86400-28800+3600
        with self.db:
            self.db.execute("INSERT INTO channel_sessions(visitor,source,campaign,started,touched,views) VALUES('old','direct','',?,?,62)",(start,start+33))
        self.visit('/en',start)
        for i in range(20):
            self.visit('/en/questions',start+120+i)
        self.visit('/en',start+600)
        report=lambda mode: channels.report(self.db,{'mode':mode},self.now)['traffic']
        self.assertEqual(report('bot')['groups']['Burst']['visits'],2)
        self.assertEqual(report('all')['totals']['views'],84)
        self.assertEqual(report('human')['totals']['views'],0)
        self.assertEqual(report('bot')['pages'][0]['views'],20)
        self.assertEqual(self.db.execute('select sum(views) from channel_sessions').fetchone()[0],84)
        with self.db:
            self.db.execute('DELETE FROM channel_sessions')
        self.assertEqual(self.db.execute('select count(*) from traffic_pages').fetchone()[0],0)
        self.assertRaises(ValueError,channels.report,self.db,{'mode':'invalid'},self.now)

    def test_crawl_monitor(self):
        from types import SimpleNamespace
        for ua,kind in [('Baiduspider-render/2.0','Baiduspider'),('Sogou web spider/4.0','Sogou'),
                        ('360Spider','360Spider'),('YisouSpider','Shenma'),('YandexBot','Yandex'),
                        ('Applebot','Applebot'),('DuckDuckBot','DuckDuckGo'),('PetalBot','PetalBot'),
                        ('Yahoo! Slurp','Yahoo'),('Yeti/1.1','Naver')]:
            self.assertEqual(traffic.agent_kind(ua),kind)
        handler=SimpleNamespace(headers={'User-Agent':'Googlebot'},path='/overview?secret=x')
        noon=(self.now+28800)//86400*86400+14400
        for delta,status in [(-86400,404),(0,200),(1,200),(2,302)]:
            traffic.record_crawl(handler,server.DB,status,noon+delta)
        handler.path='/admin'
        traffic.record_crawl(handler,server.DB,200,self.now)
        data=channels.report(self.db,{'days':'1'},noon+2)['traffic']['crawls']
        self.assertEqual(data['engines']['Googlebot']['hits'],3)
        self.assertEqual(data['engines']['Googlebot']['ok'],2)
        self.assertEqual({r['path'] for r in data['rows']},{'/overview'})
        self.assertEqual(len(data['rows']),2)

    def test_crawl_files_via_http(self):
        with server.ThreadingHTTPServer(('127.0.0.1',0),server.Handler) as http:
            threading.Thread(target=http.serve_forever,daemon=True).start()
            try:
                for path in ['/sitemap.xml','/robots.txt']:
                    url='http://127.0.0.1:'+str(http.server_port)+path
                    with build_opener().open(Request(url,headers={'User-Agent':'Baiduspider/2.0'})) as response:
                        self.assertEqual(response.status,200)
                        response.read()
            finally:
                http.shutdown()
        item=channels.report(self.db,{},int(time.time()))['traffic']['crawls']['engines']['Baiduspider']
        self.assertEqual((item['robots'],item['sitemap'],item['confirmed']),(1,1,0))

    def test_bytespider_is_separate_from_ai_and_baidu(self):
        from types import SimpleNamespace
        ua='Mozilla/5.0 (compatible; Bytespider; https://zhanzhang.toutiao.com/)'
        self.visit('/overview', **{'User-Agent':ua})
        self.visit('/overview', **{'User-Agent':'GPTBot'})
        handler=SimpleNamespace(headers={'User-Agent':ua},client_address=('8.8.8.8',0))
        with patch('traffic.threading.Thread') as thread, patch('traffic.crawler_dns',return_value=True) as dns:
            for path in ['/overview','/sitemap.xml','/robots.txt']:
                handler.path=path
                traffic.record_crawl(handler,server.DB,200,self.now)
                thread.call_args.kwargs['target'](*thread.call_args.kwargs['args'])
            dns.assert_called_with('Bytespider','8.8.8.8')
        data=channels.report(self.db,{},self.now)['traffic']
        self.assertEqual(data['groups']['AI']['views'],1)
        self.assertEqual(data['groups']['Bytespider']['views'],1)
        engines=data['crawls']['engines']
        self.assertEqual(engines['Baiduspider']['hits'],0)
        item=engines['Bytespider']
        self.assertEqual((item['hits'],item['confirmed'],item['robots'],item['sitemap']),(3,3,1,1))

    def test_crawler_dns_requires_both_directions(self):
        with patch('socket.gethostbyaddr',return_value=('bot.baidu.com',[],[])) as reverse, \
             patch('socket.getaddrinfo',return_value=[(0,0,0,'',('8.8.8.8',0))]):
            self.assertTrue(traffic.crawler_dns('Baiduspider','8.8.8.8'))
            self.assertFalse(traffic.crawler_dns('Baiduspider','8.8.4.4'))
            self.assertFalse(traffic.crawler_dns('Bytespider','8.8.8.8'))
            reverse.return_value=('fakebaidu.com',[],[])
            self.assertFalse(traffic.crawler_dns('Baiduspider','8.8.8.8'))
            reverse.return_value=('bytespider.crawl.bytedance.com.',[],[])
            self.assertTrue(traffic.crawler_dns('Bytespider','8.8.8.8'))
            self.assertFalse(traffic.crawler_dns('Bytespider','8.8.4.4'))
            reverse.return_value=('fakebytedance.com',[],[])
            self.assertFalse(traffic.crawler_dns('Bytespider','8.8.8.8'))

    def test_search_crawlers_are_distinct_from_people_and_uv_is_deduplicated(self):
        for agent in ['Googlebot/2.1','Mozilla/5.0 bingbot/2.0','GPTBot','LinkedInBot']:
            self.visit('/en',**{'User-Agent':agent,'Accept':'*/*'})
        self.visit('/en',Referer='https://www.google.com/search?q=private')
        self.visit('/en',Referer='https://www.bing.com/search')
        report=channels.report(self.db,{},self.now)
        self.assertEqual({row['source'] for row in report['rows']},{'google','bing'})
        self.assertEqual(report['traffic']['totals']['uv'],1)
        self.assertEqual(report['traffic']['totals']['visits'],2)
        bots=channels.report(self.db,{'mode':'bot'},self.now)
        self.assertEqual(bots['traffic']['totals']['views'],4)
        self.assertEqual(set(bots['traffic']['groups']),{'Googlebot','Bingbot','Preview','AI','human'})
        self.assertNotIn('private',json.dumps(report))
        self.assertEqual(sum(d['visits'] for d in report['traffic']['daily']),2)

    def test_questions_downloads_and_region_are_session_scoped(self):
        import traffic
        from unittest.mock import patch
        with patch('country_lookup.country',return_value='US'):
            self.visit('/en?utm_source=linkedin&utm_campaign=promo')
        visitor=channels.visitor_id(channels.browser(self.headers))
        self.visit('/en/questions/google-arrays-streams')
        with self.db:
            for event in ('fast_start','fast_verified','fast_verified'):
                traffic.interaction(self.db,visitor,dict(event=event,path='/en'),self.now)
            for _ in range(2):
                traffic.interaction(self.db,visitor,dict(event='open_answer',path='/en/questions/google-arrays-streams',item='q1'),self.now)
            with self.assertRaises(ValueError):
                traffic.interaction(self.db,visitor,dict(event='open_answer',path='/en',item='anything'),self.now)
        with self.db:
            channels.visit(self.db,self.headers,'https://offerwinner.com','/downloads/windows',b'',self.now,download=True)
        result=channels.report(self.db,{},self.now)['traffic']
        self.assertEqual(result['totals'],dict(uv=1,views=2,visits=1,standard=1,fast=1,downloads=2,verified=1))
        self.assertEqual(result['regions'][0]['code'],'US')
        self.assertEqual(result['questions'][0]['opens'],1)
        self.assertIn('garland',result['questions'][0]['title'])
        self.assertNotIn('utm_source',json.dumps(result))

    def test_downloads_ignore_updaters_ranges_tests_and_staff(self):
        from types import SimpleNamespace
        hdr={**self.headers,'Sec-Fetch-Dest':'document'}
        for method,opts in [('HEAD',{}),('GET',{'Range':'bytes=100-'}),('GET',{'Sec-Fetch-Dest':'empty'}),
                            ('GET',{'Cookie':'ow_channel=staff'}),('GET',{'Cookie':'ow_channel=test'})]:
            handler=SimpleNamespace(client_address=('127.0.0.1',1),web_proof=b'',headers={**hdr,**opts},
                                    path='/downloads/windows',public='https://offerwinner.com',command=method)
            channels.page(handler,server.DB,handler.public,handler.path,self.now)
        self.assertFalse(channels.report(self.db,{},self.now)['rows'])

    def test_country_index_and_trusted_proxy(self):
        from types import SimpleNamespace
        import country_lookup,gzip
        source=server.DB.parent/'fixture.csv.gz'
        with gzip.open(source,'wt') as file:
            file.write('8.8.8.0,8.8.8.255,US\n2001:4860::,2001:4860:ffff:ffff:ffff:ffff:ffff:ffff,US\n')
        out=server.DB.parent/'ranges.bin'
        country_lookup.build(source,out)
        for addr in ['8.8.8.0','8.8.8.255','::ffff:8.8.8.8','2001:4860::2']:
            self.assertEqual(country_lookup.country(addr,out),'US')
        for addr in ['8.8.9.0','invalid','127.0.0.1','192.168.1.1','']:
            self.assertEqual(country_lookup.country(addr,out),'ZZ')
        country_lookup.index.cache_clear()
        h=SimpleNamespace(client_address=('127.0.0.1',1),headers={'X-Forwarded-For':'8.8.8.8'},public='https://offerwinner.com')
        self.assertEqual(country_lookup.peer(h),'8.8.8.8')
        h.client_address=('9.9.9.9',1)
        self.assertEqual(country_lookup.peer(h),'9.9.9.9')
