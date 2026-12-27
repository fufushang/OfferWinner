"""Language selection is independent of purchase market, authentication and referral tags."""
from http.client import HTTPConnection
import os
from pathlib import Path
import tempfile
import threading
import unittest
from contextlib import closing
from types import SimpleNamespace
from unittest.mock import patch

import ip_language
import server


class LanguageTest(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'cn.zone'
        self.path.write_text('223.5.5.0/24\n2400:3200::/32\n', encoding='ascii')
        self.enterContext(patch.dict(os.environ, {
            'ACCOUNT_PUBLIC_ORIGIN':'https://test.offerwinner.com',
            'ACCOUNT_CN_RANGES':str(self.path), 'ACCOUNT_TRUST_COUNTRY_HEADER':'',
            'ACCOUNT_WEB_ROOT':str(Path(__file__).resolve().parents[1])}))

    def test_ips(self):
        for address in ('223.5.5.0','223.5.5.255','2400:3200::1','::ffff:223.5.5.5'):
            self.assertEqual(ip_language.from_address(address, self.path), 'zh-CN')
        for address in ('8.8.8.8','1.1.1.1','223.5.6.0','2606:4700::1'):
            self.assertEqual(ip_language.from_address(address, self.path), 'en')
        for address in ('127.0.0.1','::1','10.0.0.1','192.168.0.7','bad','',None):
            self.assertIsNone(ip_language.from_address(address, self.path))
        self.path.write_text('bad data\n')
        self.assertIsNone(ip_language.from_address('8.8.8.8', self.path))
        self.path.unlink()
        self.assertIsNone(ip_language.from_address('8.8.8.8', self.path))

    def test_untrusted_and_explicit(self):
        handler=SimpleNamespace(headers={'X-Real-IP':'8.8.8.8','X-Country-Code':'CN'}, client_address=('1.1.1.1',1))
        self.assertIsNone(ip_language.detect(handler))
        handler.client_address=('127.0.0.1',1)
        self.assertEqual(ip_language.detect(handler),'en')
        handler.headers['Cookie']='ow-language=zh'
        self.assertEqual(ip_language.home_language(handler,{}),'zh')
        self.assertEqual(ip_language.home_language(handler,{'lang':['en']}),'en')

    def test_home_and_client(self):
        with server.AccountServer(('127.0.0.1',0),server.Handler) as http:
            threading.Thread(target=http.serve_forever,daemon=True).start()
            def get(path,ip,cookie='',method='GET',status=200):
                with closing(HTTPConnection(*http.server_address,timeout=4)) as conn:
                    conn.request(method,path,headers={'Host':'test.offerwinner.com','X-Real-IP':ip,'Cookie':cookie})
                    res=conn.getresponse()
                    self.assertEqual(res.status,status,path)
                    return res.read(),res.headers
            try:
                for ip,lang in [('8.8.8.8','en'),('223.5.5.5','zh-CN')]:
                    for method in ('GET','HEAD'):
                        for path,target in [('/overview?utm_source=demo%20x','/?utm_source=demo%20x'),
                                            ('/zh','/?lang=zh'),('/zh?from=old','/?lang=zh&from=old')]:
                            body,headers=get(path,ip,method=method,status=301)
                            self.assertEqual(headers['Location'],target)
                            self.assertEqual(body,b'')
                    if lang=='en':
                        self.assertEqual(get('/?utm_source=test',ip,status=302)[1]['Location'],'/en?utm_source=test')
                    home='/en' if lang=='en' else '/'
                    body,headers=get(home,ip)
                    self.assertIn(f'<html lang="{lang}"'.encode(),body)
                    self.assertIn(f'rel="canonical" href="https://test.offerwinner.com{home}"'.encode(),body)
                    self.assertNotIn(b'href="/overview',body)
                    self.assertIn('no-store',headers['Cache-Control'])
                    empty,head=get(home,ip,method='HEAD')
                    self.assertEqual(empty,b'')
                    self.assertEqual(int(head['Content-Length']),len(body))
                    body,headers=get('/ui-language',ip)
                    self.assertEqual(body,('{"language": "'+lang+'"}').encode())
                    self.assertIn('no-store',headers['Cache-Control'])
                body,headers=get('/?lang=zh','8.8.8.8','ow-language=en')
                self.assertIn('ow-language=zh',headers['Set-Cookie'])
                self.assertIn(b'<html lang="zh-CN"',get('/','8.8.8.8','ow-language=zh')[0])
                self.assertEqual(get('/','223.5.5.5','ow-language=en',status=302)[1]['Location'],'/en')
                self.assertIn(b'<html lang="zh-CN"',get('/?lang=zh','8.8.8.8')[0])
                self.assertEqual(get('/?ref=aaaaaaaaaaaaaaaa&utm_source=youtube','8.8.8.8',status=302)[1]['Location'],
                                 '/en/affiliate?ref=aaaaaaaaaaaaaaaa&utm_source=youtube')
                self.assertEqual(get('/overview?ref=aaaaaaaaaaaaaaaa','223.5.5.5',status=302)[1]['Location'],
                                 '/affiliate?ref=aaaaaaaaaaaaaaaa')
            finally:
                http.shutdown()
