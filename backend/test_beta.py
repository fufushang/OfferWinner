import os
import io
import re
import sqlite3
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit
import beta_web
import server


class BrowserBeta(unittest.TestCase):
    def test_public_policy_pages(self):
        for prefix in ("/", "/en/"):
            for slug in ("terms", "privacy-policy", "refund-policy"):
                route = prefix + slug
                with self.subTest(route=route):
                    handler = Mock(wfile=io.BytesIO())
                    self.assertTrue(beta_web.page(handler, route, False, "https://brand.example"))
                    handler.send_response.assert_called_once_with(200)
                    body = handler.wfile.getvalue().decode()
                    self.assertIn(f'rel="canonical" href="https://brand.example{route}"', body)
                    self.assertIn('mailto:', body)

    def test_legacy_routes_redirect_to_current_pages(self):
        for route, target in (("/download", "/#download"),
                              ("/coding-interview", "/written"),
                              ("/financial-analyst-interview", "/interview")):
            with self.subTest(route=route):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False))
                handler.send_response.assert_called_once_with(301)
                handler.send_header.assert_any_call("Location", target)

    def test_interview_and_written_routes_serve_separate_pages(self):
        for route, heading in (("/interview", "听清问题"), ("/written", "看懂解法")):
            with self.subTest(route=route):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False, "https://brand.example"))
                handler.send_response.assert_called_once_with(200)
                body = handler.wfile.getvalue().decode()
                self.assertIn(f'rel="canonical" href="https://brand.example{route}"', body)
                self.assertIn(f'<h1>{heading}', body)
                self.assertNotIn('id="download-title"', body)

    def test_crawler_files_use_validated_origin_and_preview_policy(self):
        import xml.etree.ElementTree as ET
        for public, host, crawl in [("", "127.0.0.1:18754", False), ("https://brand.example", "brand.example", True)]:
            with patch.dict(os.environ, {"ACCOUNT_PUBLIC_ORIGIN": public}):
                base = public or "http://" + host
                for route in ("/sitemap.xml", "/robots.txt"):
                    handler = Mock(wfile=io.BytesIO(), headers={"Host": host})
                    self.assertTrue(beta_web.page(handler, route, False))
                    body = handler.wfile.getvalue().decode()
                    if route == "/sitemap.xml":
                        urls = [element.text for element in ET.fromstring(body).iterfind(".//{*}loc")]
                        self.assertEqual(len(urls), 96)
                        for slug in ("ai-interview-assistant", "mock-interview", "interview-tools",
                                     "interview-transcription", "resume-interview", "english-interview",
                                     "coding-assistant", "ai-interview-download"):
                            self.assertIn(base + "/" + slug, urls)
                            page = Mock(wfile=io.BytesIO(), headers={"Host":host})
                            self.assertTrue(beta_web.page(page, "/"+slug, False, base))
                            page.send_response.assert_called_once_with(200)
                            self.assertIn(f'rel="canonical" href="{base}/{slug}"',page.wfile.getvalue().decode())
                        for slug in ("questions", "java-interview", "python-interview", "ai-interview", "cpp-interview"):
                            self.assertIn(base + "/" + slug, urls)
                            self.assertIn(base + "/en/" + slug, urls)
                        self.assertIn(base + "/interview", urls)
                        self.assertIn(base + "/written", urls)
                        self.assertIn(base + "/en/interview", urls)
                        self.assertIn(base + "/en/written", urls)
                        self.assertTrue(all(url.startswith(base + "/") for url in urls))
                        self.assertFalse(any(url.endswith(("/zh", "/compare", "/dashboard", "/download")) for url in urls))
                    else:
                        self.assertIn("Sitemap: " + base + "/sitemap.xml", body)
                        self.assertEqual("Disallow: /" in body.splitlines(), not crawl)
                bad = Mock(wfile=io.BytesIO(), headers={"Host": "untrusted.invalid"})
                self.assertTrue(beta_web.page(bad, "/sitemap.xml", False))
                bad.send_error.assert_called_once_with(400)

    def test_home_alias_serves_absolute_search_links_and_correct_length(self):
        handler = Mock(wfile=io.BytesIO())
        self.assertTrue(beta_web.page(handler, "/zh", False, "https://brand.example"))
        body = handler.wfile.getvalue()
        self.assertIn(b'rel="canonical" href="https://brand.example/"', body)
        self.assertIn(b'hreflang="en" href="https://brand.example/en"', body)
        handler.send_header.assert_any_call("Content-Length", str(len(body)))

    def test_public_templates_point_to_canonical_home(self):
        for route in ('/', '/en', '/interview', '/privacy', '/ai-interview-assistant'):
            with self.subTest(route=route):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False, 'https://brand.example'))
                body = handler.wfile.getvalue()
                self.assertNotIn(b'href="/overview', body)
                self.assertNotIn(b'https://brand.example/overview', body)
                self.assertNotIn(b'"/overview#', body)
                self.assertIn(b'"@id": "/#organization"', body)
                handler.send_header.assert_any_call('Content-Length',str(len(body)))

    def test_english_product_pages_serve_localized_content_and_search_links(self):
        for slug, marker in (("interview", b"Follow the question."), ("written", b"See the logic."),
                             ("privacy", b"What can viewers see"), ("pricing", b"Choose your interview plan")):
            with self.subTest(slug=slug):
                route = "/en/" + slug
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False, "https://brand.example"))
                handler.send_response.assert_called_once_with(200)
                body = handler.wfile.getvalue()
                self.assertIn(b'<html lang="en">', body)
                self.assertIn(marker, body)
                self.assertIn(f'rel="canonical" href="https://brand.example{route}"'.encode(), body)
                self.assertIn(f'hreflang="zh-CN" href="https://brand.example/{slug}"'.encode(), body)

    def test_pricing_serves_independent_checkout_links_with_escaped_uris(self):
        settings = {
            "ACCOUNT_CHECKOUT_MONTHLY_PASS_URL": 'https://checkout.example/subscribe?plan=monthly&label="pro"',
            "ACCOUNT_CHECKOUT_QUARTERLY_PASS_URL": "https://checkout.example/buy?plan=quarterly",
            "ACCOUNT_CHECKOUT_PASS2H_PASS_URL": "https://checkout.example/two",
        }
        for route in ("/pricing", "/en/pricing"):
            with self.subTest(route=route), patch.dict(os.environ, settings):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False, "https://brand.example"))
                body = handler.wfile.getvalue()
                handler.send_response.assert_called_once_with(200)
                handler.send_header.assert_any_call("Content-Length", str(len(body)))
                self.assertIn(f'rel="canonical" href="https://brand.example{route}"'.encode(), body)
                if route == "/pricing":
                    self.assertIn(b'data-wechat=', body)
                    self.assertNotIn(b'checkout.example', body)
                    continue
                self.assertNotIn(b'wechat', body)
                self.assertIn(b'<a class="pricing-action pricing-subscribe" href="https://checkout.example/subscribe?plan=monthly&amp;label=&quot;pro&quot;" rel="noreferrer">', body)
                self.assertIn(b'<a class="pricing-action pricing-buy" href="https://checkout.example/buy?plan=quarterly" rel="noreferrer">', body)
                self.assertNotIn(b'data-checkout=', body)

    def test_pricing_ignores_old_subscription_and_lifetime_links(self):
        with patch.dict(os.environ, {
            "ACCOUNT_CHECKOUT_MONTHLY_URL": "https://checkout.example/old",
            "ACCOUNT_CHECKOUT_LIFETIME_URL": "https://checkout.example/forever",
        }, clear=True):
            handler = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(handler, "/en/pricing", False))
            body = handler.wfile.getvalue()
            self.assertEqual(body.count(b'disabled data-checkout='), 3)
            self.assertNotIn(b'checkout.example', body)

    def test_pricing_disables_only_unconfigured_or_invalid_checkout_links(self):
        for value in ("", "http://checkout.example/buy", "javascript:alert(1)",
                      "https://account:secret@checkout.example/buy", "https://checkout.example:no/buy",
                      "https://checkout.example/buy\n", r"https://checkout.example\buy"):
            with self.subTest(value=value), patch.dict(os.environ, {
                "ACCOUNT_CHECKOUT_MONTHLY_PASS_URL": "https://checkout.example/subscribe",
                "ACCOUNT_CHECKOUT_QUARTERLY_PASS_URL": value,
            }):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, "/en/pricing", False))
                body = handler.wfile.getvalue()
                self.assertIn(b'href="https://checkout.example/subscribe"', body)
                self.assertIn(b'disabled data-checkout="quarterly"', body)
                self.assertNotIn(b'disabled data-checkout="monthly"', body)

    def test_retired_portrait_sheet_is_not_public(self):
        self.assertFalse(beta_web.page(Mock(), "/site/review-avatars.webp", False))

    def test_platform_icons(self):
        for name in ("tencent-meeting", "zoom", "teams", "google-meet", "feishu", "dingtalk",
                     "wecom", "webex", "amazon-chime", "hackerrank", "coderpad", "codility"):
            with self.subTest(platform=name):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, f"/site/platforms/{name}.png", False))
                handler.send_response.assert_called_once_with(200)
                handler.send_header.assert_any_call("Content-Type", "image/png")
                self.assertTrue(handler.wfile.getvalue().startswith(b"\x89PNG"))

    def test_wechat_assets(self):
        for asset in ("wechat-contact.png", "wechat-payment.png", "wechat.js"):
            with self.subTest(asset=asset):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, "/site/" + asset, False))
                handler.send_response.assert_called_once_with(200)
                if asset.endswith(".png"):
                    handler.send_header.assert_any_call("Content-Type", "image/png")
                    self.assertTrue(handler.wfile.getvalue().startswith(b"\x89PNG"))

    def test_landing_and_account_routes(self):
        for route, signed_in, redirect in (("/", False, None), ("/overview", True, None), ("/en", False, None),
                                           ("/", True, None), ("/my-account", False, "/login?next=/my-account")):
            with self.subTest(route=route, signed_in=signed_in):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, signed_in))
                if redirect:
                    handler.send_response.assert_called_once_with(303)
                    handler.send_header.assert_any_call("Location", redirect)
                else:
                    handler.send_response.assert_called_once_with(200)
                    self.assertIn(b'href="/downloads/windows-setup.exe"', handler.wfile.getvalue())

    def test_legacy_dashboard_redirects_all_visitors_to_my_account(self):
        for signed_in in (False, True):
            handler = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(handler, "/dashboard", signed_in))
            handler.send_response.assert_called_once_with(301)
            handler.send_header.assert_any_call("Location", "/my-account")

    def test_website_pages_do_not_link_to_the_retired_dashboard(self):
        for route in (*beta_web.ACCOUNT_MENU_ROUTES, "/login"):
            for signed_in in (False, True):
                with self.subTest(route=route, signed_in=signed_in):
                    handler = Mock(path=route, wfile=io.BytesIO())
                    self.assertTrue(beta_web.page(handler, route, signed_in, "https://brand.example"))
                    body = handler.wfile.getvalue().decode()
                    destinations = re.findall(
                        r'\b(?:href|action|data-en-href|data-english-href|data-return-path)="([^"]+)"',
                        body,
                    )
                    for destination in destinations:
                        parsed = urlsplit(destination)
                        self.assertNotEqual(parsed.path.rstrip("/"), "/dashboard", destination)
                        self.assertNotIn("/dashboard", parse_qs(parsed.query).get("next", []), destination)

    def test_support_pages_require_sign_in_and_use_the_website_header(self):
        for route in beta_web.SUPPORT_PAGES:
            with self.subTest(route=route):
                guest = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(guest, route, False))
                guest.send_response.assert_called_once_with(303)
                guest.send_header.assert_any_call("Location", "/login?next=" + route)
                guest.send_header.assert_any_call("Cache-Control", "no-store")
                member = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(member, route, True))
                member.send_response.assert_called_once_with(200)
                member.send_header.assert_any_call("Cache-Control", "no-store")
                body = member.wfile.getvalue()
                self.assertIn(b'<header class="header">', body)
                self.assertIn(b'id="new-ticket"', body)
                self.assertIn(b'id="my-tickets"', body)
                self.assertIn(b'data-logout-home=', body)

    def test_public_navigation_reflects_the_browser_session(self):
        for route in beta_web.ACCOUNT_MENU_ROUTES:
            if route in beta_web.PROTECTED_PAGES:
                continue
            for signed_in in (False, True):
                with self.subTest(route=route, signed_in=signed_in):
                    handler = Mock(wfile=io.BytesIO())
                    self.assertTrue(beta_web.page(handler, route, signed_in, "https://brand.example"))
                    handler.send_response.assert_called_once_with(200)
                    body = handler.wfile.getvalue()
                    header = body.split(b"</header>", 1)[0]
                    handler.send_header.assert_any_call("Content-Length", str(len(body)))
                    handler.send_header.assert_any_call("Cache-Control", "no-store")
                    english = route == "/en" or route.startswith("/en/")
                    account_link = '/en/my-account' if english else '/my-account'
                    self.assertEqual(b'data-site-account' in body, signed_in)
                    self.assertEqual(f'href="{account_link}"'.encode() in header, signed_in)
                    self.assertNotIn(b'data-logout-home', body)
                    target = beta_web.LOGIN_RETURN_ALIASES.get(route, route)
                    self.assertEqual(f'href="/login?next={target}"'.encode() in body, not signed_in)
                    self.assertNotIn(b'<!-- site-account -->', body)

    def test_invite_navigation_and_public_landing(self):
        for prefix in ("", "/en"):
            target = prefix + "/affiliate"
            for route in (prefix or "/overview", prefix + "/pricing", prefix + "/manual"):
                for member in (False, True):
                    page = Mock(wfile=io.BytesIO())
                    beta_web.page(page, route, member, "https://brand.example")
                    header = page.wfile.getvalue().decode().split("</header>", 1)[0]
                    self.assertIn(f'class="nav-invite" href="{target}"', header)
            guest = Mock(wfile=io.BytesIO())
            beta_web.page(guest, target, False, "https://brand.example")
            guest.send_response.assert_called_once_with(200)
            self.assertIn(f'/login?next={target}'.encode(), guest.wfile.getvalue())

    def test_login_only_returns_to_supported_same_site_pages(self):
        for query, target in (
            ("next=/en/guide", "/en/manual"),
            ("next=/guide", "/manual"),
            ("next=/pricing", "/pricing"),
            ("next=/my-account", "/my-account"),
            ("next=/en/support", "/en/support"),
            ("next=/dashboard", "/my-account"),
            ("next=%2F%2Fother.example%2F", "/my-account"),
            ("next=https://other.example", "/my-account"),
            ("next=/guide%22%20onclick%3D%22example", "/my-account"),
            ("", "/my-account"),
        ):
            with self.subTest(query=query):
                handler = Mock(path="/login?" + query, wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, "/login", False))
                handler.send_response.assert_called_once_with(200)
                self.assertIn(f'data-return-path="{target}"'.encode(), handler.wfile.getvalue())

    def test_separate_account_page_requires_sign_in_and_disables_caching(self):
        for route in ("/my-account", "/en/my-account"):
            with self.subTest(route=route):
                guest = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(guest, route, False))
                guest.send_response.assert_called_once_with(303)
                guest.send_header.assert_any_call("Location", "/login?next=" + route)
                guest.send_header.assert_any_call("Cache-Control", "no-store")

                member = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(member, route, True))
                member.send_response.assert_called_once_with(200)
                member.send_header.assert_any_call("Cache-Control", "no-store")
                body = member.wfile.getvalue()
                for section in (b'account-details', b'account-password', b'account-billing'):
                    self.assertIn(b'id="' + section + b'"', body)
                home = "/en" if route.startswith("/en/") else "/overview"
                self.assertIn(f'data-site-account data-logout-home="{home}"'.encode(), body)
                self.assertIn(b'<summary aria-current="page">', body)

    def test_english_interview_guides_are_public_and_canonical(self):
        index = Mock(wfile=io.BytesIO())
        origin = "https://offerwinner.com"
        self.assertTrue(beta_web.page(index, "/en/questions", False, origin))
        routes = set(re.findall(r'href="(/en/questions/[a-z0-9-]+)"', index.wfile.getvalue().decode()))
        self.assertEqual(len(routes), 60)
        count = 0
        for route in routes:
            handler = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(handler, route, False, origin))
            handler.send_response.assert_called_once_with(200)
            page = handler.wfile.getvalue().decode()
            self.assertIn(f'rel="canonical" href="{origin}{route}"', page)
            count += page.count("<summary>Sample answer</summary>")
        self.assertEqual(count, 380)
        self.assertEqual(len(beta_web.COMPANY_GUIDE_REDIRECTS), 50)
        for old, target in beta_web.COMPANY_GUIDE_REDIRECTS.items():
            self.assertIn(target, routes)
            handler = Mock()
            self.assertTrue(beta_web.page(handler, old, False, origin))
            handler.send_response.assert_called_once_with(301)
            handler.send_header.assert_any_call("Location", target)
        for route in ["/en/questions/../index", "/en/questions/.env", "/en/questions/a/b"]:
            self.assertFalse(beta_web.page(Mock(), route, False, origin))

    def test_launch_pages_and_assets_are_served_without_sign_in(self):
        for route, marker in {
            "/zh": "免费下载 OfferWinner AI面试助手 Windows 版",
            "/questions": "技术面试题库",
            "/en/questions": "380 Interview Questions by Company",
            "/en/java-interview": "Sample answer",
            "/en/python-interview": "Sample answer",
            "/en/ai-interview": "Sample answer",
            "/en/cpp-interview": "Sample answer",
            "/java-interview": "HashMap",
            "/python-interview": "生成器",
            "/ai-interview": "RAG",
            "/cpp-interview": "C++ 面试题",
            "/site/guides.css": ".guide-grid",
            "/site/guides.js": "guide-search",
            "/site/questions.js": "shuffle",
            "/site/questions.css": ".bank",
            "/privacy": "对方的共享视角",
            "/compare": "对方的共享视角",
            "/pricing": "免费下载",
            "/manual": "故障排查",
            "/site/product.css": ".page-hero",
            "/site/guide.css": ".guide-shell",
            "/site/account-menu.js": "/web-api/logout",
            "/site/product.js": "privacyMenu",
            "/site/download.js": "downloadWindows",
            "/site/support.css": ".support-launch",
        }.items():
            with self.subTest(route=route):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False))
                handler.send_response.assert_called_once_with(200)
                self.assertIn(marker.encode(), handler.wfile.getvalue())

    def test_consolidated_help_is_linked_from_each_homepage(self):
        for landing, guide in [("/overview", "/manual"), ("/en", "/en/manual")]:
            home = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(home, landing, False))
            self.assertIn(f'href="{guide}"'.encode(), home.wfile.getvalue())
            page = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(page, guide, False))
            page.send_response.assert_called_once_with(200)
            self.assertIn(b'class="manual-section" id="install"', page.wfile.getvalue())
            self.assertIn(f'href="{guide}/interview"'.encode(), page.wfile.getvalue())

    def test_help_articles_have_independent_routes_and_active_navigation(self):
        for route, (base, chapter) in beta_web.HELP_PAGES.items():
            with self.subTest(route=route):
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False, "https://brand.example"))
                handler.send_response.assert_called_once_with(200)
                body = handler.wfile.getvalue().decode()
                self.assertEqual(re.findall(r'<section class="manual-section" id="([^"]+)"', body), [chapter])
                self.assertIn(f'data-help-chapter="{chapter}" aria-current="page"', body)
                self.assertIn(f'rel="canonical" href="https://brand.example{route}"', body)
                suffix = "" if chapter == "install" else "/" + chapter
                alternate = ("/manual" if base == "/en/manual" else "/en/manual") + suffix
                if base == "/en/manual":
                    alternate += "?lang=zh"
                self.assertIn(f'href="{alternate}"', body)
                self.assertIn(f'/login?next={route}', body)

    def test_help_and_privacy_share_localized_workspaces(self):
        for prefix in ("", "/en"):
            for path in ("/manual/interview", "/manual/written", "/privacy"):
                route = prefix + path
                handler = Mock(wfile=io.BytesIO())
                self.assertTrue(beta_web.page(handler, route, False))
                body = handler.wfile.getvalue().decode()
                self.assertEqual(body.count('class="demo-window"'), 1, route)
                self.assertNotIn("<!-- workspace:", body)
                self.assertIn("OfferWinner", body)
                if path.endswith("interview"):
                    self.assertIn("Interview workspace" if prefix else "面试工作区", body)
                else:
                    self.assertIn("Valid Parentheses" if prefix else "有效的括号", body)

    def test_help_photos_are_served(self):
        for name in ("welcome", "voice", "review", "toolbar"):
            handler = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(handler, f"/site/guide/{name}.png", False))
            handler.send_response.assert_called_once_with(200)
            self.assertTrue(handler.wfile.getvalue().startswith(b"\x89PNG\r\n\x1a\n"))

    def test_old_guide_links_redirect_to_consolidated_help(self):
        for old, current in (("/guide", "/manual"), ("/en/guide", "/en/manual")):
            handler = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(handler, old, False))
            handler.send_response.assert_called_once_with(301)
            handler.send_header.assert_any_call("Location", current)

    def test_chinese_demo_is_separate_from_english(self):
        for route in ("/", "/overview", "/zh", "/en"):
            page = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(page, route, False))
            name = "offerwinner-v2" if route == "/en" else "offerwinner-zh-v2"
            body = page.wfile.getvalue().decode()
            self.assertEqual(body.count(f"/site/demo/{name}.mp4"), 4)
            self.assertIn(f"/site/demo/{name}.webp", body)
        for ext, start, signature in (("webp", 8, b"WEBP"), ("mp4", 4, b"ftyp")):
            handler = Mock(wfile=io.BytesIO(), headers={"Range": "bytes=4-7"})
            self.assertTrue(beta_web.page(handler, "/site/demo/offerwinner-zh-v2." + ext, False))
            if ext == "mp4":
                handler.send_response.assert_called_once_with(206)
                self.assertEqual(handler.wfile.getvalue(), signature)
            else:
                self.assertEqual(handler.wfile.getvalue()[start:start + 4], signature)

    def test_recording_supports_seeking_and_localized_captions(self):
        poster = Mock(wfile=io.BytesIO())
        self.assertTrue(beta_web.page(poster, "/site/demo/offerwinner-v2.webp", False))
        self.assertEqual(poster.wfile.getvalue()[8:12], b"WEBP")
        video = Mock(wfile=io.BytesIO(), headers={"Range": "bytes=4-300003"})
        self.assertTrue(beta_web.page(video, "/site/demo/offerwinner-v2.mp4", False))
        video.send_response.assert_called_once_with(206)
        video.send_header.assert_any_call("Accept-Ranges", "bytes")
        video.send_header.assert_any_call("Content-Length", "300000")
        self.assertEqual(len(video.wfile.getvalue()), 300000)
        self.assertEqual(video.wfile.getvalue()[:4], b"ftyp")
        handler = Mock(wfile=io.BytesIO(), headers={"Range": "bytes=4-7"})
        self.assertTrue(beta_web.page(handler, "/site/demo/sample-check.mp4", False))
        handler.send_response.assert_called_once_with(206)
        self.assertEqual(handler.wfile.getvalue(), b"ftyp")
        for lang in ("zh", "en"):
            handler = Mock(wfile=io.BytesIO())
            self.assertTrue(beta_web.page(handler, f"/site/demo/{lang}.vtt", False))
            handler.send_header.assert_any_call("Content-Type", "text/vtt")
            self.assertTrue(handler.wfile.getvalue().startswith(b"WEBVTT"))

    def test_public_cookie_and_origin(self):
        with patch.dict(os.environ, {"ACCOUNT_PUBLIC_ORIGIN":"https://beta.example.org"}):
            self.assertIsNone(beta_web.origin("elsewhere.example.org"))
            public = beta_web.origin("beta.example.org")
            value = beta_web.session_cookie(public,"fixture")
            self.assertIn("__Host-interview_session=",value)
            for flag in ("; Secure","; HttpOnly","; SameSite=Lax","; Path=/"):
                self.assertIn(flag,value)
            self.assertEqual(beta_web.cookie_token({"Cookie":"__Host-interview_session=fixture"},public),"fixture")
            self.assertIn("Max-Age=0",beta_web.session_cookie(public,""))

    def test_https_aliases_preserve_browser_origin_without_trusting_arbitrary_hosts(self):
        with patch.dict(os.environ, {"ACCOUNT_PUBLIC_ORIGIN": "https://offerwinner.com",
                                     "ACCOUNT_PUBLIC_ALIASES": "https://192.0.2.40,https://api.offerwinner.com,http://bad.example"}):
            for name in ("offerwinner.com", "192.0.2.40", "api.offerwinner.com"):
                self.assertEqual(beta_web.origin(name.upper()), "https://" + name)
            for host in ("offerwinner.com.invalid", "bad.example", "localhost", "offerwinner.com:8443", ""):
                self.assertIsNone(beta_web.origin(host))

    def test_local_origin_only_accepts_loopback(self):
        with patch.dict(os.environ, {"ACCOUNT_PUBLIC_ORIGIN":""}):
            self.assertEqual(beta_web.origin("127.0.0.1:18745"),"http://127.0.0.1:18745")
            self.assertIsNone(beta_web.origin("example.org"))

    def test_smtp_failure_allows_immediate_retry(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("CREATE TABLE users(email TEXT);CREATE TABLE recovery(email TEXT PRIMARY KEY,token BLOB,expires INTEGER);")
        email = "fixture@example.invalid"
        db.execute("INSERT INTO users VALUES(?)",(email,))
        db.commit()
        with patch.dict(os.environ, {"ACCOUNT_SMTP_HOST":"example.invalid"}):
            with patch.object(beta_web, "send_code", side_effect=OSError("unavailable")), db:
                self.assertEqual(server.recover(db,"/request-reset",{"email":email},1000)[0],503)
            with patch.object(beta_web, "send_code") as send, db:
                self.assertEqual(server.recover(db,"/request-reset",{"email":email},1001)[0],200)
                send.assert_called_once()
            with patch.object(beta_web, "send_code") as send, db:
                server.recover(db,"/request-reset",{"email":email},1002)
                send.assert_not_called()
