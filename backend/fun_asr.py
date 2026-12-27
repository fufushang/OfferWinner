"""Beijing Fun-ASR streaming adapter. No credentials or audio in exceptions or logs."""
import json
import logging
import re
import uuid
from contextlib import contextmanager


class RecognitionError(Exception):
    pass


class FunStream:
    def __init__(self, socket, rate, silence):
        if rate not in (16000, 44100, 48000) or not 200 <= silence <= 6000:
            raise ValueError('Invalid audio parameters')
        self.socket = socket
        self.task = uuid.uuid4().hex
        self.finished = False
        self.ending = False
        self.command('run-task', {
            'task_group': 'audio', 'task': 'asr', 'function': 'recognition',
            'model': 'fun-asr-realtime',
            'parameters': {'format': 'pcm', 'sample_rate': rate, 'language_hints': ['zh'],
                           'max_sentence_silence': silence, 'heartbeat': True},
        })
        if self.event(10)[0] != 'task-started':
            raise RecognitionError('Unexpected start event')

    def command(self, action, fields):
        self.socket.send(json.dumps({
            'header': {'action': action, 'task_id': self.task, 'streaming': 'duplex'},
            'payload': {**fields, 'input': {}},
        }))

    def event(self, timeout):
        data = json.loads(self.socket.recv(timeout=timeout))
        header = data['header']
        if header.get('task_id') != self.task:
            raise RecognitionError('Unexpected task ID')
        if header.get('event') == 'task-failed':
            code = str(header.get('error_code', ''))
            raise RecognitionError(code if re.fullmatch(r'[a-zA-Z0-9_.-]{1,64}', code) else 'Task failed')
        return header['event'], data.get('payload', {})

    def send(self, data):
        if self.ending:
            return
        if isinstance(data, bytes):
            self.socket.send(data)
        elif json.loads(data)['type'] == 'CloseStream':
            self.ending = True
            self.command('finish-task', {})
        else:
            self.socket.ping()

    def recv(self, timeout=0):
        if self.finished:
            raise TimeoutError
        event, payload = self.event(timeout)
        if event == 'task-finished':
            self.finished = True
            return None
        if event != 'result-generated':
            return None
        sentence = payload['output']['sentence']
        text = sentence.get('text')
        if sentence.get('heartbeat') or not isinstance(text, str) or not text.strip():
            return None
        final = sentence.get('sentence_end') is True
        return json.dumps({'type': 'Results', 'is_final': final, 'speech_final': final,
                           'channel': {'alternatives': [{'transcript': text}]}}, ensure_ascii=False)


@contextmanager
def open_stream(workspace, key, rate=16000, silence=350):
    from websockets.sync.client import connect
    if not re.fullmatch(r'ws-[a-z0-9-]{3,64}', workspace) or not key:
        raise ValueError('Missing Beijing workspace or credential')
    host = workspace + '.cn-beijing.maas.aliyuncs.com'
    with connect('wss://' + host + '/api-ws/v1/inference',
                 additional_headers={'Authorization': 'Bearer ' + key},
                 open_timeout=10, close_timeout=2, compression=None, max_size=262144,
                 logger=logging.Logger('asr-wire',level=logging.CRITICAL+1)) as socket:
        yield FunStream(socket, rate, silence)
