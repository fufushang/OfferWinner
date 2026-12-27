"""Local-only stress test: real HTTP/SSE, WebSockets and SQLite, isolated mock upstreams."""
import argparse
import base64
import hashlib
import io
import json
import os
import queue
import secrets
import sqlite3
import sys
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler
from websockets.exceptions import InvalidStatus
from websockets.sync.client import connect

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
import server
import managed_ai


class Voice:
    def __init__(self):
        self.responses = queue.SimpleQueue()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def send(self, frame):
        if isinstance(frame, bytes):
            self.responses.put(json.dumps(dict(type='Results', tag=hashlib.sha256(frame).hexdigest())))

    def recv(self, timeout):
        try:
            return self.responses.get(timeout=timeout)
        except queue.Empty:
            raise TimeoutError() from None


class Stream(io.BytesIO):
    class headers:
        @staticmethod
        def get_content_type():
            return 'text/event-stream'


def run(count, *, written=0, translate=False, waves=3):
    if not 0 <= written <= count or not 1 <= waves <= 59:
        raise ValueError('Invalid workload')
    with tempfile.TemporaryDirectory() as folder, patch.object(server, 'DB', Path(folder)/'test.db'), \
            patch.dict(os.environ, {'MANAGED_DEEPGRAM_KEY':'fixture','MANAGED_DEEPSEEK_KEY':'fixture',
                                    'MANAGED_ANSWER_PROVIDER':'deepseek','ACCOUNT_PUBLIC_ORIGIN':''}), \
            patch('websockets.sync.client.connect', side_effect=lambda *args, **kwargs: Voice()):
        server.initialize_database()
        with server.AccountServer(('127.0.0.1', 0), server.Handler) as httpd:
            worker=threading.Thread(target=httpd.serve_forever, daemon=True)
            worker.start()
            try:
                exercise(count, httpd, written, translate, waves)
            finally:
                httpd.shutdown()
                worker.join()


