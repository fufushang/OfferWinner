"""Relay one browser audio stream over a single-use, account-bound ticket."""
import json
import logging
import os
import re
import select
import sqlite3
import time
from contextlib import closing
from urllib.parse import parse_qs, urlencode, urlsplit

from account_access import interview_status, start_usage, track_usage
from managed_ai import ServiceError, active_slot, json_reply, proof, require_access, session_email


SUBPROTOCOL = 'interview-audio'
LANGUAGES = {'en-US', 'zh', 'multi', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'hi', 'ru'}
# Third-party debug logs can contain handshake headers or transcript frames.
wire_log = logging.Logger('managed-voice-wire', level=logging.CRITICAL + 1)


def voice_query(path):
    query = parse_qs(urlsplit(path).query, strict_parsing=True, max_num_fields=3)
    diarizer = query.pop('diarize_model', None)
    live = query.pop('live', None)
    if live is not None and (live != ['1'] or diarizer is not None):
        raise ValueError()
    if diarizer is not None and diarizer != ['v1']:
        raise ValueError()
    if set(query) != {'language', 'sample_rate'} or any(len(values) != 1 for values in query.values()):
        raise ValueError()
    language = query['language'][0]
    rate = int(query['sample_rate'][0])
    if language not in LANGUAGES or rate not in (16000, 44100, 48000):
        raise ValueError()
    model = 'nova-3' if language == 'multi' or (live and language == 'zh') else 'nova-2'
    params = {'model': model, 'language': language,
              'sample_rate': rate, 'encoding': 'linear16', 'channels': 1,
              'smart_format': 'true', 'interim_results': 'true', 'endpointing': 150 if live else 300}
    if diarizer:
        params['diarize_model'] = 'v1'
    return rate, 'wss://api.deepgram.com/v1/listen?' + urlencode(params)


def take_ticket(db, ticket, now):
    row = db.execute('DELETE FROM managed_voice_tickets WHERE ticket=? AND expires>? RETURNING session',
                     (proof(ticket), now)).fetchone()
    if not row:
        raise ServiceError(401, 'Voice connection expired. Try again.')
    return row[0]


def bridge(handler, protocol, upstream, db_path, session, rate, trial=False):
    from websockets.exceptions import ConnectionClosed
    from websockets.frames import Opcode
    from websockets.protocol import OPEN

    socket = handler.connection
    started = time.monotonic()
    checked = started
    last_input = started
    sent = 0
    finished = False
    finished_at = None
    reason = '客户端语音协议异常'

    def flush():
        for chunk in protocol.data_to_send():
            if chunk:
                socket.sendall(chunk)

    while protocol.state is OPEN:
        now = time.monotonic()
        if now - started > 5400:
            reason = '已达到单次语音连接时限'
            break
        if now - last_input > 30:
            reason = '客户端音频或保活消息超时'
            break
        if finished_at and now - finished_at > 2:
            break
        if now - checked >= 5:
            with closing(sqlite3.connect(db_path, timeout=3)) as db:
                check = require_access if trial else session_email
                check(db, session, int(time.time()))
            checked = now
        if select.select([socket], [], [], 0.06)[0]:
            data = socket.recv(65536)
            if not data:
                return None if finished else '客户端连接中断（未收到关闭帧）'
            protocol.receive_data(data)
            for frame in protocol.events_received():
                if frame.opcode is Opcode.CLOSE:
                    code = int.from_bytes(frame.data[:2], 'big')
                    try:
                        flush()
                    except OSError:
                        pass  # The peer can disconnect before receiving our close acknowledgement.
                    if not frame.data or code in (1000, 1001):
                        if not finished:
                            try:
                                upstream.send('{"type":"CloseStream"}')
                            except ConnectionClosed:
                                pass
                        return None
                    return f'客户端异常关闭（代码 {code}）'
                if frame.opcode in (Opcode.TEXT, Opcode.BINARY, Opcode.CONT) and not frame.fin:
                    protocol.send_close(1003, 'Send complete audio messages.')
                    break
                if frame.opcode is Opcode.BINARY and not finished:
                    sent += len(frame.data)
                    if sent > 2 * rate * (time.monotonic() - started + 10) * 1.25:
                        reason = '发送音频速率超过限制'
                        protocol.send_close(1008, 'Audio rate limit exceeded.')
                        break
                    last_input = now
                    upstream.send(bytes(frame.data))
                elif frame.opcode is Opcode.TEXT and not finished:
                    message = json.loads(frame.data)
                    cmd = message.get('type') if isinstance(message, dict) else None
                    if cmd not in ('KeepAlive', 'CloseStream'):
                        protocol.send_close(1008, 'Unsupported audio command.')
                        break
                    last_input = now
                    upstream.send(json.dumps({'type': cmd}))
                    if cmd == 'CloseStream':
                        finished = True
                        finished_at = now
            flush()
        for _ in range(16):
            if protocol.state is not OPEN:
                break
            try:
                message = upstream.recv(timeout=0)
            except TimeoutError:
                break
            except ConnectionClosed:
                if finished:
                    protocol.send_close(1000, '')
                else:
                    protocol.send_close(1011, 'Transcription connection closed.')
                flush()
                return None if finished else '上游转写连接提前关闭'
            if isinstance(message, str):
                protocol.send_text(message.encode())
            flush()
    if protocol.state is OPEN:
        protocol.send_close(1000 if finished else 1012, '')
        flush()
    return None if finished else reason


