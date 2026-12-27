import io
from email.message import Message
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import site_chat


class SiteChat(unittest.TestCase):
    def test_public_support_requires_opt_in_same_origin_https_and_english(self):
        origin = 'https://public.example'
        for enabled, source, proto, language, status in [
                ('1', origin, 'https', 'en', 200), ('0', origin, 'https', 'en', 403),
                ('1', 'https://other.example', 'https', 'en', 403),
                ('1', origin, 'http', 'en', 403), ('1', origin, 'https', 'zh', 400)]:
            body = json.dumps({'language':language,'messages':[{'role':'user','content':'How do I install?'}]}).encode()
            headers = Message()
            headers['Content-Type'] = 'application/json'
            headers['Content-Length'] = str(len(body))
            headers['Origin'] = source
            headers['Host'] = 'public.example'
            headers['X-Forwarded-Proto'] = proto
            headers['X-Forwarded-For'] = '192.0.2.1'
            handler = Mock(client_address=('127.0.0.1', 8000), headers=headers, rfile=io.BytesIO(body))
            with self.subTest(status=status), patch.dict(os.environ, {
                    'ACCOUNT_PUBLIC_ORIGIN':origin,'PUBLIC_ENGLISH_SUPPORT':enabled}), \
                    patch.object(site_chat, 'answer', return_value=(200, {'answer':'ok'})) as answer:
                site_chat.handle(handler, origin, None)
                self.assertEqual(answer.called, status == 200)
                (handler.send_error if status == 403 else handler.send_response).assert_called_once_with(status)

    def test_bilingual_conversation(self):
        turns = [{"role": "user", "content": "How do I install?"}, {"role": "assistant", "content": "Extract the ZIP."},
                 {"role": "user", "content": "然后呢？"}]
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            folder = home / ".config/interview-assistant"
            folder.mkdir(parents=True)
            (folder / "site-support.key").write_text("fixture")
            release = home / "release.json"
            release.write_text('{"version":"1.12.2"}')
            with patch.object(Path, "home", return_value=home), patch.object(site_chat, "urlopen") as remote:
                remote.return_value = io.BytesIO(b'{"choices":[{"message":{"content":"reply"}}]}')
                self.assertEqual(site_chat.answer({"language":"zh", "messages":turns}, release), (200, {"answer":"reply"}))
                sent = json.loads(remote.call_args.args[0].data)
                self.assertIn("Simplified Chinese", sent["messages"][0]["content"])
                self.assertIn("at most three short", sent["messages"][0]["content"])
                self.assertEqual(sent["max_tokens"], 320)
                self.assertEqual(sent["messages"][1:], turns)

    def test_support_reads_localized_customer_faq(self):
        for language, question in (("zh", "笔试模式需要开麦克风吗？"),
                                   ("en", "Can I practice coding with my microphone off?")):
            faq = site_chat.faq_text(language)
            self.assertIn(question, faq)
            self.assertIn("Ctrl + Enter", faq)
            self.assertNotIn("<kbd>", faq)
            for term in (("还没注册", "登录后", "免费下载") if language == "zh"
                         else ("before I register", "once I sign in", "free to download")):
                self.assertIn(term, faq)
            self.assertNotRegex(faq.lower(), r"密钥|api key")

    def test_invalid_conversations(self):
        for turns in ([], [{"role":"system","content":"x"}], [{"role":"user","content":"x"*701}]):
            with self.assertRaises(ValueError):
                site_chat.messages({"language":"en","messages":turns})

    def test_local_credential_not_available_to_public_site(self):
        origin = "http://127.0.0.1:18745"
        for ip, headers, public in (("1.2.3.4", {"Origin":origin}, ""), ("127.0.0.1", {"Origin":"http://other"}, ""),
                                    ("127.0.0.1", {"Origin":origin,"X-Forwarded-For":"external"}, ""),
                                    ("127.0.0.1", {"Origin":origin}, "https://public.example")):
            handler = Mock(client_address=(ip,10000), headers=headers)
            with patch.dict(os.environ, {"ACCOUNT_PUBLIC_ORIGIN":public}):
                site_chat.handle(handler, origin, None)
            handler.send_error.assert_called_once_with(403)

    def test_english_billing_is_not_generated(self):
        for question, expected in [('Tell me the price in dollars', site_chat.PRICE),
                                   ('Can I get a refund?', site_chat.REFUND),
                                   ('How does the free trial work?', site_chat.TRIAL)]:
            with patch.object(site_chat, 'urlopen') as remote:
                result = site_chat.answer({'language':'en','messages':[{'role':'user','content':question}]}, None)
                self.assertEqual(result, (200, {'answer': expected}))
                remote.assert_not_called()

    def test_english_stream_uses_managed_deepseek_and_guide(self):
        turns = [{'role':'user', 'content':'How do I install?'}]
        with tempfile.TemporaryDirectory() as tmp, patch.object(Path, 'home', return_value=Path(tmp)), \
                patch.dict(os.environ, {'MANAGED_DEEPSEEK_KEY':'fixture'}), patch.object(site_chat, 'urlopen') as remote:
            def delta(text):
                return b'data: ' + json.dumps({'choices':[{'delta':{'content':text}}]}).encode() + b'\n'
            remote.return_value = io.BytesIO(delta('Extract the ZIP. ') + delta('Open the app.') + b'data: [DONE]\n')
            parts = []
            status, result = site_chat.answer({'language':'en','messages':turns}, Path(tmp)/'missing', parts.append)
            self.assertEqual((status, result), (200, {'done':True}))
            self.assertEqual(parts, ['Extract the ZIP. ', 'Open the app.'])
            request = remote.call_args.args[0]
            self.assertEqual(request.full_url, 'https://api.deepseek.com/chat/completions')
            payload = json.loads(request.data)
            self.assertTrue(payload['stream'])
            self.assertIn('OfferWinner.exe', payload['messages'][0]['content'])
            parts.clear()
            site_chat.stream_answer([delta('You will get a ref'), delta('und in 3 days. ')], parts.append)
            self.assertEqual(parts, [site_chat.REFUND])
            parts.clear()
            site_chat.stream_answer([delta('It is $'), delta('59.'), b'data: [DONE]\n'], parts.append)
            self.assertEqual(parts, [site_chat.PRICE])
            with self.assertRaises(ValueError):
                site_chat.stream_answer([delta('incomplete')], parts.append)