def exercise(count, httpd, written, translate, waves):
    interviews = count - written
    captions = 2 * interviews if translate else 0
    fixtures = []
    if written:
        folder = ROOT / 'docs/releases/windows-1.12.0'
        for name in ('two-sum-capture.jpg', 'valid-parentheses-capture.jpg'):
            fixtures.append('data:image/jpeg;base64,' + base64.b64encode((folder/name).read_bytes()).decode())
    base='http://127.0.0.1:'+str(httpd.server_port)
    def call(path, body, token=None, run_id=None, *, caption=False):
        headers={'Content-Type':'application/json'}
        if caption:
            headers['X-Interview-Task'] = 'live-caption'
        if token:
            headers['Authorization']='Bearer '+token
        if run_id:
            headers['X-Interview-Run']=run_id
        req=Request(base+path,data=json.dumps(body).encode(),headers=headers)
        with build_opener(ProxyHandler({})).open(req,timeout=20) as response:
            return response.read() if path==managed_ai.AI_PATH else json.load(response)

    def register(index):
        email='qa-'+str(index)+'@example.invalid'
        user=call('/register',dict(email=email,password=secrets.token_hex(16)))
        return user['accountId'],user['token'],secrets.token_hex(16)
    with ThreadPoolExecutor(max_workers=4) as pool:
        users=list(pool.map(register,range(count)))
    assert len({u[0] for u in users})==count
    def interview(user,action='start'):
        result=call('/interview-'+action,{},*user[1:])
        assert result['access']['status']==('inactive' if action=='stop' else 'active')
    def channel(index):
        account,token,_=users[index//2]
        ticket=call(managed_ai.VOICE_TICKET_PATH,{},token)['ticket']
        try:
            client=connect(base.replace('http:','ws:')+'/managed/voice?language=zh&sample_rate=16000',
                           proxy=None,subprotocols=['interview-audio',ticket],open_timeout=12,close_timeout=2)
            return account,client
        except InvalidStatus as exc:
            if exc.response.status_code!=429:
                raise
            return account,None

    def pass_frames(client):
        for _ in range(8):
            frame=secrets.token_bytes(320)
            client.send(frame)
            assert json.loads(client.recv(timeout=6))['tag']==hashlib.sha256(frame).hexdigest()

    release=threading.Event()
    arrivals=Counter()
    lock=threading.Lock()
    def provider(request,timeout):
        payload = json.loads(request.data)
        content = payload['messages'][1]['content']
        if isinstance(content, list):
            text = content[0]['text'] + hashlib.sha256(content[1]['image_url']['url'].encode()).hexdigest()
        else:
            text = content
        with lock:
            arrivals['caption' if payload['temperature'] == 0.1 else 'answer'] += 1
        assert release.wait(15)
        frames=[{'choices':[{'delta':{'content':text[i:i+4]}}]} for i in range(0,len(text),4)]
        return Stream((''.join('data: '+json.dumps(f)+'\n\n' for f in frames)+'data: [DONE]\n\n').encode())
    def answer(index, caption=False):
        account,token,_=users[index]
        tag=secrets.token_hex(12)
        content=tag
        if index >= interviews:
            image=fixtures[index % len(fixtures)]
            content=[{'type':'text','text':tag},{'type':'image_url','image_url':{'url':image}}]
            tag+=hashlib.sha256(image.encode()).hexdigest()
        body={'messages':[{'role':'system','content':'fixture'},{'role':'user','content':content}],'max_tokens':80}
        try:
            content=call(managed_ai.AI_PATH,body,token,caption=caption)
        except HTTPError as exc:
            if exc.code!=429:
                raise
            return None
        pieces=[json.loads(line[6:])['choices'][0]['delta']['content'] for line in content.splitlines() if line.startswith(b'data: {')]
        assert ''.join(pieces)==tag and content.endswith(b'data: [DONE]\n\n')
        return account
    started=time.monotonic()
    with ThreadPoolExecutor(max_workers=count*2+32+captions) as pool, patch.object(managed_ai,'open_provider',provider):
        list(pool.map(interview,users))
        t1=time.monotonic()
        print('active accounts',count,'start burst ms',round((t1-started)*1000),flush=True)
        sessions=list(pool.map(channel,range(interviews*2)))
        opened=[(a,c) for a,c in sessions if c]
        assert len(opened)==min(interviews*2,32),len(opened)
        expected=Counter((a,'voice') for a,c in opened)
        try:
            for _ in range(waves):
                list(pool.map(lambda u:interview(u,'heartbeat'),users))
                release.clear()
                with lock:
                    arrivals.clear()
                pending=[pool.submit(answer,i) for i in range(count)]
                subtitles=[pool.submit(answer,i//2,True) for i in range(captions)]
                audio=[pool.submit(pass_frames,c) for _,c in opened]
                end=time.monotonic()+11
                while time.monotonic()<end:
                    with lock:
                        running=sum(arrivals.values())
                    if running + sum(p.done() for p in pending+subtitles) == count+captions:
                        break
                    time.sleep(.01)
                else:
                    raise TimeoutError('Requests did not overlap within the deadline')
                release.set()
                accepted=[p.result() for p in pending if p.result()]
                assert len(accepted)==min(count,16),len(accepted)
                expected.update((a,'answer') for a in accepted)
                translated=[p.result() for p in subtitles if p.result()]
                assert len(translated)==captions, f'caption 429: {captions-len(translated)}/{captions}'
                assert arrivals == Counter(answer=len(accepted),caption=captions)
                expected.update((a,'caption') for a in translated)
                for future in audio:
                    future.result()
        finally:
            release.set()
            list(pool.map(lambda pair:pair[1].close(),opened))
        interview(users[0],'stop')
        list(pool.map(lambda u:interview(u,'heartbeat'),users[1:]))
        # All users, including throttled users, can obtain an answer once the spike ends.
        with ThreadPoolExecutor(max_workers=6) as steady:
            recovered=list(steady.map(answer,range(1,count)))
        assert all(recovered)
        expected.update((a,'answer') for a in recovered)
        list(pool.map(lambda u:interview(u,'stop'),users[1:]))
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        with closing(sqlite3.connect(server.DB)) as db:
            actual=Counter(db.execute("SELECT account_id,service FROM service_usage WHERE result='succeeded'").fetchall())
        if expected==actual and not managed_ai._active:
            break
        time.sleep(.08)
    assert actual==expected and not managed_ai._active
    print(json.dumps(dict(accounts=count,interviews=interviews,written=written,voice_open=len(opened),voice_429=interviews*2-len(opened),
        audio_frames=waves*8*len(opened),answers=waves*min(count,16)+len(recovered),answer_429=waves*max(0,count-16),
        captions=waves*captions,caption_429=0,
        mixed=0,accounting='pass',elapsed=round(time.monotonic()-started,2))),flush=True)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ten', action='store_true', help='10 interviews, 10 written tests and a 5/5 mix')
    parser.add_argument('--waves', type=int, default=3, help='1..59 simultaneous waves per scenario')
    options = parser.parse_args()
    if options.ten:
        for written in (0,10,5):
            run(10,written=written,translate=True,waves=options.waves)
    else:
        for size in (10,20,50):
            run(size,waves=options.waves)