def serve_voice(handler, db_path):
    handler.protocol_version = 'HTTP/1.1'
    handler.close_connection = True
    upgraded = False
    try:
        key = os.environ.get('MANAGED_DEEPGRAM_KEY')
        if not key:
            raise ServiceError(503, 'Live transcription is unavailable.')
        try:
            from websockets.datastructures import Headers
            from websockets.exceptions import ConnectionClosed
            from websockets.http11 import Request
            from websockets.protocol import Protocol, Side
            from websockets.server import ServerProtocol
            from websockets.sync.client import connect
        except ImportError:
            raise ServiceError(503, 'Live transcription is unavailable.') from None
        rate, upstream_url = voice_query(handler.path)
        offered = [item.strip() for item in handler.headers.get('Sec-WebSocket-Protocol', '').split(',')]
        if len(offered) != 2 or offered[0] != SUBPROTOCOL or not re.fullmatch(r'[A-Za-z0-9_-]{43}', offered[1]):
            raise ServiceError(401, 'Voice connection expired. Try again.')
        handshake = ServerProtocol(subprotocols=[SUBPROTOCOL], logger=wire_log)
        response = handshake.accept(Request(handler.path, Headers(handler.headers.raw_items())))
        if response.status_code != 101:
            raise ValueError()
        with closing(sqlite3.connect(db_path, timeout=5)) as db, db:
            now = int(time.time())
            session = take_ticket(db, offered[1], now)
            email = require_access(db, session, now)
        handler.connection.settimeout(12)
        with active_slot('voice', email):
            with closing(sqlite3.connect(db_path, timeout=5)) as db, db:
                db.execute('BEGIN IMMEDIATE')
                now = int(time.time())
                email = require_access(db, session, now)
                trial = interview_status(db, email, now)['trial']
                event_id = start_usage(db, email, 'voice', now)
            with track_usage(db_path, event_id) as usage:
                usage['reason'] = '无法建立上游转写连接'
                with connect(upstream_url, additional_headers={'Authorization': 'Token ' + key},
                             compression=None, open_timeout=8, close_timeout=2, max_size=262144,
                             logger=wire_log) as upstream:
                    upgraded = True
                    usage['reason'] = '客户端连接中断'
                    handler.connection.sendall(response.serialize())
                    # BaseHTTPRequestHandler already consumed the HTTP handshake.
                    protocol = Protocol(Side.SERVER, max_size=65536, logger=wire_log)
                    started = time.monotonic()
                    try:
                        usage['reason'] = '转写中继未正常结束'
                        usage['reason'] = bridge(handler, protocol, upstream, db_path, session, rate, trial)
                        if usage['reason'] is None:
                            usage['status'] = 'succeeded'
                    except ConnectionClosed:
                        usage['reason'] = '上游转写连接提前关闭'
                    except OSError:
                        usage['reason'] = '客户端连接中断'
                    except ServiceError:
                        usage['reason'] = '登录会话或使用授权已失效'
                    except (TypeError, ValueError):
                        usage['reason'] = '客户端语音协议异常'
                    finally:
                        usage['seconds'] = round(time.monotonic() - started)
    except ServiceError as error:
        if not upgraded:
            json_reply(handler, error.status, {'error': str(error)})
    except (ValueError, TypeError, RecursionError):
        if not upgraded:
            json_reply(handler, 400, {'error': 'Invalid voice connection.'})
    except Exception:
        # Never include provider exception text: it can contain handshake credentials.
        if not upgraded:
            json_reply(handler, 502, {'error': 'Live transcription is unavailable.'})
