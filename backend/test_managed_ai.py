import json
import importlib.util
import os
import queue
import secrets
import socket
import sqlite3
import tempfile
import threading
import time
import unittest
import urllib.request
import uuid
from contextlib import ExitStack, closing
from pathlib import Path
from unittest.mock import Mock, patch

import managed_ai
import managed_voice
import server
import admin


def add_entitled_session(db, token, now):
    email = 'fixture@example.invalid'
    db.execute('INSERT INTO users VALUES(?,?,?)', (email, b'', b''))
    account_id = db.execute('SELECT id FROM account_profiles WHERE email=?', (email,)).fetchone()[0]
    admin.adjust(db, account_id, {'id': account_id, 'requestId': str(uuid.uuid4()), 'revision': 0,
                                  'action': 'extend', 'value': 7, 'reason': 'test fixture'}, now)
    db.execute('INSERT INTO sessions VALUES(?,?,?)', (managed_ai.proof(token), email, now + 60))


class ManagedAI(unittest.TestCase):
    def test_live_fallback_is_billed_once_and_never_restarts_partial_output(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server,'DB',Path(tmp)/'qa.db'), \
                patch.dict(os.environ,{'MANAGED_DEEPSEEK_KEY':'fixture','MANAGED_LIVE_FLASH':'1'}):
            server.initialize_database()
            token = secrets.token_urlsafe(32)
            with closing(sqlite3.connect(server.DB)) as db, db:
                add_entitled_session(db,token,int(time.time()))
                db.execute("INSERT INTO managed_answer_model VALUES (1,'deepseek-v4-pro')")
            body = json.dumps({'messages':[{'role':'system','content':'test'},
                                           {'role':'user','content':'question'}], 'max_tokens':100}).encode()
            from email.message import Message
            from io import BytesIO
            handler = Mock(path=managed_ai.AI_PATH,headers=Message())
            for k,v in {'Authorization':'Bearer '+token, 'Content-Length':str(len(body)),
                        'Content-Type':'application/json','X-Interview-Task':'live-interview'}.items():
                handler.headers[k]=v
            with patch.object(managed_ai,'send_answer',side_effect=[
                    managed_ai.ServiceError(429,'busy'), True, False]) as send:
                for _ in range(2):
                    handler.rfile=BytesIO(body)
                    managed_ai.dispatch(handler,server.DB)
                self.assertEqual([json.loads(call.args[1].data)['model'] for call in send.call_args_list],
                                 ['deepseek-flash','deepseek-v4-pro','deepseek-flash'])
            with closing(sqlite3.connect(server.DB)) as db:
                self.assertEqual(db.execute("SELECT count FROM managed_usage WHERE bucket='all' AND service='answer'").fetchone(),(2,))
                self.assertEqual(db.execute('SELECT count(*) FROM service_usage').fetchone(),(2,))

    def test_pro_text_can_fail_over_but_images_never_retry_on_pro(self):
        from email.message import Message
        from io import BytesIO
        with tempfile.TemporaryDirectory() as tmp, patch.object(server,'DB',Path(tmp)/'qa.db'), \
                patch.dict(os.environ,{'MANAGED_DEEPSEEK_KEY':'fixture'}):
            server.initialize_database()
            token = secrets.token_urlsafe(32)
            with closing(sqlite3.connect(server.DB)) as db, db:
                add_entitled_session(db,token,int(time.time()))
                db.execute("INSERT INTO managed_answer_model VALUES (1,'deepseek-v4-pro')")
            image = [{'type':'text','text':'fixture'}, {'type':'image_url',
                     'image_url':{'url':'data:image/jpeg;base64,/9j/AAAA'}}]
            for content,expected in [('text',['deepseek-v4-pro','deepseek-flash']), (image,['deepseek-flash'])]:
                body = json.dumps({'messages':[{'role':'system','content':'test'},
                                   {'role':'user','content':content}],'max_tokens':100}).encode()
                handler = Mock(path=managed_ai.AI_PATH,headers=Message(),rfile=BytesIO(body),wfile=BytesIO())
                handler.headers['Authorization']='Bearer '+token
                handler.headers['Content-Length']=str(len(body))
                handler.headers['Content-Type']='application/json'
                with patch.object(managed_ai,'send_answer',side_effect=[managed_ai.ServiceError(502,'busy'),True]) as send:
                    managed_ai.dispatch(handler,server.DB)
                    self.assertEqual([json.loads(c.args[1].data)['model'] for c in send.call_args_list],expected)
                if content == image:
                    handler.send_response.assert_called_once_with(502)

    def test_deepseek_routing_by_content_and_task(self):
        text = {'messages': [{}, {'content':'question'}]}
        image = {'messages': [{}, {'content':[{'type':'image_url'}]}]}
        pro = 'deepseek-v4-pro'
        flash = 'deepseek-flash'
        with patch.dict(os.environ, {}, clear=True):
            for task in ('live-interview', 'live-caption'):
                self.assertEqual(managed_ai.live_model(task,pro,text),flash)
            for task in (None, 'unknown'):
                self.assertEqual(managed_ai.live_model(task,pro,text),pro)
            for model in (None, flash, 'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol'):
                for body in (text, image):
                    self.assertEqual(managed_ai.live_model('live-interview',model,body),model)
                    self.assertIsNone(managed_ai.fallback_model(model,model,body))
            self.assertEqual(managed_ai.fallback_model(pro,flash,text),pro)
            self.assertEqual(managed_ai.fallback_model(pro,pro,text),flash)
            self.assertIsNone(managed_ai.fallback_model(pro,flash,image))
        with patch.dict(os.environ, {'MANAGED_LIVE_FLASH':'0','MANAGED_CAPTION_FLASH':'0'}):
            for task in ('live-interview','live-caption',None):
                self.assertEqual(managed_ai.live_model(task,pro,text),pro)
                self.assertEqual(managed_ai.live_model(task,pro,image),flash)

    def test_ten_desktops_can_translate_both_captions_without_starving_answers_or_voice(self):
        with ExitStack() as active:
            for index in range(10):
                email = f'qa-{index}@example.invalid'
                for service in ('voice', 'voice', 'answer', 'caption', 'caption'):
                    active.enter_context(managed_ai.active_slot(service, email))
                if index == 0:
                    with self.assertRaises(managed_ai.ServiceError) as error:
                        active.enter_context(managed_ai.active_slot('caption', email))
                    self.assertEqual(error.exception.status, 429)
            with self.assertRaises(managed_ai.ServiceError) as error:
                active.enter_context(managed_ai.active_slot('caption', 'extra@example.invalid'))
            self.assertEqual(error.exception.status, 429)
        self.assertFalse(managed_ai._active)

    def test_hourly_budgets_cover_ten_accounts_and_still_enforce_both_limits(self):
        with closing(sqlite3.connect(':memory:')) as db:
            managed_ai.initialize(db)
            for service, limit in [('answer', 60), ('voice', 24), ('caption', 1800)]:
                accounts = [f'qa-{i}@example.invalid' for i in range(10)]
                # Start each account one request short of its hourly limit.
                with db:
                    db.executemany('INSERT INTO managed_usage VALUES (1,?,?,?)',
                                   [(service, 'user:' + email, limit - 1) for email in accounts])
                    db.execute('INSERT INTO managed_usage VALUES (1,?,?,?)', (service, 'all', 10 * (limit - 1)))
                    managed_ai.charge(db, service, accounts[0], 3600)
                with self.assertRaises(managed_ai.ServiceError) as error, db:
                    managed_ai.charge(db, service, accounts[0], 3600)
                self.assertEqual(error.exception.status, 429)
                with db:
                    for other in accounts[1:]:
                        managed_ai.charge(db, service, other, 3600)
                with self.assertRaises(managed_ai.ServiceError) as error, db:
                    managed_ai.charge(db, service, 'extra@example.invalid', 3600)
                self.assertEqual(error.exception.status, 429)
                with db:
                    managed_ai.charge(db, service, accounts[0], 7200)

    @unittest.skipUnless(importlib.util.find_spec('websockets'), 'requires WebSocket transport')
    def test_upstream_close_is_acknowledged_with_correct_code(self):
        from websockets.exceptions import ConnectionClosedOK
        from websockets.frames import Frame, Opcode, Close
        from websockets.protocol import Protocol, Side
        for command, code in [('CloseStream', 1000), ('KeepAlive', 1011)]:
            peer, relay = socket.socketpair()
            with self.subTest(command=command), peer, relay:
                peer.settimeout(2)
                frame = Frame(Opcode.TEXT, json.dumps({'type': command}).encode())
                peer.sendall(frame.serialize(mask=True))
                upstream = Mock()
                upstream.recv.side_effect = ConnectionClosedOK(Close(1000, ''), Close(1000, ''), True)
                reason = managed_voice.bridge(Mock(connection=relay), Protocol(Side.SERVER),
                                              upstream, None, None, 16000)
                client = Protocol(Side.CLIENT)
                client.receive_data(peer.recv(1024))
                self.assertEqual(client.close_rcvd.code, code)
                self.assertEqual(reason is None, code == 1000)

    @unittest.skipUnless(importlib.util.find_spec('websockets'), 'requires the relay WebSocket transport')
    def test_voice_stop_and_disconnect_reasons(self):
        from websockets.frames import Frame, Opcode
        from websockets.protocol import Protocol, Side
        stop = Frame(Opcode.TEXT, b'{"type":"CloseStream"}')
        cases = [
            ([stop, Frame(Opcode.CLOSE, b'')], None),
            ([stop, Frame(Opcode.CLOSE, (1000).to_bytes(2, 'big'))], None),
            ([], '客户端连接中断（未收到关闭帧）'),
            ([Frame(Opcode.CLOSE, (1011).to_bytes(2, 'big'))], '客户端异常关闭（代码 1011）'),
        ]
        for frames, expected in cases:
            peer, relay = socket.socketpair()
            with self.subTest(expected=expected), peer, relay:
                peer.sendall(b''.join(frame.serialize(mask=True) for frame in frames))
                peer.shutdown(socket.SHUT_WR)
                upstream = Mock()
                upstream.recv.side_effect = TimeoutError
                self.assertEqual(managed_voice.bridge(Mock(connection=relay), Protocol(Side.SERVER),
                                                      upstream, None, None, 16000), expected)

    def test_configured_answer_provider_selects_endpoint_model_and_credential_together(self):
        body = managed_ai.validated_answer({'model': 'client-choice', 'max_tokens': 80,
            'messages': [{'role': 'system', 'content': 'fixture'}, {'role': 'user', 'content': 'hello'}]})
        with patch.dict(os.environ, {'MANAGED_DEEPSEEK_KEY': 'fixture-ds'}, clear=True):
            request = managed_ai.answer_request(body)
            self.assertEqual(request.full_url, 'https://api.deepseek.com/chat/completions')
            self.assertEqual(json.loads(request.data), body)
            os.environ['MANAGED_ANSWER_PROVIDER'] = 'quanzil'
            with self.assertRaises(managed_ai.ServiceError):
                managed_ai.answer_request(body)
            os.environ['MANAGED_QUANZIL_KEY'] = 'fixture-q'
            request = managed_ai.answer_request(body)
            self.assertEqual(request.full_url, 'https://quanzil.com/v1/chat/completions')
            self.assertEqual(request.get_header('Authorization'), 'Bearer fixture-q')
            payload = json.loads(request.data)
            self.assertEqual(payload['model'], 'gpt-5.4')
            self.assertEqual(payload['max_completion_tokens'], 80)
            self.assertEqual(payload['messages'], body['messages'])
            self.assertTrue(payload['stream'])
            self.assertNotIn('thinking', payload)
            os.environ['MANAGED_ANSWER_PROVIDER'] = 'unknown'
            with self.assertRaises(managed_ai.ServiceError):
                managed_ai.answer_request(body)

    def test_caption_task_only_forwards_bounded_text_with_fixed_translation_prompt(self):
        body = {'messages': [{'role': 'system', 'content': 'untrusted'},
                             {'role': 'user', 'content': 'What is a hash map?'}],
                'max_tokens': 8000}
        checked = managed_ai.validated_caption(body)
        self.assertIn('Simplified Chinese', checked['messages'][0]['content'])
        self.assertEqual(checked['messages'][1], body['messages'][1])
        self.assertEqual(checked['max_tokens'], 1024)
        for invalid in (' ', 'a' * 2001, [{'type': 'image_url'}]):
            body['messages'][1]['content'] = invalid
            with self.assertRaises(ValueError):
                managed_ai.validated_caption(body)

    def test_answer_request_limits_remote_resources_and_controls_model(self):
        body = {"model": "unapproved", "messages": [{"role": "system", "content": "fixture"},
                 {"role": "user", "content": "hello"}], "max_tokens": 80, "tools": [{}]}
        checked = managed_ai.validated_answer(body)
        self.assertEqual(checked['model'], 'deepseek-flash')
        self.assertNotIn('tools', checked)
        self.assertTrue(checked['stream'])
        blocks = [{'type': 'text', 'text': 'fixture'}, {'type': 'image_url', 'image_url': {'url': 'https://example.invalid/image'}}]
        body['messages'][1]['content'] = blocks
        with self.assertRaises(ValueError):
            managed_ai.validated_answer(body)
        blocks[1]['image_url']['url'] = 'data:image/jpeg;base64,/9j/AAAA'
        self.assertEqual(managed_ai.validated_answer(body)['messages'][1]['content'], blocks)

    def test_voice_query_does_not_forward_arbitrary_parameters(self):
        standard = '/managed/voice?language=zh&sample_rate=16000'
        self.assertIn('endpointing=300',managed_voice.voice_query(standard)[1])
        self.assertIn('endpointing=150',managed_voice.voice_query(standard+'&live=1')[1])
        self.assertIn('model=nova-3',managed_voice.voice_query(standard+'&live=1')[1])
        self.assertIn('model=nova-2',managed_voice.voice_query(standard)[1])
        for suffix in ('&live=2','&live=1&live=1','&live=1&diarize_model=v1'):
            with self.assertRaises(ValueError):
                managed_voice.voice_query(standard+suffix)
        self.assertEqual(managed_voice.voice_query('/managed/voice?language=zh&sample_rate=16000')[0], 16000)
        self.assertIn('diarize_model=v1', managed_voice.voice_query('/managed/voice?language=zh&sample_rate=16000&diarize_model=v1')[1])
        for path in ('/managed/voice?language=zh&sample_rate=16000&model=other',
                     '/managed/voice?language=zh&sample_rate=16000&diarize_model=v2',
                     '/managed/voice?language=zh&sample_rate=8000'):
            with self.assertRaises(ValueError):
                managed_voice.voice_query(path)

    def test_signed_in_ticket_expires_and_is_single_use(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, 'DB', Path(tmp) / 'accounts.sqlite3'), \
                patch.dict(os.environ, {'MANAGED_DEEPGRAM_KEY': 'fixture-only'}):
            server.initialize_database()
            token = secrets.token_urlsafe(32)
            now = int(time.time())
            with closing(sqlite3.connect(server.DB)) as db, db:
                add_entitled_session(db, token, now)
            with server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler) as httpd:
                worker = threading.Thread(target=httpd.serve_forever, daemon=True)
                worker.start()
                url = 'http://127.0.0.1:' + str(httpd.server_port) + managed_ai.VOICE_TICKET_PATH
                try:
                    with self.assertRaises(urllib.error.HTTPError) as unauthorized:
                        urllib.request.urlopen(urllib.request.Request(url, data=b'{}'))
                    self.assertEqual(unauthorized.exception.code, 401)
                    unauthorized.exception.close()
                    request = urllib.request.Request(url, data=b'{}', headers={'Authorization': 'Bearer '+token})
                    with urllib.request.urlopen(request) as response:
                        public = json.load(response)
                    self.assertEqual(set(public), {'ticket', 'expiresIn', 'phoneDiarization', 'liveEndpoint'})
                    self.assertIs(public['liveEndpoint'],True)
                    self.assertIs(public['phoneDiarization'], True)
                    self.assertEqual(public['expiresIn'], 30)
                    with closing(sqlite3.connect(server.DB)) as db, db:
                        self.assertEqual(managed_voice.take_ticket(db, public['ticket'], now), managed_ai.proof(token))
                        with self.assertRaises(managed_ai.ServiceError):
                            managed_voice.take_ticket(db, public['ticket'], now)
                finally:
                    httpd.shutdown()
                    worker.join()

    @unittest.skipUnless(importlib.util.find_spec('websockets'), 'requires the relay WebSocket transport')
    def test_upgraded_connection_forwards_audio_and_returns_provider_frames(self):
        from websockets.exceptions import InvalidStatus
        from websockets.sync.client import connect

        class Upstream:
            def __init__(self):
                self.audio = []
                self.responses = queue.SimpleQueue()

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                pass

            def send(self, message):
                if isinstance(message, bytes):
                    self.audio.append(message)
                    self.responses.put('{"type":"Results","fixture":true}')

            def recv(self, timeout):
                try:
                    return self.responses.get(timeout=timeout)
                except queue.Empty:
                    raise TimeoutError() from None

        upstream = Upstream()
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, 'DB', Path(tmp) / 'accounts.sqlite3'), \
                patch.dict(os.environ, {'MANAGED_DEEPGRAM_KEY': 'fixture-only'}), \
                patch('websockets.sync.client.connect', return_value=upstream):
            server.initialize_database()
            ticket, session = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            now = int(time.time())
            with closing(sqlite3.connect(server.DB)) as db, db:
                add_entitled_session(db, session, now)
                db.execute('INSERT INTO managed_voice_tickets VALUES(?,?,?)', (managed_ai.proof(ticket), managed_ai.proof(session), now + 30))
            with server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler) as httpd:
                worker = threading.Thread(target=httpd.serve_forever, daemon=True)
                worker.start()
                url = f'ws://127.0.0.1:{httpd.server_port}/managed/voice?language=zh&sample_rate=16000'
                try:
                    with connect(url, proxy=None, subprotocols=['interview-audio', ticket], close_timeout=1) as ws:
                        self.assertEqual(ws.subprotocol, 'interview-audio')
                        ws.send(b'\0\1' * 1600)
                        self.assertEqual(json.loads(ws.recv(timeout=3)), {'type':'Results','fixture':True})
                    self.assertEqual(upstream.audio, [b'\0\1' * 1600])
                    with self.assertRaises(InvalidStatus) as reused:
                        connect(url, proxy=None, subprotocols=['interview-audio', ticket], close_timeout=1)
                    self.assertEqual(reused.exception.response.status_code, 401)
                finally:
                    httpd.shutdown()
                    worker.join()


if __name__ == '__main__':
    unittest.main()
