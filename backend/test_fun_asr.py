import json
import unittest
from unittest.mock import Mock

from fun_asr import FunStream, RecognitionError


class BeijingStream(unittest.TestCase):
    def setUp(self):
        self.socket = Mock()
        self.socket.recv.side_effect = lambda timeout: self.event('task-started')
        self.stream = FunStream(self.socket, 16000, 300)

    def event(self, name, **sentence):
        task = json.loads(self.socket.send.call_args_list[0].args[0])['header']['task_id']
        return json.dumps({'header': {'event': name, 'task_id': task},
                           'payload': {'output': {'sentence': sentence}}})

    def test_handshake_audio_and_close(self):
        request = json.loads(self.socket.send.call_args.args[0])
        self.assertEqual(request['header']['action'], 'run-task')
        self.assertEqual(request['payload']['model'], 'fun-asr-realtime')
        self.assertEqual(request['payload']['parameters']['max_sentence_silence'], 300)
        self.stream.send(b'\0\0' * 1600)
        self.socket.send.assert_called_with(b'\0\0' * 1600)
        self.stream.send('{"type":"KeepAlive"}')
        self.socket.ping.assert_called_once()
        self.stream.send('{"type":"CloseStream"}')
        self.stream.send('{"type":"CloseStream"}')
        self.assertEqual(self.socket.send.call_count, 3)
        close = json.loads(self.socket.send.call_args.args[0])
        self.assertEqual(close['header']['action'], 'finish-task')
        self.assertEqual(close['header']['task_id'], request['header']['task_id'])

    def test_interim_final_and_heartbeat(self):
        self.socket.recv.side_effect = [
            self.event('result-generated', heartbeat=True, text='ignored'),
            self.event('result-generated', text='缓存', sentence_end=False),
            self.event('result-generated', text='缓存穿透', sentence_end=True),
            self.event('task-finished'),
        ]
        self.assertIsNone(self.stream.recv())
        self.assertFalse(json.loads(self.stream.recv())['is_final'])
        final = json.loads(self.stream.recv())
        self.assertEqual(final['channel']['alternatives'][0]['transcript'], '缓存穿透')
        self.assertTrue(final['is_final'] and final['speech_final'])
        self.assertIsNone(self.stream.recv())
        self.assertTrue(self.stream.finished)

    def test_wrong_task_rejected_and_errors_redacted(self):
        self.socket.recv.side_effect = [
            '{"header":{"task_id":"wrong"}}',
            self.event('task-failed', text='private'),
        ]
        with self.assertRaisesRegex(RecognitionError, '^Unexpected task ID$'):
            self.stream.recv()
        with self.assertRaisesRegex(RecognitionError, '^Task failed$'):
            self.stream.recv()
